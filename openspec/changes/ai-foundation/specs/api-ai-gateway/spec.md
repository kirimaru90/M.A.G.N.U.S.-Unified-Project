## ADDED Requirements

### Requirement: Single generation path

The API SHALL expose an internal `AiGatewayService` as the only way for a feature to generate text. It SHALL accept a campaign, a task, the calling user, messages, an output limit, and an optional character and personality, and it SHALL apply these steps in order: configuration, assignment, profile enabled, availability, per-user limits, budget, context pre-flight, queue, provider call, usage event. A failing step SHALL stop the request before the provider is called.

#### Scenario: Failing check never reaches the provider

- **GIVEN** a request refused by the per-user limit
- **WHEN** the gateway processes it
- **THEN** the provider adapter is not called

#### Scenario: Link is re-checked on every request

- **GIVEN** a stored assignment pointing at a profile no longer linked to the campaign
- **WHEN** the gateway processes a request for that task
- **THEN** the task is reported as `unassigned` and the provider is not called

### Requirement: Availability states

The API SHALL report a task's availability as one of these states:

- `unassigned`: no linked profile is assigned to the task
- `disabled`: the assigned profile has `isEnabled: false`
- `budget_exhausted`: the campaign budget or the profile cap has run out
- `available`: the probe returned success
- `starting`: the probe returned HTTP 503
- `auth_error`: the probe returned HTTP 401 or 403, or the stored key cannot be decrypted
- `unreachable`: the probe failed with a network error or a timeout

The probe SHALL use the provider's models endpoint and spend no tokens. A probe result SHALL be cached per profile for 30 seconds, concurrent probes of one profile SHALL share one call, and a connection failure during generation SHALL invalidate the cached result.

The API SHALL expose `GET /campaigns/:campaignId/ai/availability`, under `JwtRequiredGuard`, `CampaignAccessGuard`, and `AdminGuard`, returning the state of every task. A failed probe SHALL NOT make this endpoint fail.

#### Scenario: Machine switched off

- **GIVEN** a task assigned to a profile whose server does not answer
- **WHEN** an admin reads the availability
- **THEN** the response is HTTP 200 and the task's state is `unreachable`

#### Scenario: Model still loading

- **GIVEN** a server answering HTTP 503 on its models endpoint
- **WHEN** an admin reads the availability
- **THEN** the task's state is `starting`

#### Scenario: Wrong key

- **GIVEN** a server answering HTTP 401
- **WHEN** an admin reads the availability
- **THEN** the task's state is `auth_error`

#### Scenario: Probe result is cached

- **GIVEN** a probe completed 10 seconds ago
- **WHEN** the availability is read again
- **THEN** the provider is not called again

#### Scenario: Failure during generation updates the state

- **GIVEN** a cached `available` result and a connection failure during generation
- **WHEN** the availability is read again
- **THEN** the provider is probed again rather than `available` being returned from cache

### Requirement: Unavailable requests fail cleanly

When a task is not `available`, the gateway SHALL refuse the request with HTTP 503 and a body `{ code: "ai_unavailable", state }`. A provider failure during generation SHALL yield HTTP 503 with a state when it is a connection failure, and HTTP 502 with `{ code: "ai_provider_error" }` otherwise. A timeout, using the profile's `timeoutMs`, SHALL yield HTTP 504 with `{ code: "ai_timeout" }`. No response or log line SHALL contain raw provider error text, credentials, prompts, or generated text.

#### Scenario: Refusal carries the state

- **GIVEN** a task whose profile is `unreachable`
- **WHEN** a generation is requested
- **THEN** the response is HTTP 503 with `{ code: "ai_unavailable", state: "unreachable" }`

#### Scenario: Slow provider times out

- **GIVEN** a server that accepts the call and never answers
- **WHEN** `timeoutMs` elapses
- **THEN** the response is HTTP 504 with `{ code: "ai_timeout" }`

### Requirement: No automatic fallback

The gateway SHALL use only the profile assigned to the task. It SHALL NOT retry on, or switch to, any other profile, including when that profile is linked to the campaign.

#### Scenario: Local machine down with a paid profile linked

- **GIVEN** a campaign linked to a local and a paid profile, with the `assistant` task assigned to the local one, which is down
- **WHEN** a generation is requested
- **THEN** the request fails with `state: "unreachable"` and the paid profile receives no call

### Requirement: Context pre-flight

Before calling the provider, the gateway SHALL estimate the prompt's size as its character count divided by 3, rounded up, and add the request's output limit. When the total exceeds the profile's `contextTokens`, it SHALL refuse with HTTP 422 and `{ code: "context_exceeded", estimatedTokens, contextTokens }`. It SHALL NOT truncate or drop any message. The output limit SHALL NOT exceed the profile's `maxOutputTokens`.

#### Scenario: Prompt too large is refused

- **GIVEN** a profile with `contextTokens: 1000`
- **WHEN** a generation is requested with a 6000-character prompt
- **THEN** the response is HTTP 422 with `code: "context_exceeded"` and the provider is not called

#### Scenario: Output limit is capped

- **GIVEN** a profile with `maxOutputTokens: 512`
- **WHEN** a feature requests 4000 output tokens
- **THEN** the provider is called with a limit of 512

### Requirement: Per-profile queue

The gateway SHALL serve each profile through a FIFO queue, running at most `maxConcurrent` calls at a time and holding at most `maxQueued` waiting requests. A request arriving at a full queue SHALL be refused with HTTP 429 and `{ code: "queue_full" }`. A non-admin user SHALL have at most the campaign's `maxPendingPerUser` requests running or queued. A request above it SHALL be refused with HTTP 429 and `{ code: "too_many_pending" }`. A request already running SHALL finish on the profile it started with, even if the assignment changes meanwhile.

#### Scenario: One call at a time on a local profile

- **GIVEN** a profile with `maxConcurrent: 1` and two admin requests arriving together
- **WHEN** the gateway processes them
- **THEN** the second call starts only after the first ends, and both complete in arrival order

#### Scenario: Full queue

- **GIVEN** a profile with `maxConcurrent: 1`, `maxQueued: 0`, and a call running
- **WHEN** another request arrives
- **THEN** the response is HTTP 429 with `code: "queue_full"`

#### Scenario: Second pending request from one player

- **GIVEN** `maxPendingPerUser: 1` and a player's request in progress
- **WHEN** the same player sends another
- **THEN** the response is HTTP 429 with `code: "too_many_pending"`

### Requirement: Trial generation

The API SHALL expose `POST /campaigns/:campaignId/ai/trial`, under the campaign admin guards, with a body `{ task, prompt }` where `prompt` is non-empty and at most 2000 characters. It SHALL go through the whole gateway path, SHALL write a usage event, and SHALL return `{ text, profileName, model, usage, costUsd, latencyMs, usageEstimated }`. It SHALL use the requested task's assignment.

#### Scenario: Trial succeeds

- **GIVEN** the `assistant` task assigned to a reachable profile
- **WHEN** an admin POSTs `{ task: "assistant", prompt: "Di' ciao" }`
- **THEN** the response carries the generated text, and a usage event exists for that task and user

#### Scenario: Trial without an assignment

- **GIVEN** a campaign with no assignment for `assistant`
- **WHEN** an admin runs a trial for that task
- **THEN** the response is HTTP 503 with `state: "unassigned"`

#### Scenario: Unknown task

- **WHEN** an admin runs a trial with `task: "oracolo"`
- **THEN** the response is HTTP 400

#### Scenario: Player cannot run a trial

- **WHEN** a player who belongs to the campaign POSTs to the trial endpoint
- **THEN** the response is HTTP 403

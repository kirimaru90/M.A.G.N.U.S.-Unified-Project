## ADDED Requirements

### Requirement: Global profile registry

The API SHALL persist LLM profiles in an `ai_profiles` collection that is not scoped to a campaign. A profile SHALL carry:

- `id` (server-minted string), `name` (required, unique, non-empty after trim)
- `type`: `anthropic` | `openai-compat`
- `baseUrl`: an `http(s)` URL, required for `openai-compat`, optional for `anthropic`
- `model` (required, non-empty)
- `contextTokens` and `maxOutputTokens` (positive integers, `maxOutputTokens` lower than `contextTokens`)
- `maxConcurrent` (integer ≥ 1, default 1), `maxQueued` (integer ≥ 0, default 10), `timeoutMs` (positive integer, default 120000)
- `isEnabled` (boolean, default `true`)
- `prices`: `input`, `output`, `cacheRead`, `cacheWrite`, each a number ≥ 0 in USD per million tokens, default 0
- `monthlyCapUsd` (number ≥ 0, or null, default null)
- `createdAt`, `updatedAt`

Responses SHALL NOT leak `_id` or `__v`.

#### Scenario: Create a local profile

- **WHEN** an admin POSTs `{ name: "GPU casa", type: "openai-compat", baseUrl: "http://100.64.0.2:8080/v1", model: "gemma", contextTokens: 16384, maxOutputTokens: 1024 }`
- **THEN** the profile is stored with zero prices, `maxConcurrent: 1`, `isEnabled: true`, and `monthlyCapUsd: null`

#### Scenario: Compatible profile requires a URL

- **WHEN** an admin creates an `openai-compat` profile with no `baseUrl`
- **THEN** the response is HTTP 400

#### Scenario: Unknown type is rejected

- **WHEN** an admin creates a profile with `type: "fake"`
- **THEN** the response is HTTP 400

#### Scenario: Non-http URL is rejected

- **WHEN** an admin creates a profile with `baseUrl: "file:///etc/passwd"`
- **THEN** the response is HTTP 400

#### Scenario: Duplicate name is rejected

- **WHEN** an admin creates a profile with a name already in use
- **THEN** the response is HTTP 409

### Requirement: Admin profile endpoints

The API SHALL expose, guarded by `JwtRequiredGuard` and `AdminGuard`:

- `GET /ai/profiles`: every profile
- `POST /ai/profiles`: create
- `GET /ai/profiles/:profileId`: read one
- `PATCH /ai/profiles/:profileId`: partial update
- `DELETE /ai/profiles/:profileId`: delete, returning HTTP 204

Deleting a profile linked to at least one campaign SHALL be rejected with HTTP 409, with a body naming the linked campaigns by `id` and `name`. An unknown `profileId` SHALL yield HTTP 404.

#### Scenario: Player cannot reach the registry

- **WHEN** a player calls `GET /ai/profiles`
- **THEN** the response is HTTP 403

#### Scenario: Anonymous caller cannot reach the registry

- **WHEN** an unauthenticated caller calls `GET /ai/profiles`
- **THEN** the response is HTTP 401

#### Scenario: Linked profile cannot be deleted

- **GIVEN** a profile linked to campaign C
- **WHEN** an admin deletes it
- **THEN** the response is HTTP 409, the body names C, and the profile still exists

#### Scenario: Unlinked profile can be deleted

- **GIVEN** a profile linked to no campaign
- **WHEN** an admin deletes it
- **THEN** the response is HTTP 204 and a later GET is HTTP 404

### Requirement: API keys are encrypted and write-only

A profile MAY hold an API key, sent as `apiKey` on POST or PATCH. The API SHALL store it encrypted with AES-256-GCM using a key read from the `AI_SECRETS_KEY` environment variable. No response SHALL contain the key or its ciphertext. Responses SHALL carry `hasApiKey` and, for keys of at least 12 characters, `apiKeyLast4`.

On PATCH, an absent `apiKey` SHALL leave the key unchanged, a string SHALL replace it, and `null` SHALL clear it. When `AI_SECRETS_KEY` is missing or invalid, a request that saves a key SHALL fail with HTTP 503 and store nothing, while the rest of the API keeps working. The key SHALL never be written to logs.

#### Scenario: Key is not returned

- **WHEN** an admin creates a profile with `apiKey: "sk-abcdefghijkl1234"` and then reads it
- **THEN** the response has `hasApiKey: true` and `apiKeyLast4: "1234"`, and contains neither the key nor its ciphertext

#### Scenario: Stored key is not plaintext

- **WHEN** a profile with an API key is saved
- **THEN** the stored document does not contain the plaintext key

#### Scenario: Patch without key keeps it

- **GIVEN** a profile with a key
- **WHEN** an admin PATCHes `{ name: "Nuovo nome" }`
- **THEN** `hasApiKey` stays `true` and the same key is used for later calls

#### Scenario: Null clears the key

- **GIVEN** a profile with a key
- **WHEN** an admin PATCHes `{ apiKey: null }`
- **THEN** `hasApiKey` is `false`

#### Scenario: Saving a key with no secret configured

- **GIVEN** `AI_SECRETS_KEY` is not set
- **WHEN** an admin saves a profile with an `apiKey`
- **THEN** the response is HTTP 503 and nothing is stored

#### Scenario: Tampered ciphertext is rejected

- **WHEN** a stored ciphertext has been altered and is decrypted
- **THEN** decryption fails rather than returning a wrong key

### Requirement: Connection test

The API SHALL expose `POST /ai/profiles/:profileId/test`, under the admin guards. It SHALL query the provider's models endpoint, SHALL spend no tokens, SHALL write no usage event, and SHALL return HTTP 200 with `{ state, latencyMs, modelFound, reason? }`. `state` SHALL follow the availability mapping of `api-ai-gateway`. `modelFound` SHALL be `true` only when the provider lists the profile's `model`. The `reason` SHALL be a short sanitised text with no credentials.

#### Scenario: Reachable with the model

- **GIVEN** a server listing the profile's model
- **WHEN** an admin runs the test
- **THEN** the response has `state: "available"` and `modelFound: true`

#### Scenario: Reachable without the model

- **GIVEN** a server that does not list the profile's model
- **WHEN** an admin runs the test
- **THEN** the response has `state: "available"` and `modelFound: false`

#### Scenario: Unreachable machine is a result, not an error

- **GIVEN** a profile whose server is down
- **WHEN** an admin runs the test
- **THEN** the response is HTTP 200 with `state: "unreachable"`

### Requirement: Explicit profile links per campaign

The API SHALL hold per-campaign AI configuration in `ai_campaign_configs`, at most one document per campaign. A campaign with no document SHALL behave as having no links, no assignments, and default limits. A profile SHALL serve a campaign only when its id is in that campaign's `linkedProfileIds`. Creating a profile or a campaign SHALL NOT create any link.

The API SHALL expose, guarded by `JwtRequiredGuard`, `CampaignAccessGuard`, and `AdminGuard`:

- `GET /campaigns/:campaignId/ai/config`: links, assignments, and limits
- `PUT /campaigns/:campaignId/ai/config/profiles/:profileId`: link, idempotent
- `DELETE /campaigns/:campaignId/ai/config/profiles/:profileId`: unlink, idempotent, HTTP 204

Unlinking a profile SHALL remove every assignment of that campaign pointing at it. Linking an unknown profile SHALL yield HTTP 404.

#### Scenario: New campaign has no profiles

- **GIVEN** a profile and a newly created campaign
- **WHEN** an admin reads the campaign's AI config
- **THEN** `linkedProfileIds` and `assignments` are empty

#### Scenario: A link does not spread to other campaigns

- **GIVEN** a profile linked to campaign C1
- **WHEN** an admin reads the AI config of campaign C2
- **THEN** the profile is not linked to C2

#### Scenario: Unlink removes assignments

- **GIVEN** a campaign whose `assistant` task is assigned to profile P
- **WHEN** an admin unlinks P
- **THEN** the `assistant` task has no assignment

#### Scenario: Player cannot read the config

- **WHEN** a player who belongs to the campaign calls `GET /campaigns/:campaignId/ai/config`
- **THEN** the response is HTTP 403

### Requirement: Task assignments per campaign

The tasks SHALL be `assistant`, `chronicler`, `personality_meta`, `personality_ingame`, `guardian`, and `public_lore`. The API SHALL expose `PATCH /campaigns/:campaignId/ai/config/assignments`, under the campaign admin guards, with a body mapping tasks to a profile id or `null`. `null` SHALL remove the assignment. A profile not linked to the campaign SHALL be rejected with HTTP 400, an unknown task with HTTP 400, and neither SHALL change anything. The gateway SHALL read assignments on every request, so a change SHALL apply to the next request with no restart.

#### Scenario: Assign a linked profile

- **GIVEN** profile P linked to campaign C
- **WHEN** an admin PATCHes `{ assistant: P }`
- **THEN** the `assistant` task is assigned to P

#### Scenario: Unlinked profile is rejected

- **GIVEN** profile P not linked to campaign C
- **WHEN** an admin PATCHes `{ assistant: P }`
- **THEN** the response is HTTP 400 and the assignments are unchanged

#### Scenario: Switching source applies at once

- **GIVEN** the `assistant` task assigned to profile A and a completed trial generation on A
- **WHEN** an admin assigns the task to linked profile B and runs another trial generation
- **THEN** the second generation is served by B, with no restart

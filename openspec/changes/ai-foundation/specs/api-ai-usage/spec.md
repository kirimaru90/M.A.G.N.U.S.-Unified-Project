## ADDED Requirements

### Requirement: Usage ledger

The API SHALL write one document to `ai_usage_events` for every attempt the gateway processes after resolving a profile, including refusals. An event SHALL carry `campaignId`, `profileId`, `profileName`, `model`, `task`, `userId`, `characterId` (or null), `personalityId` (or null), `inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheWriteTokens`, `costMicroUsd` (integer), `latencyMs`, `usageEstimated` (boolean), `outcome`, and `createdAt`.

`outcome` SHALL be one of `success`, `provider_error`, `timeout`, `unavailable`, `rate_limited`, `tokens_exhausted`, `budget_exhausted`, `context_exceeded`, `queue_full`, `too_many_pending`.

An event SHALL NOT contain prompt text, generated text, or credentials. The cost SHALL be computed from the profile's prices at the time of the call and SHALL NOT change when prices are later edited. When the provider returns no usage, tokens SHALL be estimated and `usageEstimated` SHALL be `true`. A failure to write an event SHALL be logged and SHALL NOT fail a generation that already succeeded.

#### Scenario: Successful call is recorded

- **WHEN** a generation succeeds with 1000 input and 200 output tokens on a profile priced at 3 and 15 USD per million
- **THEN** an event has `outcome: "success"`, those token counts, and `costMicroUsd: 6000`

#### Scenario: Local call costs nothing and still counts

- **WHEN** a generation succeeds on a profile with zero prices
- **THEN** the event has `costMicroUsd: 0` and its token counts

#### Scenario: Cached tokens use their own price

- **WHEN** the provider reports cache-read tokens
- **THEN** they are priced at `prices.cacheRead` and are not also priced as input

#### Scenario: Provider without usage

- **WHEN** a provider answers with no usage data
- **THEN** the event has estimated tokens and `usageEstimated: true`

#### Scenario: Price edit keeps history

- **GIVEN** a recorded event
- **WHEN** an admin changes the profile's prices
- **THEN** the event's `costMicroUsd` is unchanged

#### Scenario: Text is never stored

- **WHEN** a generation completes
- **THEN** the event contains neither the prompt nor the response

### Requirement: Per-user limits

Each campaign's config SHALL hold `requestsPerMinutePerUser` (default 10), `tokensPerDayPerUser` (default 50000), and `maxPendingPerUser` (default 1), all positive integers. Above the request limit, the gateway SHALL refuse with HTTP 429, a `retryAfter` value in seconds, and `{ code: "rate_limited" }`. When the user's tokens for the current UTC day have reached the limit, it SHALL refuse with HTTP 429 and `{ code: "tokens_exhausted" }`. These limits SHALL apply per user and per campaign, on free profiles as well as paid ones. Admins SHALL be exempt from these three limits.

#### Scenario: Request rate exceeded

- **GIVEN** `requestsPerMinutePerUser: 2` and a player with two requests in the last minute
- **WHEN** the player sends a third
- **THEN** the response is HTTP 429 with `code: "rate_limited"` and `retryAfter`, and the provider is not called

#### Scenario: Daily tokens exhausted

- **GIVEN** a player who has reached `tokensPerDayPerUser` today on a local profile
- **WHEN** the player sends a request
- **THEN** the response is HTTP 429 with `code: "tokens_exhausted"`

#### Scenario: Limits are separate per campaign

- **GIVEN** a player who has reached the limit in campaign C1
- **WHEN** the player sends a request in campaign C2
- **THEN** the limit of C1 does not apply

#### Scenario: Admin is exempt

- **GIVEN** an admin above the per-user limits
- **WHEN** the admin runs a trial generation
- **THEN** the per-user limits do not refuse it

### Requirement: Campaign budget and profile cap

Each campaign's config SHALL hold `monthlyBudgetUsd` (number ≥ 0, default 0). The spend for a budget SHALL be the sum of `costMicroUsd` for the current UTC month, plus an in-memory reservation for requests in progress, equal to the estimated input and the output limit at the profile's prices.

A profile with any non-zero price SHALL be refused when the campaign spend plus the request's reservation would exceed `monthlyBudgetUsd`, or when the profile's spend across all campaigns plus the reservation would exceed a non-null `monthlyCapUsd`. The refusal SHALL be HTTP 503 with `{ code: "ai_unavailable", state: "budget_exhausted" }`. A profile whose prices are all zero SHALL NOT be refused by budget or cap. Admins SHALL NOT be exempt.

#### Scenario: New campaign cannot spend

- **GIVEN** a campaign with no budget set and a task assigned to a paid profile
- **WHEN** a generation is requested
- **THEN** it is refused with `state: "budget_exhausted"` and the provider is not called

#### Scenario: Local profile with no budget

- **GIVEN** a campaign with `monthlyBudgetUsd: 0` and a task assigned to a profile with zero prices
- **WHEN** a generation is requested
- **THEN** the budget does not refuse it

#### Scenario: Requests in progress count

- **GIVEN** a budget that covers one request's reservation but not two
- **WHEN** two requests arrive at the same time
- **THEN** one proceeds and the other is refused with `state: "budget_exhausted"`

#### Scenario: Profile cap applies across campaigns

- **GIVEN** a profile with `monthlyCapUsd: 5` that has spent 5 USD this month in campaign C1
- **WHEN** a generation is requested through it in campaign C2, whose budget has room
- **THEN** it is refused with `state: "budget_exhausted"`

#### Scenario: Admin is not exempt

- **GIVEN** an exhausted budget
- **WHEN** an admin runs a trial generation on a paid profile
- **THEN** it is refused with `state: "budget_exhausted"`

### Requirement: Limit configuration endpoint

The API SHALL expose `PATCH /campaigns/:campaignId/ai/config/limits`, guarded by `JwtRequiredGuard`, `CampaignAccessGuard`, and `AdminGuard`, accepting any subset of the campaign's limits and budget. Invalid values SHALL be rejected with HTTP 400 and nothing changed. A change SHALL apply to the next request.

#### Scenario: Update the budget

- **WHEN** an admin PATCHes `{ monthlyBudgetUsd: 10 }`
- **THEN** the config has the new budget and the other limits are unchanged

#### Scenario: Invalid limit

- **WHEN** an admin PATCHes `{ requestsPerMinutePerUser: 0 }`
- **THEN** the response is HTTP 400

### Requirement: Usage reports

The API SHALL expose, under the campaign admin guards, `GET /campaigns/:campaignId/ai/usage?from&to&groupBy`, where `groupBy` is `day`, `profile`, `task`, or `user`. `from` and `to` SHALL default to the current UTC month. The response SHALL carry totals and one row per group, each with requests, input, output, and cache tokens, `costUsd`, average latency, and a count of failed or refused attempts. Rows grouped by `user` SHALL include the username. It SHALL also carry `budget`: the month's spend and `monthlyBudgetUsd`.

The API SHALL expose `GET /ai/usage/profiles`, under the admin guards, returning for each profile its current month's spend and `monthlyCapUsd`.

#### Scenario: Grouping by task

- **GIVEN** events for the `assistant` and `guardian` tasks
- **WHEN** an admin reads the usage grouped by `task`
- **THEN** there is one row per task, and the row totals add up to the overall totals

#### Scenario: Usage is scoped to the campaign

- **GIVEN** events in campaigns C1 and C2
- **WHEN** an admin reads the usage of C1
- **THEN** no event of C2 is counted

#### Scenario: Refusals are visible

- **GIVEN** a request refused by the rate limit
- **WHEN** an admin reads the usage
- **THEN** the refused attempt is counted and adds no tokens or cost

#### Scenario: Invalid group

- **WHEN** an admin reads the usage with `groupBy=colour`
- **THEN** the response is HTTP 400

#### Scenario: Player cannot read usage

- **WHEN** a player who belongs to the campaign reads its usage
- **THEN** the response is HTTP 403

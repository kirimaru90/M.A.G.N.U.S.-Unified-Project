## ADDED Requirements

### Requirement: Lightweight terminal resolve
The API SHALL expose `POST /campaigns/:id/terminals/resolve` that confirms a terminal is reachable by the caller and records a hidden-terminal unlock, without returning playback content. The route SHALL require a valid JWT (unauthenticated → HTTP 401) and SHALL apply the same campaign-level access rules as `GET /campaigns/:id/terminals` (inaccessible campaign → HTTP 404).

The body SHALL carry exactly one of `hiddenId` (non-empty string) or `terminalId` (string). A body with neither, both, or a non-string value SHALL be rejected with HTTP 400.

- **`{ hiddenId }`**: the route SHALL find the terminal in campaign `:id` whose `content.meta.hiddenId` equals the value, regardless of `meta.public`. For a player caller it SHALL `$addToSet` the `hiddenId` into `user.unlockedHiddenIds.<campaignId>`. Admin callers SHALL NOT have `unlockedHiddenIds` modified. When no terminal matches, the route SHALL return HTTP 404 and, if the caller's `unlockedHiddenIds.<campaignId>` contains the value, SHALL `$pull` it (the same self-heal as `by-hidden-id`).
- **`{ terminalId }`**: the route SHALL find the terminal with that id in campaign `:id` and SHALL return it only if the caller could see it in `GET /campaigns/:id/terminals` (admin; or `meta.public === true`; or its `hiddenId` is already in the caller's unlocks). Otherwise, including a malformed id or a terminal of another campaign, it SHALL return HTTP 404. This form SHALL NOT record any unlock.

On success the response SHALL be HTTP 200 with `{ id, title, isPublic, hiddenId?, shareable, status }`, where `status` is `"added"` when this call inserted the `hiddenId` into the caller's unlocks and `"known"` in every other case. The route SHALL NOT return `content`, `localState` or `globalState`, SHALL NOT increment `viewCount`, and SHALL NOT write `lastCampaignId`.

#### Scenario: Player unlocks a hidden terminal by name
- **GIVEN** terminal T in campaign C has `meta.hiddenId == "vault-101"`, `meta.public == false`, and `viewCount == 3`
- **AND** assigned player U has `unlockedHiddenIds.C == []`
- **WHEN** U calls `POST /campaigns/C/terminals/resolve` with `{ "hiddenId": "vault-101" }`
- **THEN** the response is HTTP 200 with `status == "added"`, `id == T`, and no `content` key
- **AND** U's `unlockedHiddenIds.C` contains `"vault-101"`
- **AND** T's `viewCount` is still `3` and U's `lastCampaignId` is unchanged

#### Scenario: Resolving an already unlocked terminal reports known
- **GIVEN** player U already has `"vault-101"` in `unlockedHiddenIds.C`
- **WHEN** U resolves `{ "hiddenId": "vault-101" }` in campaign C
- **THEN** the response is HTTP 200 with `status == "known"`

#### Scenario: Admin resolve never unlocks
- **WHEN** an admin resolves `{ "hiddenId": "vault-101" }` in campaign C
- **THEN** the response is HTTP 200 with `status == "known"` and the admin's `unlockedHiddenIds` is unchanged

#### Scenario: Unknown name is 404 and self-heals
- **GIVEN** player U has a stale `"gone-7"` in `unlockedHiddenIds.C` and no terminal in C has that `hiddenId`
- **WHEN** U resolves `{ "hiddenId": "gone-7" }` in campaign C
- **THEN** the response is HTTP 404 and `"gone-7"` is removed from U's `unlockedHiddenIds.C`

#### Scenario: Public terminal resolves by id
- **GIVEN** terminal P in campaign C has `meta.public == true`
- **WHEN** a player assigned to C resolves `{ "terminalId": "<P>" }`
- **THEN** the response is HTTP 200 with `status == "known"` and `isPublic == true`

#### Scenario: Private terminal by id without unlock is 404
- **GIVEN** terminal T is non-public and player U has not unlocked its `hiddenId`
- **WHEN** U resolves `{ "terminalId": "<T>" }` in its campaign
- **THEN** the response is HTTP 404 and no unlock is recorded

#### Scenario: Body must carry exactly one key
- **WHEN** a caller posts `{}` or `{ "hiddenId": "a", "terminalId": "b" }`
- **THEN** the response is HTTP 400

#### Scenario: Unauthenticated resolve is rejected
- **WHEN** a request without a JWT calls the resolve route
- **THEN** the response is HTTP 401

### Requirement: Terminal shareable flag
Terminal content `meta` SHALL accept an optional boolean `shareable`. A non-boolean value SHALL be rejected with HTTP 400 on create, update and import. An absent `shareable` SHALL mean `true`. The value SHALL be persisted as authored and returned unchanged in `content.meta` by detail, load and export.

Every terminal summary returned by `GET /campaigns/:id/terminals` SHALL include `shareable` (boolean), equal to `content.meta.shareable` and `true` when absent.

#### Scenario: shareable round-trips
- **WHEN** an admin creates a terminal with `meta.shareable: false` and then reads its detail
- **THEN** `content.meta.shareable` is `false`

#### Scenario: Absent shareable is reported as true
- **WHEN** a terminal whose `meta` has no `shareable` key is listed
- **THEN** its summary has `shareable == true`

#### Scenario: Non-boolean shareable rejected
- **WHEN** an admin creates a terminal with `meta.shareable: "yes"`
- **THEN** the response is HTTP 400

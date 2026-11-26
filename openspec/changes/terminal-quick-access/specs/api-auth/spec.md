## ADDED Requirements

### Requirement: Login handoff code minting
The API SHALL expose `POST /auth/handoff`, requiring a valid JWT (otherwise HTTP 401), with an optional body `{ remember?: boolean }` (non-boolean → HTTP 400; absent → `false`). It SHALL generate a code of at least 32 cryptographically random bytes, encoded base64url, and persist only its SHA-256 hash together with the caller's user id, `remember`, the caller's JWT `exp` as `notAfter`, and an `expiresAt` 60 seconds in the future. A TTL index on `expiresAt` SHALL remove expired records. The response SHALL be HTTP 201 with `{ code, expiresIn: 60 }`. The plaintext code SHALL never be stored or logged.

#### Scenario: Authenticated user mints a code
- **WHEN** an authenticated player calls `POST /auth/handoff` with `{ "remember": true }`
- **THEN** the response is HTTP 201 with a non-empty string `code` and `expiresIn == 60`
- **AND** the stored record holds a hash that differs from `code`

#### Scenario: Minting requires authentication
- **WHEN** `POST /auth/handoff` is called without a JWT
- **THEN** the response is HTTP 401

### Requirement: Login handoff redemption
The API SHALL expose `POST /auth/handoff/redeem` with body `{ code: string }`, requiring no JWT. It SHALL atomically find and delete the record whose hash matches and whose `expiresAt` is in the future, so that a code is redeemable at most once even under concurrent requests. On success it SHALL issue a JWT for the stored user, with the same claims as `POST /auth/login`, and with `exp = min(now + (remember ? 365 days : 24 hours), notAfter)`. It SHALL respond HTTP 200 with `{ accessToken, role, expiresIn, remember }`, where `expiresIn` is the issued lifetime in seconds.

Redemption SHALL fail with HTTP 401 and a generic message, without distinguishing the cause, when the code is unknown, already used or expired, when the user no longer exists, or when the computed `exp` is not in the future. A missing or non-string `code` SHALL be HTTP 400.

#### Scenario: Code redeems once
- **GIVEN** a freshly minted code
- **WHEN** `POST /auth/handoff/redeem` is called with it twice
- **THEN** the first response is HTTP 200 with an `accessToken` accepted by `GET /auth/me` as the minting user
- **AND** the second response is HTTP 401

#### Scenario: Expired code rejected
- **GIVEN** a code whose `expiresAt` has passed
- **WHEN** it is redeemed
- **THEN** the response is HTTP 401

#### Scenario: Issued token never outlives the source token
- **GIVEN** a code minted with `remember: true` by a session whose JWT expires in 2 hours
- **WHEN** it is redeemed
- **THEN** the issued JWT's `exp` is no later than the source JWT's `exp`, and `remember` is `true` in the response

#### Scenario: Non-remembered handoff issues at most 24 hours
- **GIVEN** a code minted with `remember: false` by a session whose JWT expires in 300 days
- **WHEN** it is redeemed
- **THEN** the issued JWT's `exp` is 24 hours after issuance and `expiresIn == 86400`

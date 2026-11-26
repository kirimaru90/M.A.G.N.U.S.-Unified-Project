## ADDED Requirements

### Requirement: Login handoff is consumed before session rehydrate
On boot, before `rehydrate()`, the emulator SHALL check `location.hash` for a `handoff=<code>` entry. When one is present it SHALL first remove the fragment from the address bar with `history.replaceState` (keeping path and query), then call `POST /auth/handoff/redeem { code }`. On HTTP 200 it SHALL store the returned `accessToken` exactly as a "Ricordami" login with the returned `remember` would (`localStorage` when `true`, otherwise `sessionStorage`, with the key removed from the other store), replacing any token already stored, including one for a different user. Then it SHALL continue the normal boot (`rehydrate()`, user config). On any failure it SHALL continue the boot with the session it already had, or anonymously, and SHALL NOT show an error screen or block the boot.

#### Scenario: Handoff logs the user in
- **WHEN** the emulator boots at `/?c=C#handoff=abc` and redeem returns `{ accessToken: "J", remember: false }`
- **THEN** `sessionStorage.robco_session` is `"J"`, `localStorage` holds no `robco_session`, and `location.hash` is empty

#### Scenario: Handoff replaces another user's session
- **GIVEN** `localStorage.robco_session` holds a token of user A
- **WHEN** the emulator boots with a handoff that redeems to a token of user B with `remember: true`
- **THEN** `localStorage.robco_session` holds user B's token and the boot proceeds as user B

#### Scenario: Failed redeem does not block boot
- **WHEN** the emulator boots with `#handoff=used` and redeem returns HTTP 401
- **THEN** the fragment is still stripped and the boot proceeds with the previously stored session (or anonymously)

### Requirement: Deep-link boot routing
On boot the emulator SHALL read the query parameters `c` (campaign id), `t` (terminal id), `personal` (character id) and `h` (hidden id). When `c` is present it SHALL resolve it against `GET /campaigns` and enter that campaign through `onCampaignSelected` (applying per-campaign config). Then, considering at most one target with priority `t` > `personal` > `h`:

- **only `c`**: the campaign's terminal list SHALL be shown.
- **`t`**: the terminal SHALL be loaded through `GET /terminals/<t>/load` and played through the normal loading path (typewriter intro, optional fictional-login gate, then play). A failure SHALL show the standard read-error treatment with a return-to-list control.
- **`personal`**: the personal terminal SHALL be launched through `GET /campaigns/<c>/characters/<personal>/terminal`, exactly as when picking that character in the character-selection screen. A failure SHALL show the standard read-error treatment with a return-to-list control.
- **`h`**: the emulator SHALL issue `GET /campaigns/<c>/terminals/by-hidden-id/<h>` and feed a 2xx payload directly to playback. On any failure it SHALL show the campaign's terminal list with the secret-name input pre-filled with `h` and `ARCHIVIO NON TROVATO` displayed.

When `c` does not resolve (not in the list, request failure, or anonymous user and private campaign), the emulator SHALL show the campaign-selection screen. Parameters other than `c` without `c` SHALL be ignored. After routing begins, the emulator SHALL replace the URL with the bare app path (`./`) via `history.replaceState`, so a reload does not reopen the target. Disconnecting from a deep-linked terminal SHALL return to that campaign's terminal list.

#### Scenario: Campaign-only link opens the terminal list
- **WHEN** an authenticated user boots `/?c=C` and C is in their `GET /campaigns`
- **THEN** campaign C's terminal list is mounted and the campaign-selection screen is not rendered

#### Scenario: Terminal link plays the terminal
- **WHEN** the user boots `/?c=C&t=T`
- **THEN** the emulator issues `GET /terminals/T/load` and plays terminal T
- **AND** the address bar shows the bare app path without query

#### Scenario: Personal link plays the character terminal
- **WHEN** the character's owner boots `/?c=C&personal=K`
- **THEN** the emulator issues `GET /campaigns/C/characters/K/terminal` and shows the `SCHEDA PERSONALE — <NOME>` start banner

#### Scenario: Hidden-id link unknown
- **WHEN** the user boots `/?c=C&h=nope` and the by-hidden-id lookup returns 404
- **THEN** campaign C's terminal list is shown with the secret input containing `nope` and `ARCHIVIO NON TROVATO` visible

#### Scenario: Target priority
- **WHEN** the user boots `/?c=C&t=T&h=vault-101`
- **THEN** only `GET /terminals/T/load` is issued and no by-hidden-id lookup is made

#### Scenario: Unresolvable campaign falls back
- **WHEN** the user boots `/?c=UNKNOWN&t=T`
- **THEN** the campaign-selection screen is shown and no terminal load is issued

#### Scenario: Disconnect returns to the campaign's list
- **WHEN** the user disconnects from a terminal reached through `/?c=C&t=T`
- **THEN** campaign C's terminal list is shown

### Requirement: Deep-link navigations are served from the shell offline
The emulator's service worker SHALL answer navigation requests to the app path with the cached shell regardless of the query string (matching with `ignoreSearch` for navigations only), so that a deep-link URL boots the app shell when the network is unavailable. Non-navigation requests SHALL keep their existing classification.

#### Scenario: Offline deep link boots the shell
- **GIVEN** the service worker has installed and the network is offline
- **WHEN** the browser navigates to `/?c=C&t=T`
- **THEN** the cached `index.html` shell is served (not the offline fallback page)

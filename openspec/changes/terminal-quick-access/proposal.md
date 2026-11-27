## Why

At the table, reaching a RobCo terminal is slow. A player has to leave the Pip-Boy, open the terminal emulator, log in again (the two apps run on separate origins and do not share their stored token), pick the campaign and then the terminal, and type a hidden archive name by hand. Nothing links into the emulator, so a GM cannot put a QR code on a prop, and players cannot pass a found archive to each other. This change makes the terminal one tap away from the Pip-Boy, already logged in as the same user in the same campaign, and makes terminals shareable as QR codes.

## What Changes

- **Pip-Boy `⌨` bezel knob** opens a `TERMINALI` popup. The popup lists the player's personal sheet (`SCHEDA PERSONALE`) and every terminal the player can see in the current campaign (public, plus hidden ones already unlocked). A `cerca…` filter narrows the list by title, as in the codex. A `+ AGGIUNGI TERMINALE` button opens the hidden-archive name input and a `◎ SCANSIONA QR` camera scanner (vendored `jsQR`).
- **The `⌨` knob ships hidden**: it stays in `index.html` with its `hidden` attribute and its wiring in `chrome.js`, so the visible bezel keeps `⚙`, the grille and `✎`. Removing the attribute brings it back.
- **INFO › Terminali**: the same panel is also the first `INFO` subtab of the sheet, ahead of Codex, Quest and Note.
- **One result popup** for both a typed name and a scanned QR: `ARCHIVIO AGGIUNTO` / `ARCHIVIO GIÀ NOTO` / `ARCHIVIO NON TROVATO` / `ALTRA CAMPAGNA` / `QR NON VALIDO` / `COLLEGAMENTO FALLITO`. When the archive is found, the popup offers `▸ APRI ORA` and `✕ PIÙ TARDI`. All popups reuse the existing `.pb-popup` style.
- **Sharing from the Pip-Boy**: every visible terminal except the personal sheet has a `◈` control that opens a popup showing a QR code for it. The QR is drawn by a vendored encoder, unless the terminal's author has disabled sharing.
- **New API `POST /campaigns/:id/terminals/resolve`**: a lightweight lookup by `hiddenId` or by `terminalId`. It records the unlock and reports `added` or `known`. It returns **no** playback payload, does **not** increment `viewCount`, and does **not** write `lastCampaignId`.
- **New API login handoff**: `POST /auth/handoff` mints a single-use code valid for 60 seconds. `POST /auth/handoff/redeem` exchanges that code for a JWT whose lifetime never exceeds that of the source token. The Pip-Boy mints a code at the moment of the tap and passes it in the URL fragment (`#handoff=`).
- **Emulator deep-link boot**: `?c=<campaignId>` opens that campaign's terminal list. Adding `&t=<terminalId>`, `&personal=<characterId>` or `&h=<hiddenId>` opens a specific terminal. On boot the emulator redeems `#handoff`, strips it from the URL, and skips the last-campaign landing whenever a deep link is present. Deep-link navigations work offline from the cached shell.
- **New terminal content flag `meta.shareable`** (optional, default `true`). It is authored in the CMS metadata editor and exposed on the terminal summary. When it is `false`, the Pip-Boy hides `◈` for that terminal.
- **CMS QR codes**: a QR action on the terminals list and on the terminal detail page, with preview, SVG and PNG download, and print. A private terminal without a `hiddenId` cannot get a QR, and the disabled action says why. The GM can make QR codes regardless of `shareable`.
- **Android**: the QR encodes plain `https://terminal.<host>/…` URLs. Android routes these to the installed terminal app (its WebAPK) when the link is opened from another app. Whether a link tapped inside the installed Pip-Boy opens the installed terminal or an in-app Custom Tab is verified by a device spike. `intent://` links are not viable, because WebAPK package names are random.

## Capabilities

### New Capabilities
- `pipboy-terminal-access`: the `⌨` knob, the `TERMINALI` popup, the hidden-name input, the QR scanner, the result popup, the share popup, and opening the emulator with a login handoff.
- `emulator-deep-link-boot`: boot-time routing from URL parameters (`c`, `t`, `personal`, `h`), redeeming the `#handoff` fragment, URL cleanup, and offline deep-link navigation.
- `cms-terminal-qr`: QR generation, download and printing for terminals in the backoffice.

### Modified Capabilities
- `api-terminals`: adds the `resolve` endpoint and the `meta.shareable` flag (validation, and the `shareable` field on the summary).
- `api-auth`: adds the single-use login handoff (mint and redeem).
- `emulator-session-landing`: the last-campaign landing on boot is skipped when the boot URL carries a deep link.
- `emulator-pwa-installability`: every `src/` module is in the versioned shell cache (a stale module from the content cache could break the first boot after a deploy), and the worker honours a `SKIP_WAITING` message.
- `emulator-terminal-configuration`: Options opens from an `[ Opzioni ]` footer button as well as the `o` key, and gains a `[ CERCA AGGIORNAMENTI ]` update check.
- `emulator-real-user-auth`: the status footer action row holds `[ Opzioni ]` beside the auth action.
- `pipboy-sheet-navigation`: `INFO` gains a first subtab, `Terminali`, which also enters the flattened traversal order.
- `pipboy-character-sheet`: `INFO › Note` becomes the fourth `INFO` subtab.
- `pipboy-terminal-chrome`: the bottom bezel gains a third knob (`⌨`); the glyph vocabulary gains `⌨ ◈ ◎`; the lit-state rules cover three knobs.
- `cms-terminal-content-schema`: `meta.shareable` becomes an optional boolean that defaults to `true`.
- `cms-terminal-metadata-state-users-editor`: the metadata section gains a **Condivisibile** checkbox.

## Impact

- **apps/api**: `auth` module (new handoff collection with a TTL index, two routes), `terminals` module (resolve route and service method, `MetaDto.shareable`, `shareable` on the summary).
- **apps/terminal**: `src/main.js` boot sequence, `src/api/session.js` (adopt a redeemed token), `sw.js` (navigation lookup ignores the query string, every module in the shell list, `SKIP_WAITING`), `src/screens/options.js` (update check), the campaign-select and terminal-list footers (`[ Opzioni ]`). No `index.html` change is required.
- **apps/pip-boy**: `index.html` (third knob), new `src/engine/terminal-access` modules (the shared panel and the add popup among them), the `INFO › Terminali` subtab (`src/tabs/terminals.js`, `src/screens/sheet.js`), vendored `src/vendor/jsqr/` and a QR encoder, `sw.js` shell list, a terminal-origin setting in `src/api/config.js`.
- **apps/cms**: terminals list and detail actions, a new QR dialog, the metadata section, the domain schema, and the new npm dependency `qrcode`.
- **Content-creator workflow**: authors gain one optional JSON field, `"meta": { "title": "Registro del Sovrintendente", "hiddenId": "vault-101", "shareable": false }`. Existing olonastri keep working unchanged (absent means shareable). A hidden archive's QR effectively hands out its `hiddenId`, so authors use `shareable: false` for archives that must stay a personal discovery.
- **Security**: tokens never appear in a URL. Only a 60-second, single-use, hashed-at-rest code travels in the fragment, which the browser does not send to the server and the emulator strips immediately.
- **Deploy**: nothing changes in Caddy or nginx. Camera access needs HTTPS, which every environment already has.

## Testing

- **api (Jest unit, `src/**/*.spec.ts`)**: handoff service (code hashing, single use, 60-second expiry, lifetime capped by the source token, remember flag carried through); terminals service `resolve` (`added` vs `known`, `$addToSet` for players only, admin never unlocks, self-heal `$pull` on 404, no `viewCount` or `lastCampaignId` write, the `terminalId` form returns 404 for a private terminal that is not unlocked); `MetaDto.shareable` validation.
- **api (e2e, `test/*.e2e-spec.ts`, mongodb-memory-server)**: extend `auth.e2e-spec.ts` (mint, redeem, reused code, expired code, unauthenticated mint) and `terminals.e2e-spec.ts` (resolve flows, `shareable` round-trip, `shareable` on the summary).
- **emulator (Playwright, `apps/terminal/tests/deep-link.spec.ts`, new feature area)**: loads `index.html` with `?c`, `?c&t`, `?c&personal`, `?c&h` (both found and not found) and `#handoff` against the mocked API, and asserts on the live DOM: which screen is mounted, that the fragment and parameters are stripped, that a deep link takes precedence over the last-campaign landing, and that a failed redeem still boots. Extend `boot.spec.ts` with the offline deep-link navigation check.
- **pip-boy (Playwright)**: new `tests/terminal-access.spec.ts` covers the knob opening the popup, list contents, the personal row without `◈`, `◈` hidden when `shareable: false`, the share popup rendering a QR, every result-popup state for a typed name, `▸ APRI ORA` minting a handoff and opening the expected URL, and the scanner fed by Chromium's fake video capture of a QR file with the camera stopped on close. Extend `terminal-chrome.spec.ts` for three knobs and the rounded-element list, and `pwa-installability.spec.ts` for the new vendored files in the shell cache.
- **cms (Vitest)**: specs for the QR dialog component (URL composition for public and hidden terminals, the disabled state, download triggers), the metadata section (`Condivisibile` round-trip), and the schema (`shareable` defaults to `true`).
- **Not automatable**: the Android WebAPK-to-WebAPK link behaviour, which needs real installed apps on a device. This is covered by an explicit manual spike task, and its outcome is recorded in `design.md`.

## 1. API — terminal `shareable` flag

- [x] 1.1 Add `@IsOptional() @IsBoolean() shareable?: boolean` to `MetaDto` in `apps/api/api/src/terminals/dto/terminal-content.dto.ts`. Example content: `"meta": { "title": "Registro del Sovrintendente", "hiddenId": "vault-101", "shareable": false }`
- [x] 1.2 Add `shareable` (`content.meta.shareable ?? true`) to the summary built for `GET /campaigns/:id/terminals` in `terminals.service.ts`
- [x] 1.3 Tests: unit spec for the summary mapping (absent → `true`, `false` kept); extend `test/terminals.e2e-spec.ts` with create/detail round-trip, summary `shareable`, and 400 on a non-boolean value. Run `npx jest src/terminals/terminals.service.spec.ts` and `npm run test:e2e -- terminals`

## 2. API — `POST /campaigns/:id/terminals/resolve`

- [x] 2.1 Add `ResolveTerminalDto` (exactly one of `hiddenId` / `terminalId`, enforced by a custom validator → 400)
- [x] 2.2 Implement `TerminalsService.resolve(campaignId, dto, user)`: campaign access as in the list route; the `hiddenId` form with `$addToSet` for players (status from `modifiedCount`) and the self-heal `$pull` on a miss; the `terminalId` form with the list's visibility rule; return the summary plus `status`. No `viewCount` and no `lastCampaignId` write
- [x] 2.3 Add the controller route (JWT guard required, `POST`, Swagger docs)
- [x] 2.4 Tests: unit specs for each branch (added/known, admin no-unlock, self-heal, private-by-id 404, viewCount untouched); extend `test/terminals.e2e-spec.ts` with player unlock, then the terminal listed with `hiddenId`, 400 bodies, 401 without a token. Run only those files

## 3. API — login handoff

- [x] 3.1 Add the `AuthHandoff` Mongoose schema (`codeHash` unique, `userId`, `remember`, `notAfter`, `expiresAt` with `expireAfterSeconds: 0`) in `apps/api/api/src/auth/schemas/`
- [x] 3.2 `AuthService.mintHandoff(user, jwtExp, remember)`: 32 random bytes in base64url; store the SHA-256 hash; return `{ code, expiresIn: 60 }`
- [x] 3.3 `AuthService.redeemHandoff(code)`: `findOneAndDelete` with `expiresAt > now`; load the user; `exp = min(now + lifetime(remember), notAfter)`; sign with the existing JWT config; a generic 401 on every failure
- [x] 3.4 Controller routes `POST /auth/handoff` (JWT guard; reads `exp` from the verified token) and `POST /auth/handoff/redeem` (public), with DTOs and Swagger docs
- [x] 3.5 Tests: `auth.service.spec.ts` covering hash ≠ code, single use, expiry, lifetime cap by `notAfter`, 24h vs 365d, deleted user; extend `test/auth.e2e-spec.ts` with mint → redeem → `/auth/me`, a reused code, an expired code (manipulate `expiresAt`), 401 on an unauthenticated mint. Run only those files

## 4. Emulator — handoff and deep-link boot

- [x] 4.1 `src/api/session.js`: export `adoptToken(token, remember)` (wraps `_setToken`) and `redeemHandoff(code)` (`POST /auth/handoff/redeem`, returns `null` on failure)
- [x] 4.2 `src/main.js`: before `rehydrate()`, parse `#handoff=`, `history.replaceState` to drop the fragment, then redeem and adopt
- [x] 4.3 `src/main.js`: parse `c`/`t`/`personal`/`h`; when `c` is present, skip `tryLandOnLastCampaign`; resolve the campaign through `GET /campaigns`, then `onCampaignSelected` and the target handler (priority `t` > `personal` > `h`); `replaceState('./')`; fall back to campaign select
- [x] 4.4 `src/screens/terminal-list.js`: accept an optional `{ prefillHidden, showNotFound }` so the `h` failure path renders a pre-filled input with `ARCHIVIO NON TROVATO`
- [x] 4.5 `sw.js`: for `request.mode === 'navigate'` on the app path, match the shell with `{ ignoreSearch: true }`; bump the cache version through the existing stamping
- [x] 4.6 Tests: new `apps/terminal/tests/deep-link.spec.ts` (mocked API) covering `?c`, `?c&t`, `?c&personal`, `?c&h` found and not found, priority, unknown campaign, the URL stripped after routing, a deep link beating `lastCampaignId`, a handoff stored in session vs local storage, a handoff replacing another user, a failed redeem still booting, disconnect returning to the list; extend `tests/boot.spec.ts` with the offline `/?c=…` shell check. Run `npx playwright test tests/deep-link.spec.ts tests/boot.spec.ts`. Manual check: open `index.html?c=<id>&t=<id>` against a local stack (still to do by hand: no local stack in the cloud session)

## 5. Pip-Boy — bezel knob and chrome

- [x] 5.1 `index.html`: add the `⌨︎` knob (`#pb-terminal-knob`, `aria-label="Terminali"`) between the grille and `✎`; CSS so the grille gives up the width and the band stays 56 px
- [x] 5.2 `src/engine/chrome.js`: wire the enabled/dimmed state (current campaign present) and the lit state (driven by the terminal-access popups)
- [x] 5.3 Tests: extend `tests/terminal-chrome.spec.ts` with three knobs in order `⚙ grille ⌨ ✎`, the knob size ≥ 36 px, the 56 px band, the rounded-element list including the new knob, no emoji, dimmed on the login screen. Run `npx playwright test tests/terminal-chrome.spec.ts`

## 6. Pip-Boy — terminal access popups

- [x] 6.1 `src/api/config.js`: `TERMINAL_ORIGIN` (derived from `pipboy.` → `terminal.`, with an override); `src/api/terminals.js`: `listTerminals`, `resolveTerminal`, `mintHandoff`
- [x] 6.2 Vendor `src/vendor/jsqr/jsQR.js` and the QR encoder (`src/vendor/qrcode/`), with licence files; add a lazy classic-script loader; add both to the `sw.js` shell list
- [x] 6.3 `src/engine/terminal-access/popup.js`: the `TERMINALI` popup (personal row when the viewer is the owner or an admin on the sheet; the list with `◉`/`◈`; empty and error states; the name input)
- [x] 6.4 `src/engine/terminal-access/open.js`: mint the handoff inside the gesture, then open a synthesized `_blank` anchor; the no-fragment fallback
- [x] 6.5 `src/engine/terminal-access/result-popup.js`: the six outcomes with their actions; refresh the list on `added`
- [x] 6.6 `src/engine/terminal-access/scanner.js`: `getUserMedia`, the rAF decode loop with jsQR (`attemptBoth`), URL validation (origin, `c`, `t`/`h`, current campaign), track stops on close/back/`visibilitychange`/`pagehide`, the camera-denied state
- [x] 6.7 `src/engine/terminal-access/share-popup.js`: the `CONDIVIDI ARCHIVIO` popup with the SVG QR (dark ink on a phosphor panel, ECC M, quiet zone 4); `?c&t` vs `?c&h`
- [x] 6.8 Integrate with `back.js` overlay stacking and `chrome.js` lit state
- [x] 6.9 Tests: new `tests/terminal-access.spec.ts` covering the popup list and markers, the personal row without `◈`, `shareable:false` hiding `◈`, a typed name → added/known/404/network result popups, `▸ APRI ORA` opening `<origin>/?c&t#handoff=…` (capture the popup page URL), the mint-failure fallback, back closing only the top popup, a share popup QR that decodes (via jsQR in the page) to the expected URL, the scanner with Chromium `--use-fake-device-for-media-stream --use-file-for-fake-video-capture=tests/fixtures/qr-hidden.mjpeg` resolving and ending tracks, the foreign-QR and other-campaign states, the camera-denied state. Extend `tests/pwa-installability.spec.ts` with the vendored files in the shell cache. Run only those files

## 7. CMS — `shareable` and QR

- [x] 7.1 `src/app/domain/terminal-schema.ts`: `shareable: z.boolean().optional().default(true)`; update `terminal.types.ts` and the summary type with `shareable`
- [x] 7.2 `editor/metadata-section.ts`: the **Condivisibile** checkbox with its hint, bound to `meta.shareable`
- [x] 7.3 Add the npm `qrcode` dependency (and `@types/qrcode`); terminal origin config (`cms.` → `terminal.` with an override)
- [x] 7.4 New `features/terminals/terminal-qr-dialog.ts`: URL composition, the SVG preview, the SVG and PNG downloads (slug of the title), print
- [x] 7.5 The QR action on the terminals list row and on the detail page header; disabled with a tooltip for a private terminal without a `hiddenId`
- [x] 7.6 Tests: Vitest specs for the schema default/rejection, the metadata section round-trip, the dialog (public/hidden URL, download filenames, rendered SVG non-empty), the action disabled state. Run `npx ng test --include <each touched spec>`

## 8. Android spike (manual)

- [ ] 8.1 Install both PWAs from Chrome on at least one Android device; from the installed Pip-Boy tap `▸ APRI ORA`; record whether it opens the installed terminal, a Custom Tab, or Chrome, and whether the handoff logs in
- [ ] 8.2 Scan a CMS-printed `?c&h` QR with the phone's own camera app; record whether it opens the installed terminal and whether the hidden terminal plays (with the terminal's own session)
- [ ] 8.3 Record device, Android version, Chrome version and outcomes under "Open Questions" in `design.md`; if the result is a Custom Tab, note any follow-up

## 9. Emulator — shell cache, update check and Options access (from the Android test)

- [x] 9.1 `sw.js`: list every `src/**` module (plus `icons/favicon-32.png`) in `REQUIRED_SHELL_URLS`, so no module is served from the never-purged content cache; handle the `SKIP_WAITING` message
- [x] 9.2 `src/screens/options.js`: a `SOFTWARE` row with `[ CERCA AGGIORNAMENTI ]` (ported from the Pip-Boy settings update check). No automatic reload on `controllerchange`, since it would lose the stripped deep link and handoff
- [x] 9.3 `campaign-select.js` and `terminal-list.js`: an `[ Opzioni ]` button in a `.boot-status-actions` row, before the auth action; the terminal list scopes Options to the current campaign
- [x] 9.4 Tests: new `tests/options-access.spec.ts` (footer buttons in order and opening Options on both screens, update check with no registration reloads, already up to date, every `src/` file listed in the shell). Run `npx playwright test`
- [x] 9.5 Close the HTTP-cache gap the Pip-Boy already closed (`deploy-cache-busting`): `nginx.conf` serves every path with `Cache-Control: no-cache`, and the `sw.js` install fetches the shell with `{ cache: 'reload' }`, so a new cache version is never filled with a stale `main.js` from the browser HTTP cache

## 10. Wrap-up

- [x] 10.1 `apps/api/api`: `npm test`, `npm run test:e2e`, `npm run test:cov`. All green, changed files ≥ 80% line coverage
- [x] 10.2 `apps/terminal`: `npx playwright test`. All green
- [x] 10.3 `apps/pip-boy`: `npx playwright test`. All green
- [x] 10.4 `apps/cms`: `npm test`. All green, ≥ 70% line coverage
- [x] 10.5 Update `URLS.md` with the deep-link format and `README.md` with a short note on the Pip-Boy terminal access and the CMS QR codes

## 11. Pip-Boy — terminal filter, add button and INFO › Terminali

- [x] 11.1 `src/engine/terminal-access/panel.js`: the shared known-terminals panel (`cerca…` filter with accent folding, rows repainted without losing focus, personal row pinned and unfiltered, `NESSUN RISULTATO`, `+ AGGIUNGI TERMINALE`, `pb:terminals-changed` refresh)
- [x] 11.2 `src/engine/terminal-access/add-popup.js`: the `AGGIUNGI ARCHIVIO` popup with the name input and `◎ SCANSIONA QR`; it closes on `added`/`known` and stays open on any other outcome. `popup.js` now only mounts the panel
- [x] 11.3 `src/tabs/terminals.js` and `src/screens/sheet.js`: `INFO › Terminali` as the first INFO subtab, with the filter kept per sheet; add the new modules to the `sw.js` shell list
- [x] 11.4 Tests: extend `tests/terminal-access.spec.ts` (filter, no results, pinned personal row, the add popup and back, a found archive closing it, a miss keeping it, the subtab landing, opening and filter persistence, adding from the subtab); update `tests/two-level-nav.spec.ts` for the four INFO subtabs and the traversal order. Run `npx playwright test` (570 passed)

## 12. Pip-Boy — hide the `⌨` bezel knob

- [x] 12.1 `index.html`: add `hidden` to `#pb-terminal-knob`; `pipboy.css`: `#pb-terminal-knob[hidden] { display: none; }` (`.pb-knob` sets `display: flex`). Keep the markup, the `chrome.js` wiring and the popup modules unchanged
- [x] 12.2 Tests: `tests/terminal-chrome.spec.ts` asserts the knob is hidden on the login screen, the dossier and the sheet, with the visible bezel `⚙ grille ✎`; the knob-specific chrome tests and `openPopup` in `tests/terminal-access.spec.ts` reveal the knob first (`revealTerminalKnob`), so the dormant code stays covered. Run `npx playwright test tests/terminal-chrome.spec.ts tests/terminal-access.spec.ts`

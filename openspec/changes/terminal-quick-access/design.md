## Context

Three front-ends talk to one API at `/api` on their own origins: `cms.<BASE_HOST>`, `terminal.<BASE_HOST>` and `pipboy.<BASE_HOST>`. The terminal and the Pip-Boy both log in through `POST /auth/login` and receive the same kind of JWT. Each app stores it under its own key in its own origin's storage (`robco_session`, `pipboy_session`), so **neither app can see the other's session**.

The emulator has no URL routing. `src/main.js` is a state machine: `rehydrate()` → optional last-campaign landing (`tryLandOnLastCampaign`) → campaign select → terminal list → terminal. Terminal access depends on **campaign and user only**: the terminal list, `unlockedHiddenIds.<campaignId>` and the state are all keyed by campaign, user or terminal. The only character-scoped terminal is the generated personal terminal (`GET /campaigns/:cid/characters/:id/terminal`, owner or admin only).

The API already returns, per user, exactly the set of terminals that user "knows": `GET /campaigns/:id/terminals` returns public terminals plus unlocked hidden ones (with `hiddenId`). The Pip-Boy can reuse this as its list without new storage.

Pip-Boy constraints: no build step; vendored libraries live under `src/vendor/` and are precached by `sw.js`; popups use `.pb-popup-overlay > .pb-popup` with `.pb-popup-close`, `.pb-popup-title`, `.pb-popup-body` and `.pb-popup-actions`; Android back closes overlays through `src/engine/back.js`; controls use glyphs only and no element is rounded except the named chrome.

## Goals / Non-Goals

**Goals:**
- From the Pip-Boy, open any known terminal in one tap, already logged in as the same user, in the same campaign.
- Make any terminal reachable from a plain URL, which also makes it reachable from a QR code.
- Unlock hidden archives from the Pip-Boy (by typed name or QR) without counting a view or loading the payload.
- Let players and the GM share terminals as QR codes, with a per-terminal opt-out for players.
- Keep tokens out of URLs.

**Non-Goals:**
- Moving the apps to one shared origin.
- A link back from the emulator to the Pip-Boy.
- Sharing the personal sheet.
- Guaranteeing that the installed terminal app opens instead of a Custom Tab. That is platform behaviour; the spike only measures it.
- Making codes inverted (light on dark) or styled beyond what scanners reliably read.

## Decisions

### D1. Login handoff with a single-use code (not a token in the URL, not one origin)

The Pip-Boy calls `POST /auth/handoff { remember }` (JWT required) **at the moment of the tap** and receives `{ code, expiresIn: 60 }`. It opens `https://terminal.<host>/?c=…&t=…#handoff=<code>`. Before anything else, the emulator removes the fragment with `history.replaceState`, then calls `POST /auth/handoff/redeem { code }` (no auth) and receives `{ accessToken, expiresIn, role, remember }`. It stores the token with the same `localStorage` / `sessionStorage` rule as a login with "Ricordami", through a new `adoptToken(token, remember)` in `session.js`.

Storage on the server: collection `auth_handoffs` with `{ codeHash: sha256(code), userId, remember, notAfter (source JWT exp), expiresAt }`. A TTL index on `expiresAt` does the cleanup. Redeem uses `findOneAndDelete({ codeHash, expiresAt: { $gt: now } })`, which makes the code single-use even under concurrent redeems. The code is 32 random bytes in base64url. The issued token's `exp` is `min(now + (remember ? 365d : 24h), notAfter)`. If that is not in the future, or the user no longer exists, the redeem fails. Every failure is a generic 401.

- *Token in the fragment*: rejected. A remembered token lasts 365 days and would end up in history, screenshots and shared links.
- *One origin with path scopes*: rejected. It would rework deploy, both service workers, and the installed PWAs.

A handoff **replaces** any existing terminal session, including one for a different user, because the tap states what the user wants. A failed redeem never blocks the boot: the emulator continues with whatever session it has, or anonymously.

### D2. Deep links as query parameters on the root

The format is `?c=<campaignId>` plus at most one target. If several targets are present, the priority is `t` > `personal` > `h`. Query parameters on `/` need no change to nginx or Caddy, and they stay inside the manifest `scope: "./"`, so Android's WebAPK intent filter matches them.

Boot routing replaces `tryLandOnLastCampaign` whenever `c` is present:
1. Redeem the handoff (if any), then `rehydrate()` and apply the user config.
2. Resolve `c` against `GET /campaigns`. If it is missing, fall back to campaign select (this is also the anonymous case for private campaigns).
3. Call `onCampaignSelected(campaign)` with `{ skipList: true }` when there is a target. Then:
   - `t` → `handleTerminalSelected(t)`
   - `personal` → `handleCharacterSelected({ id })`
   - `h` → `GET by-hidden-id`. On failure it mounts the terminal list with `ARCHIVIO NON TROVATO` shown and the name pre-filled.
4. `history.replaceState(null, '', './')` once routing has started, so a later reload does not reopen the target. Disconnecting returns to that campaign's terminal list through the existing `onDisconnect` path.

`h` exists for QR codes scanned with the phone's own camera, which bypass the Pip-Boy. `by-hidden-id` already records the unlock, and counting a view is correct in this case because the terminal is played.

The terminal's `sw.js` serves navigations through `cache.match(request, { ignoreSearch: true })` (shell only), so `/?c=…` boots offline.

### D3. A lightweight `resolve` endpoint

`POST /campaigns/:id/terminals/resolve` with **exactly one** of `{ hiddenId }` or `{ terminalId }` (otherwise 400). JWT required. Campaign access follows the list route.

- `{ hiddenId }`: finds the terminal by `content.meta.hiddenId` in the campaign, public or not. Players get `$addToSet unlockedHiddenIds.<cid>`, and the response is `status: "added"` when the set actually changed, `"known"` otherwise (already unlocked, public, or admin). On a miss, the existing self-heal `$pull` applies.
- `{ terminalId }`: visible only under the same rule as the list (public, unlocked or admin). Otherwise 404. Always `"known"`. This form serves QR codes of public terminals, which may lack a `hiddenId`.
- Response: `{ id, title, isPublic, hiddenId?, shareable, status }`. No payload, no `viewCount`, no `lastCampaignId`. Scanning is not playing; the subsequent `GET /terminals/:id/load` writes `lastCampaignId` and counts the view.
- It is a `POST` because it changes state, which also keeps service workers from ever caching it.

### D4. Pip-Boy flow: check first, then open by id

Both a typed name and a scan go to `resolve`, then to the result popup. `▸ APRI ORA` always opens `?c&t=<id>`; after an unlock the guard lets a direct load through. The archive then appears permanently in the list (which refreshes after `added`) and in the emulator's autocomplete. A row tapped directly in the list opens without `resolve`, because it is already known.

Personal row: shown only on the sheet screen when the viewer is the character's owner or an admin, since the API returns 404 otherwise. It opens `?c&personal=<characterId>`. It has no `◈`.

Knob state: `⌨` is active on every screen that has a current campaign (dossier and sheet). On the other screens it is dimmed and inert, like `✎`. It is lit while the `TERMINALI` popup, or any popup opened from it, is open.

Terminal origin: `TERMINAL_ORIGIN` lives in `src/api/config.js`. By default it is derived by replacing a leading `pipboy.` label of `location.host` with `terminal.`; an explicit override exists for development and tests. The CMS derives its origin the same way, from `cms.`.

Opening the terminal: navigation happens through a synthesized `<a href target="_blank" rel="noopener">` click, run right after the handoff request resolves, inside the tap's transient activation window. If minting fails, the terminal opens **without** a fragment; the user then sees the emulator's own session or the anonymous view.

### D5. QR reading: vendored `jsQR` only

The user chose to always ship `jsQR`, so there is a single decode path, which is also the testable one. `BarcodeDetector` is not used.

The scanner uses `getUserMedia({ video: { facingMode: 'environment' } })` into a `<video>`, and a `requestAnimationFrame` loop draws a downscaled frame (≤ 640 px) to an offscreen canvas and calls `jsQR(data, w, h, { inversionAttempts: 'attemptBoth' })`.

On the first decode the scanner stops every track and replaces itself with the result popup. Tracks are also stopped on close, on Android back, on `visibilitychange` → hidden and on `pagehide`. Camera denied or unavailable shows `ACCESSO CAMERA NEGATO` in the scanner body.

`jsQR` ships as UMD. It is loaded lazily with an injected classic `<script>` the first time the scanner opens, and it is still part of the precached shell.

URL validation: the decoded text must parse as a URL whose origin equals `TERMINAL_ORIGIN` and which carries `c` plus `t` or `h`; otherwise `QR NON VALIDO`. If `c` is not the current campaign, the result is `ALTRA CAMPAGNA`.

### D6. QR drawing

- **Pip-Boy**: a vendored, dependency-free, MIT encoder (`qrcode-generator` is the preferred candidate: plain JS, UMD, ~55 KB unminified), loaded lazily like `jsQR`. Error correction level M. The code is drawn as an SVG of `<rect>` modules in the dark screen ink on a panel filled with the **active phosphor colour**, with a quiet zone of 4 modules and no glow or blur on the modules. Dark-on-light keeps it readable by every phone camera, while the phosphor panel keeps it in-world. Square corners keep it within the control vocabulary.
- **CMS**: the npm `qrcode` package (`toString` for SVG, `toDataURL` for PNG), black on white, for printed props.
- **Contents**: public terminal → `?c&t`; non-public terminal with a `hiddenId` → `?c&h`; non-public terminal without a `hiddenId` → no QR. In the Pip-Boy, `◈` is hidden when `shareable === false`. The CMS ignores `shareable`, because the GM decides.

### D7. Bezel layout with three knobs

Left to right: `⚙`, grille, `⌨`, `✎`. The grille gives up width; the 56 px band and the knob size do not change. To avoid emoji presentation, `⌨` is rendered with U+FE0E (the variation selector that forces the text glyph).

### D8. `meta.shareable`

The API (`MetaDto`, `@IsOptional() @IsBoolean()`) and the CMS schema (`z.boolean().optional().default(true)`) accept the field. The summary always reports `shareable` (`true` when absent). No migration is needed. Export and import carry it because it is just part of `meta`.

### D9. One known-terminals panel, in the popup and in INFO › Terminali

`engine/terminal-access/panel.js` renders the filter, `+ AGGIUNGI TERMINALE` and the list into any container. The `⌨` popup mounts it in its body, and the new first `INFO` subtab (`tabs/terminals.js`) mounts it inline. The knob keeps opening the popup on the sheet too, so the `pipboy-terminal-chrome` lit-state rule is unchanged and the dossier, which has no sheet, keeps its access. Making the knob jump to the subtab instead was rejected: the knob would behave differently per screen, and its lit state would need a second meaning.

- **Filter**: the codex pattern. It matches titles after accent folding, repaints only the rows so the input keeps focus, and is never auto-focused, so the keyboard does not open on a phone. It does not match `hiddenId`, so it is not confused with the name lookup. The personal row is pinned and not filtered. In the subtab the query lives in a `WeakMap` keyed by the character, as the codex state does.
- **Add popup**: the name input and the scanner move into `AGGIUNGI ARCHIVIO`, opened by `+ AGGIUNGI TERMINALE`. A found archive closes it, so the result popup sits over the list. A miss leaves it open with the typed text. An `added` result fires `pb:terminals-changed` on `document`; every mounted panel re-fetches, and a panel that has left the DOM removes its own listener.
- **Cost**: INFO now lands on Terminali, so the first visit to INFO fetches the terminal list. Offline, the subtab shows the list error state.

## Risks / Trade-offs

- **[Android opens a Custom Tab inside the Pip-Boy instead of the installed terminal app]** → It still works: the Custom Tab shares Chrome's storage with the terminal WebAPK, so the handoff and the later session behave the same. The spike (task group 8) records actual behaviour on real devices. If behaviour is poor, a follow-up can explore `launch_handler` or a "copy link" fallback.
- **[Awaiting the handoff loses transient user activation, so the new tab is blocked]** → Activation lasts about 5 seconds in Chromium and minting is a single small request. If it proves fragile, pre-mint on `pointerdown` of the row or button (codes are cheap and expire on their own).
- **[A shared hidden QR spreads a secret]** → This is intended; `meta.shareable: false` is the author's opt-out, and the GM can still print codes.
- **[Leaked handoff code]** → It is single-use, lives 60 seconds, is stored only as a hash, travels in the fragment (never sent to servers or logs), and is stripped on arrival.
- **[`resolve` used to probe hidden names]** → The 404 is the same as `by-hidden-id`'s and auth is required; it adds no exposure beyond the existing endpoint.
- **[Bundle weight]** → `jsQR` (~250 KB unminified) and the encoder load lazily, only when the scanner or a share popup opens, and the precache is once per deploy.
- **[Local dev cameras]** → Android may refuse `getUserMedia` on pages served with Caddy's untrusted internal CA. This is documented; testing goes through Playwright's fake camera device.
- **[Deep link to a campaign the user cannot access]** → Falls back to campaign select, the same as a stale `lastCampaignId`.

## Migration Plan

1. Deploy the API first (handoff, resolve, `shareable`). The change is additive; old clients are unaffected.
2. Deploy the terminal (deep links, handoff redeem). Without the Pip-Boy it is already useful through CMS QR codes.
3. Deploy the CMS and the Pip-Boy. The service-worker cache versions are stamped per commit, so installed clients pick up the new shell.

Rollback: each app reverts on its own. The `auth_handoffs` collection is harmless and cleans itself through the TTL index, and `meta.shareable` is ignored by old clients.

## Open Questions

- **Spike outcome (to fill in)**: Android Chrome, both apps installed. Does a link tapped in the installed Pip-Boy open (a) the installed terminal app, (b) a Custom Tab inside the Pip-Boy, or (c) Chrome? Record the device, Android version, Chrome version and the result here.
  - First attempt: the link opened the installed terminal, but it stopped on the last campaign's terminal list instead of playing the terminal. This matches the installed app still running the pre-change cached `main.js` (which ignores `?c` and lands on `lastCampaignId`). Fix: every `src/` module now sits in the versioned shell cache, and Options gained `[ CERCA AGGIORNAMENTI ]` (reachable by touch through the new `[ Opzioni ]` footer button). Re-run the spike after clearing the site data once or using the update button.
- ~~Encoder choice~~ **Resolved:** the Pip-Boy vendors `qrcode-generator` 1.4.4 (MIT, plain JS, ~55 KB unminified, defines a global `qrcode` as a classic script). The app reads its module matrix and draws its own SVG. `jsQR` 1.4.0 (Apache-2.0) is the decoder. The scanner tests generate their fake-camera fixtures at run time as single-frame Y4M files (built with the same encoder) instead of committing an `.mjpeg`.

## ADDED Requirements

### Requirement: Terminal knob opens the TERMINALI popup
The `⌨` knob is currently hidden (per `pipboy-terminal-chrome`); the behaviour below applies whenever the knob is shown, and its code SHALL stay in place. While it is hidden, `INFO › Terminali` is the entry point to the known-terminals panel.

The `⌨` bezel knob (per `pipboy-terminal-chrome`) SHALL be active on every screen that has a current campaign (the dossier and the sheet), and dimmed and inert elsewhere. Activating it SHALL open a popup built from the shared popup vocabulary (`.pb-popup-overlay > .pb-popup` with `.pb-popup-close` `✕`, `.pb-popup-title` `TERMINALI`, `.pb-popup-body`). The knob SHALL be lit while this popup, or any popup opened from it, is open. Android back and `✕` SHALL close only the topmost popup, through the existing back handling.

#### Scenario: Knob opens the popup on the sheet
- **WHEN** the user activates `⌨` on the sheet
- **THEN** a `.pb-popup` titled `TERMINALI` opens and the `⌨` knob is lit

#### Scenario: Knob is inert without a campaign
- **WHEN** the login or campaign-select screen is mounted
- **THEN** the `⌨` knob renders dimmed and activating it opens nothing

#### Scenario: Back closes only the topmost popup
- **GIVEN** the share popup is open on top of the `TERMINALI` popup
- **WHEN** the user presses Android back
- **THEN** the share popup closes and the `TERMINALI` popup remains open

### Requirement: Known-terminals list
The popup body SHALL be the known-terminals panel, the same panel the `INFO › Terminali` subtab renders. From top to bottom it SHALL contain a filter input with placeholder `cerca…`, a dashed `+ AGGIUNGI TERMINALE` button (see `Adding a terminal`), and the list. The panel SHALL NOT itself show the hidden-name input or the scanner.

The list SHALL contain, in order:

1. On the sheet screen only, and only when the viewer is the character's owner or an admin: a `▸ SCHEDA PERSONALE · <NOME>` row for the current character, with no share control.
2. Every terminal returned by `GET /campaigns/<campaignId>/terminals` for the current campaign, labelled `▸ <title>`. Non-public entries carry a `◉` marker.

Each terminal row SHALL carry a `◈` share control unless `shareable === false`, or the terminal is non-public with no `hiddenId`. Tapping a row (outside `◈`) SHALL open the emulator for it (see `Opening the emulator with a login handoff`) without calling `resolve`. A list request failure SHALL show an Italian terminal-voiced error in the panel while keeping `+ AGGIUNGI TERMINALE` available. An empty list SHALL show `NESSUN ARCHIVIO NOTO`.

Typing in the filter SHALL narrow the terminal rows to those whose title contains the text, ignoring case and accents, the same matching as the codex search. Typing SHALL repaint only the rows, so the input keeps focus. The personal row SHALL stay pinned first and SHALL NOT be filtered. When terminals exist but none match, the list SHALL show `NESSUN RISULTATO`. The filter SHALL NOT be focused automatically.

#### Scenario: Filter narrows the list
- **GIVEN** the list holds "Bollettino", "Registro" and "Diário Privato"
- **WHEN** the user types `DIARIO` in the filter
- **THEN** only the "Diário Privato" row remains and the filter keeps focus

#### Scenario: Filter with no match
- **WHEN** the filter text matches no terminal title
- **THEN** no terminal row renders and the list shows `NESSUN RISULTATO`

#### Scenario: Personal row ignores the filter
- **GIVEN** the owner opens the panel on their sheet
- **WHEN** they type `bollettino`
- **THEN** the `SCHEDA PERSONALE` row stays first, followed by "Bollettino" only

#### Scenario: List shows visible terminals with markers
- **GIVEN** the campaign list returns a public terminal "Bollettino" and an unlocked non-public terminal "Registro" with `hiddenId`
- **WHEN** the popup opens
- **THEN** both rows render, only "Registro" carries `◉`, and both carry `◈`

#### Scenario: Personal row is never shareable
- **WHEN** the owner opens the popup on their character's sheet
- **THEN** the first row is `SCHEDA PERSONALE · <NOME>` and it has no `◈`

#### Scenario: Personal row absent on the dossier
- **WHEN** the popup opens from the dossier screen
- **THEN** no `SCHEDA PERSONALE` row is rendered

#### Scenario: Non-shareable terminal hides share
- **WHEN** a listed terminal has `shareable == false`
- **THEN** its row has no `◈`

### Requirement: Adding a terminal
`+ AGGIUNGI TERMINALE` SHALL open an `AGGIUNGI ARCHIVIO` popup in the shared popup shell, stacked over the panel's own popup or screen. It SHALL contain the hidden-name input (see `Hidden archive lookup by name`) and `◎ SCANSIONA QR` (see `QR scanner`). When a lookup from it resolves (`added` or `known`), the add popup SHALL close before the result popup opens, so the result sits over the list. Every other outcome SHALL open the result popup on top of the add popup, which stays open with the typed text so the user can correct it. Android back and `✕` SHALL close only the add popup. When a lookup adds an archive, every mounted known-terminals panel SHALL refresh its list.

#### Scenario: Add button reveals the input and scanner
- **WHEN** the user taps `+ AGGIUNGI TERMINALE`
- **THEN** an `AGGIUNGI ARCHIVIO` popup shows the `NOME ARCHIVIO` input and `◎ SCANSIONA QR`

#### Scenario: A found archive closes the add popup
- **WHEN** a typed name resolves with `status: "added"`
- **THEN** the add popup closes and the result popup opens over the refreshed list

#### Scenario: A miss keeps the add popup
- **WHEN** a typed name resolves with 404 and the user taps `✕ CHIUDI`
- **THEN** the add popup is still open with the typed name

### Requirement: Hidden archive lookup by name
The add popup SHALL contain a text input with placeholder `NOME ARCHIVIO` and a `▸` submit control. Submitting a trimmed non-empty value SHALL call `POST /campaigns/<campaignId>/terminals/resolve { hiddenId }` and open the result popup with the outcome. An empty value SHALL show `ARCHIVIO NON TROVATO` in the result popup without any request.

#### Scenario: Typed name unlocks an archive
- **WHEN** the user submits `vault-101` and resolve returns `status: "added"`
- **THEN** the result popup shows `ARCHIVIO AGGIUNTO` with the terminal title
- **AND** the list behind it is refreshed and contains the new row

#### Scenario: Typed known name still offers opening
- **WHEN** resolve returns `status: "known"` for a typed name
- **THEN** the result popup shows `ARCHIVIO GIÀ NOTO` with `▸ APRI ORA` and `✕ PIÙ TARDI`

### Requirement: QR scanner
The add popup SHALL offer `◎ SCANSIONA QR`, which opens a scanner popup in the same popup shell, showing the rear camera stream (`getUserMedia` with `facingMode: "environment"`) inside the screen frame. Frames SHALL be decoded with the vendored `jsQR` (always shipped, loaded on first use, precached by the service worker), allowing inverted codes. On the first successful decode the scanner SHALL stop every media track, close, and process the text:

- The text SHALL parse as a URL whose origin equals the configured terminal origin and which carries `c` and either `t` or `h`. Otherwise the outcome is `QR NON VALIDO`.
- If `c` differs from the current campaign id, the outcome is `ALTRA CAMPAGNA`.
- Otherwise the app SHALL call `resolve` with `{ hiddenId: h }` when `h` is present, else `{ terminalId: t }`, and open the result popup.

Every media track SHALL also be stopped when the scanner closes for any reason, and when the document becomes hidden or is unloaded. If the camera is denied or unavailable, the scanner body SHALL show `ACCESSO CAMERA NEGATO` and no decode loop SHALL run.

#### Scenario: Scanning a hidden-terminal QR
- **GIVEN** the fake camera shows a QR for `https://<terminal-origin>/?c=<current>&h=vault-101`
- **WHEN** the user opens the scanner
- **THEN** resolve is called with `{ hiddenId: "vault-101" }`, the result popup opens, and the camera stream has no live tracks

#### Scenario: Foreign QR is rejected
- **WHEN** the scanner decodes `https://example.com/whatever`
- **THEN** the result popup shows `QR NON VALIDO` and no resolve request is issued

#### Scenario: QR of another campaign
- **WHEN** the scanner decodes a terminal URL whose `c` is not the current campaign
- **THEN** the result popup shows `ALTRA CAMPAGNA` and no resolve request is issued

#### Scenario: Closing the scanner releases the camera
- **WHEN** the user closes the scanner before any decode
- **THEN** every track of the acquired stream is in the `ended` state

#### Scenario: Camera denied
- **WHEN** `getUserMedia` rejects
- **THEN** the scanner shows `ACCESSO CAMERA NEGATO`

### Requirement: Result popup
Every lookup outcome SHALL be shown in a single result popup in the shared popup shell, styled like the other Pip-Boy popups, with an Italian uppercase status line:

| Outcome | Status line | Actions |
|---|---|---|
| resolve `added` | `◉ ARCHIVIO AGGIUNTO` + title | `▸ APRI ORA`, `✕ PIÙ TARDI` |
| resolve `known` | `ARCHIVIO GIÀ NOTO` + title | `▸ APRI ORA`, `✕ PIÙ TARDI` |
| resolve 404 / 401 / 403 / empty input | `ARCHIVIO NON TROVATO` | `✕ CHIUDI` |
| network failure or 5xx | `COLLEGAMENTO FALLITO` | `✕ CHIUDI` |
| scanned URL for another campaign | `ALTRA CAMPAGNA` | `✕ CHIUDI` |
| scanned text not a terminal URL | `QR NON VALIDO` | `✕ CHIUDI` |

`▸ APRI ORA` SHALL open the emulator for the resolved terminal id. `✕ PIÙ TARDI` and `✕ CHIUDI` SHALL close the result popup, returning to the `TERMINALI` popup. Neither action SHALL use danger styling.

#### Scenario: Not found offers no open action
- **WHEN** resolve returns 404
- **THEN** the result popup shows `ARCHIVIO NON TROVATO` and renders no `▸ APRI ORA`

#### Scenario: Later keeps the new archive listed
- **WHEN** the user taps `✕ PIÙ TARDI` after `ARCHIVIO AGGIUNTO`
- **THEN** the result popup closes and the `TERMINALI` list shows the added terminal

### Requirement: Opening the emulator with a login handoff
Opening a terminal SHALL, inside the tap's user activation, call `POST /auth/handoff { remember }` (where `remember` is `true` exactly when the Pip-Boy token is held in `localStorage`), then navigate a new browsing context (an anchor with `target="_blank"` and `rel="noopener"`) to:

- `<terminalOrigin>/?c=<campaignId>&t=<terminalId>#handoff=<code>` for a terminal;
- `<terminalOrigin>/?c=<campaignId>&personal=<characterId>#handoff=<code>` for the personal row.

If minting fails, the same URL SHALL be opened without the fragment. The terminal origin SHALL come from configuration, defaulting to the current host with its leading `pipboy.` label replaced by `terminal.`. No URL the app displays, encodes in a QR or keeps SHALL contain a token or handoff code.

#### Scenario: Open now mints and opens
- **WHEN** the user taps `▸ APRI ORA` for terminal T in campaign C and handoff returns `{ code: "X" }`
- **THEN** a new context opens at `<terminalOrigin>/?c=C&t=T#handoff=X`

#### Scenario: Mint failure still opens
- **WHEN** `POST /auth/handoff` fails
- **THEN** the URL is opened without a `#handoff` fragment

### Requirement: Sharing a terminal as a QR code
Activating `◈` on a row SHALL open a share popup in the shared popup shell, titled `CONDIVIDI ARCHIVIO`, showing the terminal title and a QR code drawn by the vendored encoder (error correction M, quiet zone of 4 modules) as square SVG modules in the dark screen ink on a panel filled with the active phosphor colour, with no blur or glow over the modules. It SHALL show the caption `INQUADRA CON IL PIP-BOY`. The encoded text SHALL be `<terminalOrigin>/?c=<campaignId>&t=<id>` for a public terminal and `<terminalOrigin>/?c=<campaignId>&h=<hiddenId>` for a non-public one. It SHALL never contain a handoff code.

#### Scenario: Hidden terminal QR carries its hidden id
- **WHEN** the user shares the unlocked non-public terminal with `hiddenId == "vault-101"` in campaign C
- **THEN** the share popup's QR decodes to `<terminalOrigin>/?c=C&h=vault-101`

#### Scenario: Public terminal QR carries its id
- **WHEN** the user shares the public terminal P in campaign C
- **THEN** the QR decodes to `<terminalOrigin>/?c=C&t=P`

### Requirement: INFO › Terminali subtab
The sheet SHALL host the known-terminals panel as the `INFO › Terminali` subtab, the first `INFO` subtab (per `pipboy-sheet-navigation`). It SHALL render the same panel as the `TERMINALI` popup for the sheet's campaign and character, with the same personal-row rule, filter, `+ AGGIUNGI TERMINALE`, row opening and `◈` sharing. The list SHALL be fetched on each render of the subtab. The filter text SHALL survive tab switches for the life of the sheet. The `⌨` knob, when shown, SHALL keep opening the `TERMINALI` popup on the sheet as well; while it is hidden this subtab is the only entry point.

#### Scenario: INFO lands on Terminali
- **WHEN** the owner selects `INFO` for the first time on a sheet
- **THEN** `Terminali` is the active subtab and the panel shows the personal row first, then the campaign's terminals

#### Scenario: Filter survives a tab switch
- **GIVEN** the user typed `regis` in the Terminali filter
- **WHEN** they switch to `STATS` and back to `INFO › Terminali`
- **THEN** the filter still reads `regis` and the list is still narrowed

#### Scenario: Adding from the subtab refreshes it
- **WHEN** a lookup from the subtab's add popup returns `status: "added"` and the user taps `✕ PIÙ TARDI`
- **THEN** the subtab's list shows the added terminal

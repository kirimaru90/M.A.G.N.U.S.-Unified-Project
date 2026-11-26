## MODIFIED Requirements

### Requirement: Options screen

The system SHALL provide a player-facing Options screen, opened with the `o` key or with the `[ Opzioni ]` button in the status footer of the campaign-selection and terminal-selection screens, and closed with `ESC`, rendered in the CRT palette but using modern toggle, slider, and segmented controls. It SHALL expose controls for sound on/off, sound volume, CRT wave on/off, scanlines on/off, phosphor color, reduced-motion respect, and font. Changing any control SHALL update the active configuration and apply it live. The `o` key SHALL be ignored while focus is in an `INPUT`, `SELECT`, `TEXTAREA`, or contenteditable element. When opened from the terminal-selection screen, the Options screen SHALL be scoped to the current campaign (so the admin campaign action is available); when opened from campaign selection it SHALL have no campaign.

#### Scenario: Open and close

- **WHEN** the user presses `o` while not focused in a text field
- **THEN** the Options screen SHALL open
- **WHEN** the user presses `ESC`
- **THEN** the Options screen SHALL close

#### Scenario: Open from the footer button

- **WHEN** the user activates `[ Opzioni ]` in the status footer of either selection screen
- **THEN** the Options screen SHALL open

#### Scenario: Live changes

- **WHEN** the user toggles or adjusts any Options control
- **THEN** the active configuration SHALL update and `applyConfig` SHALL run so the change is visible immediately

#### Scenario: o ignored in text fields

- **WHEN** focus is in an `INPUT`, `SELECT`, `TEXTAREA`, or contenteditable element and `o` is pressed
- **THEN** the Options screen SHALL NOT open and the character SHALL be entered normally

## ADDED Requirements

### Requirement: Manual update check in Options

The Options screen SHALL include a `SOFTWARE` row with a `[ CERCA AGGIORNAMENTI ]` button, mirroring the Pip-Boy settings update check. Activating it SHALL disable the button, show `[ RICERCA… ]`, and call `update()` on the service-worker registration:

- with no service-worker support, the button SHALL show `[ NON DISPONIBILE ]`;
- with no registration, the page SHALL reload;
- when no new worker is installing or waiting after `update()`, the button SHALL show `[ GIÀ AGGIORNATO ]` and restore its label after about 2.5 seconds;
- when a new worker is installing or waiting, the button SHALL show `[ AGGIORNAMENTO… ]`, post `{ type: "SKIP_WAITING" }` to a waiting worker, and reload the page once on `controllerchange`; if no `controllerchange` arrives within 15 seconds, the button SHALL be restored;
- on an error, the button SHALL show `[ ERRORE ]` and restore its label after about 2.5 seconds.

The emulator SHALL NOT reload automatically on `controllerchange` outside this button: boot strips the deep-link query and the single-use `#handoff` fragment, so an unprompted reload would lose them.

#### Scenario: Already up to date

- **WHEN** the user activates `[ CERCA AGGIORNAMENTI ]` and `update()` installs no new worker
- **THEN** the button SHALL show `[ GIÀ AGGIORNATO ]`, then return to `[ CERCA AGGIORNAMENTI ]`

#### Scenario: No registration reloads

- **WHEN** the user activates `[ CERCA AGGIORNAMENTI ]` and no service worker is registered
- **THEN** the page SHALL reload

#### Scenario: New version reloads onto it

- **WHEN** the user activates `[ CERCA AGGIORNAMENTI ]` and a new worker installs and takes control
- **THEN** the page SHALL reload once, served by the new worker

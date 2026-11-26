## ADDED Requirements

### Requirement: QR action on terminals list and detail
The terminals list SHALL offer a **QR** row action and the terminal detail page SHALL offer a **QR** header action. For a public terminal, or a non-public terminal with a `hiddenId`, the action SHALL open a QR dialog. For a non-public terminal without a `hiddenId`, the action SHALL be disabled, with the tooltip `Imposta un ID nascosto per generare il QR`. The action SHALL be available regardless of `meta.shareable`.

#### Scenario: Disabled for private terminal without hidden id
- **WHEN** the list renders a terminal with `isPublic == false` and no `hiddenId`
- **THEN** its QR action is disabled and exposes the tooltip text

#### Scenario: Non-shareable terminal still gets a QR in the CMS
- **WHEN** the admin opens the QR action of a terminal with `meta.shareable == false` and a `hiddenId`
- **THEN** the QR dialog opens

### Requirement: QR dialog content and exports
The dialog SHALL render, with the npm `qrcode` package (black modules on white, error correction M, quiet zone of 4 modules), a QR encoding `<terminalOrigin>/?c=<campaignId>&t=<terminalId>` for a public terminal, or `<terminalOrigin>/?c=<campaignId>&h=<hiddenId>` for a non-public one. It SHALL show the terminal title and the encoded URL as text. It SHALL offer **Scarica SVG** (downloads `<slug-of-title>.svg`), **Scarica PNG** (downloads `<slug-of-title>.png` at least 1024 px wide) and **Stampa** (prints only the QR, title and URL). The terminal origin SHALL come from configuration, defaulting to the CMS host with its leading `cms.` label replaced by `terminal.`.

#### Scenario: Hidden terminal QR text
- **WHEN** the dialog opens for a non-public terminal with `hiddenId == "vault-101"` in campaign C
- **THEN** the displayed URL is `<terminalOrigin>/?c=C&h=vault-101` and the rendered SVG encodes that text

#### Scenario: Public terminal QR text
- **WHEN** the dialog opens for public terminal P in campaign C
- **THEN** the displayed URL is `<terminalOrigin>/?c=C&t=P`

#### Scenario: SVG download
- **WHEN** the admin clicks **Scarica SVG** for the terminal titled "Registro del Sovrintendente"
- **THEN** a file named `registro-del-sovrintendente.svg` containing the QR SVG is downloaded

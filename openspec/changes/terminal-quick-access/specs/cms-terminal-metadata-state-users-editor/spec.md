## MODIFIED Requirements

### Requirement: Metadata editor
The editor SHALL provide a metadata section with a **Titolo** text input (required, min length 1) bound to `meta.title`, a **Pubblico** checkbox bound to `meta.public`, an editable **ID nascosto** text input bound to `meta.hiddenId` (optional), and a **Condivisibile** checkbox bound to `meta.shareable` (checked when the loaded value is `true` or absent), with the hint `Se disattivato, i giocatori non possono condividerlo via QR dal Pip-Boy`. The server-owned `meta.id` SHALL NOT be displayed in the metadata section and SHALL NOT be serialized back on save.

#### Scenario: Title edit persists
- **WHEN** the admin changes the title and saves
- **THEN** the serialized `meta.title` reflects the new value

#### Scenario: Empty title blocked
- **WHEN** the admin clears the title and attempts to save
- **THEN** an inline required error appears on the title field and no `PUT` is issued

#### Scenario: API id is never shown
- **WHEN** the metadata section renders for a loaded terminal
- **THEN** the server-owned `meta.id` is not displayed anywhere in the section

#### Scenario: hiddenId is editable and round-trips
- **WHEN** the admin sets the **ID nascosto** field to `super-duper-admin` and saves
- **THEN** the serialized content includes `meta.hiddenId: 'super-duper-admin'` and no `meta.id`

#### Scenario: Empty hiddenId is omitted
- **WHEN** the **ID nascosto** field is left blank and the admin saves
- **THEN** the serialized content has no `meta.hiddenId` key

#### Scenario: Shareable defaults to checked
- **WHEN** a terminal whose `meta` has no `shareable` key is loaded
- **THEN** the **Condivisibile** checkbox is checked

#### Scenario: Unchecking shareable round-trips
- **WHEN** the admin unchecks **Condivisibile** and saves
- **THEN** the serialized content includes `meta.shareable: false`

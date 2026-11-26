## MODIFIED Requirements

### Requirement: Meta block covers id, title, and public flag
`TerminalContentSchema` SHALL include a `meta` block whose only required field is `title` (string, min length 1). `id` (string) SHALL be **optional and server-owned**: the API injects it on read and the CMS strips it before any write (see `cms-terminals-import-export`), so the schema SHALL accept content with or without `meta.id` and SHALL NOT require it. `public` (boolean) SHALL be **optional** and SHALL default to `false` when omitted, matching the API, which treats an absent `public` as a hidden terminal. `shareable` (boolean) SHALL be **optional** and SHALL default to `true` when omitted, matching the API, which treats an absent `shareable` as shareable. No other fields SHALL be required in `meta`.

#### Scenario: Valid meta passes
- **WHEN** parsing `{ meta: { id: "demo-1", title: "Demo", public: true }, state: { local: {}, global: {} }, login: { users: [] }, nodes: { start: { text: "x", choices: [] } } }`
- **THEN** the parse succeeds

#### Scenario: Empty title is rejected
- **WHEN** parsing the same content but with `meta.title` set to an empty string
- **THEN** the parse fails with an issue at path `meta.title`

#### Scenario: Omitted id validates
- **WHEN** parsing content whose `meta` omits the `id` key (e.g. `meta: { title: "Demo" }`)
- **THEN** the parse succeeds and `meta.id` is absent (undefined)

#### Scenario: Omitted public defaults to false
- **WHEN** parsing content whose `meta` omits the `public` key
- **THEN** the parse succeeds and the parsed `meta.public` is `false`

#### Scenario: Omitted shareable defaults to true
- **WHEN** parsing content whose `meta` omits the `shareable` key
- **THEN** the parse succeeds and the parsed `meta.shareable` is `true`

#### Scenario: Non-boolean shareable is rejected
- **WHEN** parsing content with `meta.shareable` set to `"no"`
- **THEN** the parse fails with an issue at path `meta.shareable`

## ADDED Requirements

### Requirement: Admin-only IA page

The route `/ai` SHALL render the IA page, guarded by `adminGuard`. The sidebar SHALL show an `IA` entry only to admins. The page SHALL hold its sections on one route: **Consumo**, **Profili**, **Campagna** (links and assignments), and **Limiti**. **Profili** SHALL work with no campaign selected. The other sections SHALL use `CurrentCampaignService.currentCampaign()` and show a select-a-campaign empty state when none is selected. All UI text SHALL be in Italian.

#### Scenario: Player has no access

- **WHEN** a logged-in player navigates to `/ai`
- **THEN** the page does not load and the sidebar has no `IA` entry

#### Scenario: No campaign selected

- **GIVEN** an admin with no campaign selected
- **WHEN** the page opens
- **THEN** **Profili** is usable, and the other sections show the select-a-campaign empty state

### Requirement: Profile management

**Profili** SHALL list profiles with name, type, model, enabled status, and whether a key is set, following `cms-backoffice-table-conventions`. A dialog SHALL create and edit every authored field of `api-ai-profiles`, with `baseUrl` required for `openai-compat`.

Each row SHALL offer `Prova connessione`, showing the returned state in Italian, the latency, and a warning when the model is not listed. A failed deletion with HTTP 409 SHALL show the campaigns that use the profile.

#### Scenario: Create a profile

- **WHEN** an admin fills the dialog and saves
- **THEN** the API receives a POST with the entered fields and the list shows the new profile

#### Scenario: Connection test reports a machine switched off

- **GIVEN** a profile whose test returns `state: "unreachable"`
- **WHEN** an admin clicks `Prova connessione`
- **THEN** the row shows `Non raggiungibile`

#### Scenario: Deleting a linked profile

- **GIVEN** a delete that returns HTTP 409 naming campaign C
- **WHEN** the admin confirms the deletion
- **THEN** the page shows that C uses the profile and the row stays

### Requirement: The API key field is write-only

The dialog SHALL never show a stored key. With a key set, it SHALL show `Configurata` and the last four characters when available, with the actions `Sostituisci` and `Rimuovi`. A save SHALL omit `apiKey` when the key was not touched, send the new string when replaced, and send `null` when removed.

#### Scenario: Untouched key

- **GIVEN** a profile with a key
- **WHEN** an admin changes only the name and saves
- **THEN** the PATCH body has no `apiKey`

#### Scenario: Replaced key

- **WHEN** an admin clicks `Sostituisci`, types a key, and saves
- **THEN** the PATCH body carries the new key

#### Scenario: Removed key

- **WHEN** an admin clicks `Rimuovi` and saves
- **THEN** the PATCH body has `apiKey: null`

### Requirement: Campaign links and assignments

**Campagna** SHALL list every profile with a control to link or unlink it for the current campaign, and every task with a select limited to linked profiles and `Nessuno`, saving each change at once. Beside each task it SHALL show its availability state in Italian, refreshed on opening, every 30 seconds while the page is visible, and on demand. Unlinking a profile that has assignments SHALL ask for confirmation, naming the tasks affected.

The section SHALL include a trial panel with a task select and a prompt. It SHALL show the text, profile, model, tokens, estimated cost, and latency on success, and a message in Italian for each refusal code on failure.

#### Scenario: Switching source on the fly

- **WHEN** an admin selects another linked profile for `assistant`
- **THEN** the API receives the assignment PATCH with no other action, and the state beside the task is refreshed

#### Scenario: Select offers only linked profiles

- **GIVEN** profile A linked to the campaign and profile B not linked
- **WHEN** an admin opens a task's select
- **THEN** A is offered and B is not

#### Scenario: Unlink with assignments asks first

- **GIVEN** a profile assigned to `assistant`
- **WHEN** an admin unlinks it
- **THEN** a confirmation names `assistant`, and no request is sent until it is confirmed

#### Scenario: Trial shows a refusal

- **GIVEN** a trial answered with `state: "budget_exhausted"`
- **WHEN** an admin runs the trial
- **THEN** the panel shows that the budget has run out

### Requirement: Limits and budget form

**Limiti** SHALL edit the fields of the campaign's limit configuration, validate them before sending, and show the current month's spend beside the budget. When the budget is 0 and a paid profile is linked, it SHALL warn that the paid profile cannot be used until a budget is set.

#### Scenario: Invalid value is not sent

- **WHEN** an admin enters `0` requests per minute
- **THEN** the form shows an error and sends no request

#### Scenario: Warning on zero budget

- **GIVEN** a campaign with `monthlyBudgetUsd: 0` and a linked profile with non-zero prices
- **WHEN** the section opens
- **THEN** the warning is shown

### Requirement: Usage monitoring

**Consumo** SHALL show, for a selectable period defaulting to the current month, totals for requests, tokens, estimated cost, and failed or refused attempts; the spend against the budget; a per-day chart; and a table switchable between profile, task, and user. It SHALL also show each profile's month spend against its cap, when one is set. Costs SHALL be labelled as estimates. The empty state SHALL read `Nessun consumo nel periodo`.

#### Scenario: Grouping switch

- **WHEN** an admin switches the table from task to user
- **THEN** the page requests the usage with `groupBy=user` and shows usernames

#### Scenario: Empty period

- **GIVEN** a period with no events
- **WHEN** the section loads
- **THEN** it shows `Nessun consumo nel periodo`

#### Scenario: Budget progress

- **GIVEN** 4 USD spent of a 10 USD budget
- **WHEN** the section loads
- **THEN** it shows the spend and the budget as an estimate

### Requirement: AI API service

The CMS SHALL expose `AiApiService` in `core/ai`, with one method per endpoint of `api-ai-profiles`, `api-ai-gateway`, and `api-ai-usage` used by the page, using the types generated from the OpenAPI spec.

#### Scenario: Assignment call

- **WHEN** the service saves an assignment of `assistant` to profile P in campaign C
- **THEN** it sends `PATCH /campaigns/C/ai/config/assignments` with `{ assistant: P }`

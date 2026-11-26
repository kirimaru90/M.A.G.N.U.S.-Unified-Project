## MODIFIED Requirements

### Requirement: Session status footer
The campaign-selection and terminal-selection screens SHALL render a status footer at the bottom of the CRT block that groups the current-user identity with an action row, visually separated from the content above by a divider. The action row SHALL contain, in order, an `[ Opzioni ]` button that opens the Options screen and the `[ Accedi ]` / `[ Esci ]` auth action, side by side and wrapping onto separate lines on narrow screens. `[ Opzioni ]` SHALL use the ordinary green button styling, play the hover selection sound, and participate in keyboard navigation before the auth action, so the auth action stays the last focusable element. The footer SHALL be rendered in both auth states. When authenticated, the auth action SHALL be the destructive logout — visually distinct from the green navigation actions (a color-coded "is-logout" treatment) and labelled as a logout (e.g. `[ Esci — disconnetti utente ]`) — and SHALL expose an accessible label naming the user being disconnected. When anonymous, the auth action SHALL be `[ Accedi ]` in the ordinary (non-destructive) button styling. Navigation actions (such as `[ Indietro ]`) SHALL remain above the footer, not inside it.

#### Scenario: Footer present in both auth states
- **WHEN** either selection screen renders, whether anonymous or authenticated
- **THEN** a status footer SHALL be present at the bottom of the screen containing the current-user identity, the `[ Opzioni ]` button and the auth action

#### Scenario: Opzioni sits beside the auth action
- **WHEN** the campaign-selection screen renders anonymously
- **THEN** the footer action row SHALL contain exactly `[ Opzioni ]` followed by `[ Accedi ]`
- **WHEN** the user activates `[ Opzioni ]`
- **THEN** the Options screen SHALL open

#### Scenario: Authenticated logout is destructive and distinct
- **WHEN** a selection screen renders with an active session
- **THEN** the footer auth action SHALL be a logout labelled as such (e.g. `[ Esci — disconnetti utente ]`)
- **THEN** it SHALL be styled distinctly from the green navigation actions and SHALL expose an accessible label naming the user

#### Scenario: Navigation stays out of the footer
- **WHEN** the terminal-selection screen renders
- **THEN** the `[ Indietro ]` navigation action SHALL appear above the footer, and the footer SHALL contain only the identity line, the `[ Opzioni ]` button and the auth action

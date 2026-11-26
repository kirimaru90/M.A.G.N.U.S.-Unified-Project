## MODIFIED Requirements

### Requirement: Landing fires on both boot rehydrate and interactive login from campaign select
The landing redirect SHALL be attempted at two entry points: (1) boot-time session `rehydrate()`, after any user-config load; and (2) successful interactive login when the user logged in from the campaign-selection screen. When the user logs in while already inside a terminal list (already within a campaign), the client SHALL NOT jump to a different campaign; it SHALL preserve the in-place re-render behavior.

When the boot URL carries a deep-link campaign parameter (`c`, per `emulator-deep-link-boot`), the boot-time landing SHALL NOT be attempted: the deep link SHALL take precedence over `lastCampaignId`, even when the deep link cannot be resolved (in which case the deep-link fallback applies).

#### Scenario: Landing on boot rehydrate
- **WHEN** the app boots without deep-link parameters, `rehydrate()` returns an authenticated user, and that user has a resolvable `lastCampaignId`
- **THEN** the client SHALL land on that campaign's terminal list instead of calling `showCampaignSelect()`

#### Scenario: Deep link overrides last-campaign landing
- **WHEN** the app boots with `?c=<campaignB>` and the authenticated user's `lastCampaignId` is a different, resolvable campaign A
- **THEN** the client SHALL route to campaign B per `emulator-deep-link-boot` and SHALL NOT mount campaign A's terminal list

#### Scenario: Landing after interactive login from campaign select
- **WHEN** an anonymous user on the campaign-selection screen logs in and the now-authenticated user has a resolvable `lastCampaignId`
- **THEN** the client SHALL land on that campaign's terminal list instead of re-rendering the campaign-selection chooser

#### Scenario: Login from inside a terminal list does not jump
- **WHEN** a user logs in from within a terminal-list screen (already inside a campaign)
- **THEN** the client SHALL NOT redirect to a different campaign
- **THEN** the terminal list SHALL re-render in place in the now-authenticated mode

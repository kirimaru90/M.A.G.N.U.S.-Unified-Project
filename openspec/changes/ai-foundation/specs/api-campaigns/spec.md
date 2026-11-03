## ADDED Requirements

### Requirement: Campaign deletion and AI data

Deleting a campaign SHALL also delete its `ai_campaign_configs` document. It SHALL NOT delete its `ai_usage_events`, because they still count towards the month's spend on a profile's cap. It SHALL NOT delete or change any profile in `ai_profiles`.

#### Scenario: Config is removed and events are kept

- **GIVEN** a campaign with an AI config and usage events
- **WHEN** an admin deletes the campaign
- **THEN** the config is gone, the events remain, and the linked profiles still exist

#### Scenario: Deleted campaign no longer blocks a profile

- **GIVEN** a profile linked only to a campaign that has been deleted
- **WHEN** an admin deletes the profile
- **THEN** the response is HTTP 204

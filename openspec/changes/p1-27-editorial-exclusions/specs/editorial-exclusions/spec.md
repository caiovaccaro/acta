## ADDED Requirements

### Requirement: Editorial exclusions
The worker SHALL suppress crime, sports, accidents and previous rejection matches from automatic proposals and weekly moderation while retaining stored records for optional admin inspection.

#### Scenario: Filter discovery inputs and proposals
- **GIVEN** excluded headlines and an unrelated policy story
- **WHEN** discovery runs
- **THEN** only eligible evidence reaches the model and excluded proposals are dropped.

#### Scenario: Respect previous rejections
- **GIVEN** a rejected topic and a renamed pending match
- **WHEN** preparing the moderation queue
- **THEN** the match is hidden without changing the stored decision.

#### Scenario: Omit excluded topics from mail
- **GIVEN** existing pending crime, sports and accident topics
- **WHEN** the weekly digest is generated
- **THEN** excluded names and IDs are absent and eligible topics still progress after approval.

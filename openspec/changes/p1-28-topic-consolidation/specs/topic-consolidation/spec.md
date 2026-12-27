## ADDED Requirements

### Requirement: Consolidate topic evidence
The worker SHALL reuse eligible existing themes, group equivalent evidence and reserve moderation for supported recurring proposals.

#### Scenario: Validate catalog matches
- **GIVEN** a catalog and event-specific proposals
- **WHEN** the model routes them
- **THEN** equivalent assignments share one known topic and retain their evidence.

#### Scenario: Normalize incoming URLs
- **GIVEN** repeated URLs and excluded sections
- **WHEN** preparing fresh crawls
- **THEN** tracking variants count once and excluded sections are skipped.

#### Scenario: Route before moderation
- **GIVEN** an existing theme and a recurring new subject
- **WHEN** the weekly cycle runs
- **THEN** the existing theme receives evidence and only the new subject needs moderation.

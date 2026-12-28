## ADDED Requirements

### Requirement: Editorial approval before classification

The weekly worker SHALL require human activation of newly validated drafts and produce evidence-backed verdict content after approval.

#### Scenario: Validated draft
- **GIVEN** an approved topic with a new question draft
- **WHEN** automated validation passes
- **THEN** the draft stays inactive and awaits editorial review

#### Scenario: Approval after the feed quiets
- **GIVEN** an inactive validated draft with retained articles
- **WHEN** the editor activates the question
- **THEN** the worker can classify retained evidence and calculate a verdict without new feed articles

#### Scenario: Results notification
- **GIVEN** an approved batch and a saved verdict
- **WHEN** generated content is saved and the public verdict is verified
- **THEN** the worker sends one consolidated results email

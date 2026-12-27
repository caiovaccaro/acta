## ADDED Requirements

### Requirement: Weekly moderation digest
The worker SHALL send one moderation digest per UTC week and preserve pending topics for explicit human review.

#### Scenario: Weekly boundary
- **GIVEN** a digest on Sunday UTC
- **WHEN** Monday begins
- **THEN** the next completed slice uses a new weekly key

#### Scenario: Lost provider response
- **GIVEN** a provider timeout after acceptance
- **WHEN** two workers retry after the claim expires
- **THEN** they reuse the saved payload and key and record one accepted message

### Requirement: Verified results after moderation
The worker SHALL use retained evidence for approved topics and withhold consolidated results until every approved topic has a validated question, linked stance and publicly visible verdict.

#### Scenario: Empty feeds after approval
- **GIVEN** new RSS articles, a duplicate Tavily URL and three discovered topics
- **WHEN** the owner approves one, rejects another and leaves one pending and subsequent feeds are empty
- **THEN** only the approved topic progresses through question discovery, validation, classification and verdict storage
- **AND** one results email follows public verification with no repeated classification on replay

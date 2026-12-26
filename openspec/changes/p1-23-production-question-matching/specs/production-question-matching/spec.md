# Spec Delta

## Purpose

Score newly stored production articles against a bounded set of matching
questions, including partial term overlap.

## ADDED Requirements

### Requirement: Production classification accepts partial question overlap

The system SHALL classify production articles against matching questions
using a threshold that can accept partial term overlap, and SHALL cap the
questions classified per article.

#### Scenario: Unit — partial overlap threshold and cap

- **GIVEN** the production classification adapter
- **WHEN** it selects questions for a stored article
- **THEN** it uses a matcher threshold that can accept partial term overlap and caps questions per article

### Requirement: Partial overlap stores a stance

The system SHALL store a stance when a fixture article partially overlaps
an active question.

#### Scenario: Integration — partial overlap stores a stance

- **GIVEN** a stored fixture article and an active question with partial term overlap
- **WHEN** production classification runs
- **THEN** a stance is stored

### Requirement: Watched production slice scores a new article

The system SHALL store at least one stance on a small watched production
slice after this fix.

#### Scenario: E2E — watched production classification

- **GIVEN** the production workflow after this fix
- **WHEN** a small watched slice runs
- **THEN** at least one new article is stored and at least one stance is recorded

# Spec Delta

## Purpose

Classify production articles with a currently available OpenAI model and
surface missing-model or recoverable pipeline failures to the workflow.

## ADDED Requirements

### Requirement: Classification uses a live default OpenAI model

The system SHALL use a currently available OpenAI model for production
classification when no model override is set.

#### Scenario: Unit — live default model

- **GIVEN** no `OPENAI_MODEL` override
- **WHEN** classification configuration is created
- **THEN** the model is a currently available default rather than `gpt-4-turbo-preview`

### Requirement: Missing OpenAI models fail clearly

The system SHALL map an OpenAI 404 model error to a non-retryable
missing-model failure.

#### Scenario: Unit — 404 model error mapping

- **GIVEN** an OpenAI 404 model error
- **WHEN** the provider maps the failure
- **THEN** the error names the missing model and is not retryable as an unknown provider error

### Requirement: Recoverable pipeline failures fail the workflow

The system SHALL return a non-zero exit code when a pipeline run ends
`failed_recoverable`.

#### Scenario: Unit — recoverable failure exit code

- **GIVEN** a pipeline run that ends `failed_recoverable`
- **WHEN** the slice result is returned
- **THEN** the process exit code is non-zero

### Requirement: Production adapter uses the live default model

The system SHALL build the production classification provider with the
live default model when no override is set.

#### Scenario: Integration — production adapter live default

- **GIVEN** the production classification adapter and no model override
- **WHEN** it builds the language-model provider
- **THEN** it uses the live default model

### Requirement: Watched production slice stores a stance

The system SHALL store at least one stance on a small watched production
slice after this fix.

#### Scenario: E2E — watched production classification

- **GIVEN** the production workflow after this fix
- **WHEN** a small watched slice runs
- **THEN** at least one stance is recorded

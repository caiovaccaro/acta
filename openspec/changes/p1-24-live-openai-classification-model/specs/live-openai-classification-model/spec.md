# Spec Delta

## Purpose

Classify production articles with a currently available OpenAI model and
surface missing-model or recoverable pipeline failures to the workflow.

## ADDED Requirements

### Requirement: Classification uses a live default OpenAI model

The system SHALL use a currently available OpenAI model for production
classification when no model override is set, SHALL map OpenAI 404 model
errors to a non-retryable missing-model failure, and SHALL return a
non-zero exit code when a pipeline run ends `failed_recoverable`.

#### Scenario: Unit — live default model and recoverable failure

- **GIVEN** no `OPENAI_MODEL` override and a recoverable classification failure
- **WHEN** classification configuration is created and the slice result is returned
- **THEN** the model is a currently available default rather than `gpt-4-turbo-preview` and the process exit code is non-zero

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

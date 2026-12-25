# Spec Delta

## Purpose

Keep the production workflow able to validate configuration and run a slice
when the job environment is production.

## ADDED Requirements

### Requirement: Production install keeps validation tools available

The system SHALL install locked development tools in the production workflow
while the job environment remains production.

#### Scenario: Unit — workflow install contract

- **GIVEN** the production workflow YAML
- **WHEN** policy validation runs
- **THEN** the install step includes development tools while `NODE_ENV` remains production

### Requirement: Production validation can start after a production install

The system SHALL make configuration validation executable after a production
install.

#### Scenario: Integration — production validation tools

- **GIVEN** a production-like environment with `NODE_ENV=production`
- **WHEN** the documented install and validation commands run
- **THEN** `tsx` is available and production configuration validation can execute

### Requirement: Manual dispatch is not blocked by a missing validation binary

The system SHALL let a manual production dispatch pass configuration
validation when secrets are present.

#### Scenario: E2E — dispatch reaches configuration validation

- **GIVEN** the production workflow on `main` after this fix
- **WHEN** a manual dispatch starts
- **THEN** configuration validation is no longer blocked by a missing `tsx` binary

# Spec Delta

## Purpose

Keep production extraction storing fetchable articles when the oldest
pending crawl URLs cannot be fetched, and retire crawl requests that
exhausted retries.

## ADDED Requirements

### Requirement: Exhausted crawl requests leave the allocation pool

The system SHALL exclude pending crawl requests that already exhausted
retries from production extraction allocation.

#### Scenario: Unit — exhausted retries are not allocated

- **GIVEN** pending crawl requests
- **WHEN** the production catalog is loaded
- **THEN** requests that already exhausted retries are excluded

### Requirement: Extraction continues past unfetchable claimed pages

The system SHALL keep claiming eligible pages until it stores the article
cap or no eligible pending work remains.

#### Scenario: Integration — fetchable pages still store

- **GIVEN** a fixture queue whose oldest pages cannot be fetched and whose later pages can
- **WHEN** a production slice extracts a small cap
- **THEN** the slice stores articles from the fetchable pages and exhausted requests are not left pending

### Requirement: Watched production slice stores a new article

The system SHALL store at least one new article on a small watched
production slice after this fix.

#### Scenario: E2E — watched production extraction

- **GIVEN** the production workflow after this fix
- **WHEN** a small watched slice runs
- **THEN** at least one new article is stored and unfinished claims are not left `in_progress`

# Spec Delta

## Purpose

Make a production slice extract and analyze articles from the current RSS
and Tavily fetch instead of the historical crawl queue.

## ADDED Requirements

### Requirement: Production extraction uses the current fetch

The system SHALL extract pending crawl requests that belong to the
current RSS and Tavily fetch, and SHALL leave older pending crawl
requests unused.

#### Scenario: Unit — current fetch crawl IDs

- **GIVEN** the production extraction adapter
- **WHEN** it selects pending crawl requests
- **THEN** it keeps only crawl requests recorded for the current RSS and Tavily fetch

### Requirement: Historical queue stays unused

The system SHALL store articles from the current feed and SHALL leave a
historical pending crawl request pending.

#### Scenario: Integration — historical queue is not claimed

- **GIVEN** a historical pending crawl request and a current fixture feed
- **WHEN** a production slice extracts a small cap
- **THEN** current feed articles are stored and the historical request stays pending

### Requirement: Watched production slice stores a newly fetched article

The system SHALL store at least one article from the current fetch on a
small watched production slice after this fix.

#### Scenario: E2E — watched production fresh extraction

- **GIVEN** the production workflow after this fix
- **WHEN** a small watched slice runs
- **THEN** at least one newly fetched article is stored and unfinished claims are not left `in_progress`

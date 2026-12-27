# Spec Delta

## Purpose

Make a production slice extract and analyze articles from the current RSS
and Tavily fetch instead of the historical crawl queue.

## ADDED Requirements

### Requirement: Production extraction uses the current fetch

RSS and Tavily SHALL pass only newly inserted request IDs to extraction.
Topic matching and stance classification SHALL require this run's extraction
claim and an extraction time at or after the run start (or creation time if
the start is absent). A pass with blocking findings SHALL fail the review
and report redacted findings in the GitHub job summary.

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

# Spec Delta

## Purpose

Keep Cheerio article extraction running after RSS refresh in the same
pipeline process.

## ADDED Requirements

### Requirement: Pipeline crawlers use isolated request queues

The system SHALL open a fresh request queue for each pipeline RSS crawl
and for claimed-article extraction so earlier RSS requests cannot exhaust
the article crawler limit.

#### Scenario: Unit — isolated crawler queues

- **GIVEN** the pipeline crawl helpers
- **WHEN** RSS and article crawlers are created
- **THEN** article extraction is not capped by the earlier RSS request count

### Requirement: Fixture extraction still stores articles after RSS refresh

The system SHALL store extracted articles after a fixture RSS refresh.

#### Scenario: Integration — fixture extraction after RSS

- **GIVEN** a fixture outlet with RSS items
- **WHEN** a production slice refreshes feeds and extracts a small cap
- **THEN** claimed pages become stored articles

### Requirement: Watched production slice stores a new article

The system SHALL store at least one new article on a small watched
production slice after this fix.

#### Scenario: E2E — watched production extraction

- **GIVEN** the production workflow after this fix
- **WHEN** a small watched slice runs
- **THEN** at least one new article is stored and unfinished claims are not left `in_progress`

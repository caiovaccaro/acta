# Spec Delta

## Purpose

Make the production pipeline slice refresh feeds, store extracted articles,
and update analysis for already approved topics.

## ADDED Requirements

### Requirement: Production CLI performs real crawl and analysis work

The system SHALL resolve production slice adapters that refresh RSS feeds,
extract claimed article pages with Cheerio, match approved topics, classify
selected articles, and recalculate affected verdicts.

#### Scenario: Unit — production adapters and honest receipts

- **GIVEN** the production slice CLI
- **WHEN** adapters are resolved
- **THEN** RSS refresh, extraction, topic matching, classification, and verdict stages perform real work and receipts count extracted articles separately from claimed crawls

### Requirement: Bounded production extraction stores articles

The system SHALL turn claimed crawl requests into stored articles or terminal
crawl failures, and SHALL NOT leave unfinished claims `in_progress`.

#### Scenario: Integration — fixture feed extraction

- **GIVEN** a local RSS feed and article pages plus pending crawl requests
- **WHEN** one production slice runs with a small cap
- **THEN** new crawl requests are stored, claimed pages become articles, and unfinished claims do not stay `in_progress`

### Requirement: A bounded slice updates approved-topic analysis without publishing pending topics

The system SHALL store a stance and recalculate the matching verdict for a
fixture article on an approved topic, while pending topics stay pending and
existing approved content remains readable.

#### Scenario: E2E — fixture slice updates analysis

- **GIVEN** fixture feeds, articles, an approved topic, and a fake classifier
- **WHEN** a bounded production slice completes
- **THEN** a new article is stored, a stance is recorded, the matching verdict is recalculated, pending topics stay pending, and existing approved content remains readable

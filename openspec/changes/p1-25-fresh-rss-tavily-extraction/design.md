# Design

## Context

See `proposal.md`. After CAI-267, a watched slice created 3 crawl
requests from the current RSS refresh and left them pending. Extraction
claimed 4 crawl requests created the previous day. Topic matching then
processed 0 of the newly stored articles.

## Goals / Non-Goals

**Goals:**
- Extract pages discovered by the current RSS and Tavily fetch.
- Match and classify articles stored in the current run.
- Leave older pending crawl requests unused.

**Non-Goals:**
- Changing public routes or enabling the schedule.
- Draining the historical crawl queue.

## Decisions

### 1. Current RSS crawl IDs

RSS refresh records every feed URL seen in the current pass, including
URLs that were already pending. Extraction loads only those pending crawl
IDs.

### 2. Current Tavily crawl IDs

After Tavily priority matching, unmatched signal URLs from known outlet
domains become pending crawl requests for the current run.

### 3. Current-run analysis

Topic matching and stance classification select articles whose
`extractedAt` is at or after the current run start.

## Control flow

```
refresh RSS and record current crawl IDs
queue current Tavily URLs from known outlets
extract only current crawl IDs
match topics on articles extracted in this run
classify those articles
```

## Trust boundaries

The helpers still fetch public pages and write Acta crawl/article rows.

## Failure modes

If the current fetch yields no pending pages, extraction stores 0
articles and leaves the historical queue unused. Existing published
content stays in place.

## Rollback

Revert the current-fetch filters and Tavily enqueue step.

## Test Mapping

- **Unit:** production extraction filters to current crawl IDs and
  current-run articles.
- **Integration:** a historical pending URL stays pending while current
  feed articles are stored.
- **E2E:** watched production slice stores at least one newly fetched
  article.

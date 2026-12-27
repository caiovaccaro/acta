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

### 1. Insert only new crawl requests

Each production RSS refresh collects links in its own asynchronous context.
Tavily contributes unmatched signals from this run for known outlets.
Both paths normalize and deduplicate HTTP(S) URLs and skip known articles.
The database skips duplicate inserts and returns only IDs created by this
batch. Seeing an existing URL again cannot reset or claim its request.
Standalone crawls retain their retry behavior.

### 2. Scope analysis to extraction claims and time

Topic matching and stance classification require both a crawl request ID
claimed by this run's extraction stage and an extraction timestamp at or
after the run start. Use the run creation time if the start is absent.
Missing claims or a missing cutoff yield no candidates.

### 3. Keep contradictory reviews blocking

The reviewer must return an empty findings list on success. A passing
verdict with structured blocking findings fails the check. The GitHub job
summary records the redacted title, evidence and required fix as indented
JSON. The error log omits the raw provider response.

## Control flow

```
refresh RSS and record current crawl IDs
queue current Tavily URLs from known outlets
extract only current crawl IDs
match topics on articles meeting both claim and time conditions
classify those articles
```

## Trust boundaries

The helpers still fetch public pages and write Acta crawl/article rows.

## Failure modes

If the current fetch inserts no new requests, extraction stores 0
articles and leaves the historical queue unused. Existing published
content stays in place.

## Rollback

Revert the freshness and review changes together. Keep the schedule disabled.

## Test Mapping

| Given | When | Then |
| --- | --- | --- |
| RSS links and unmatched Tavily URLs from known outlets | The batch includes a duplicate request or a known article | Only newly inserted request IDs enter extraction and existing requests stay unchanged. |
| A recent article from another run or an older article with a matching claim | Either analysis stage selects articles | Both are excluded. No claims means no candidates. |
| A passing verdict with structured blocking findings | The review check runs | The check fails and reports redacted findings without logging the raw response. |

- **Unit:** production extraction filters to current crawl IDs and
  current-run articles. Contradictory review responses fail with diagnostics.
- **Integration:** a historical pending URL stays pending while current
  feed articles are stored.
- **E2E:** watched production slice stores at least one newly fetched
  article.

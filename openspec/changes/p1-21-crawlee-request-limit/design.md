# Design

## Context

See `proposal.md`. Production RSS refresh processed 42 feeds. The later
article crawler then reported `maxRequestsPerCrawl` of 4 and fetched 0
pages.

## Goals / Non-Goals

**Goals:**
- Isolate each Cheerio crawl onto a fresh request queue.
- Store claimed articles after RSS refresh.

**Non-Goals:**
- Changing public routes or enabling the schedule.

## Decisions

### 1. Fresh request queues

Each RSS crawler and the article crawler open a unique in-memory request
queue. Shared Crawlee state can no longer treat earlier RSS requests as
already counted against the article cap.

## Control flow

```
RSS outlet crawl -> fresh queue -> enqueue feed URLs
article extraction -> fresh queue -> enqueue claimed article URLs
```

## Trust boundaries

The helpers still fetch public pages and write Acta crawl/article rows.

## Failure modes

If a page fetch fails, the crawl request is marked failed or returned to
pending. Existing articles stay in place.

## Rollback

Revert the helper change.

## Test Mapping

- **Unit:** helpers open unique queues and do not reuse the RSS cap.
- **Integration:** fixture slice still stores articles after RSS refresh.
- **E2E:** watched production slice stores at least one new article.

# Design

## Context

See `proposal.md`. P1-07 left most stages as no-ops. P1-11 added priority
claiming without fetch or classification. The first successful production
dispatch proved mail and leases, then left four crawl requests `in_progress`
and stored no new article.

## Goals / Non-Goals

**Goals:**

- Production CLI refreshes RSS and stores extracted article text.
- Claimed work finishes as `done`, `failed`, or returns to `pending`.
- Approved topics receive matches, stances, and recalculated verdicts.
- Receipts distinguish claimed crawls from stored articles.

**Non-Goals:**

- Discovering new topics or questions.
- Generating blurbs or debate content.
- Enabling the schedule or auto-approval.

## Decisions

### 1. Production CLI owns the real adapters

`runPipelineSlice` keeps injectable adapters so existing slice tests stay
deterministic. `scripts/pipeline/run-slice.ts` supplies production adapters
that call the Cheerio crawler and analysis services. Direct test calls that
omit adapters keep the previous claim-only path.

### 2. Cheerio only

RSS and article fetches use the existing Cheerio crawler. Playwright is not
imported. Failed pages mark the crawl request failed. A crawler crash returns
unfinished claimed rows to `pending`.

### 3. Analysis stays on approved topics

Topic matching uses approved topics only. Classification uses the existing
budget guard and usage ledger. Verdicts recalculate only for questions that
received a new stance in the slice.

### 4. Honest receipt metrics

Extraction metrics set `claimed`, `extracted`, `failed`, and `processed` to
the stored-article count. Classification sets `attempted`, `stored`, and
`skipped` from actual writes.

## Control flow

```
pipeline:run-slice
  -> tavily trends
  -> RSS refresh (Cheerio)
  -> tavily priority match
  -> claim capped crawls -> Cheerio extract -> store articles
  -> match approved topics
  -> classify selected articles under budget
  -> recalculate affected verdicts
  -> shadow moderation
  -> receipt
```

## Trust boundaries

The slice reads public RSS and article pages. It writes only Acta tables.
Owner mail still uses GitHub secrets. Pending topics stay pending.

## Failure modes

- Feed or page fetch failure does not delete existing articles.
- Missing `OPENAI_API_KEY` fails classification closed.
- Budget exhaustion pauses paid stages and leaves extracted articles stored.
- Stuck `in_progress` rows older than 60 minutes return to `pending` before
  claiming.

## Rollback

Revert the CLI adapter wiring. Do not rewrite production rows except through
normal crawl status recovery.

## Test Mapping

- **Unit:** CLI resolves real adapters; receipt mapping uses extracted counts;
  Playwright is absent.
- **Integration:** local RSS and article fixtures create crawl requests and
  stored articles under a small cap.
- **E2E:** a bounded production slice stores an article, a stance, and a
  recalculated verdict while pending topics stay pending.

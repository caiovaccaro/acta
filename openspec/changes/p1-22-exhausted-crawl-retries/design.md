# Design

## Context

See `proposal.md`. After CAI-265, the article crawler fetched 4 claimed
pages. All 4 were Politico `/f?id=` URLs that return 403. Extraction
stored 0 articles. The newest stored article remained 19 February 2026.

## Goals / Non-Goals

**Goals:**
- Store fetchable articles even when the oldest pending URLs cannot be
  fetched.
- Retire crawl requests that exhausted retries.
- Keep unfinished claims below the retry limit pending.

**Non-Goals:**
- Changing public routes or enabling the schedule.
- Working around publisher bot blocks.

## Decisions

### 1. Eligible catalog only

Production extraction loads pending crawl requests whose attempts are
still below `MAX_RETRY_ATTEMPTS`. Exhausted pending rows cannot fill the
age pool.

### 2. Continue until the article cap is stored

A slice claims another eligible batch when a claimed batch stores fewer
articles than the remaining cap. Claim attempts are bounded so a queue of
blocked pages cannot run without limit.

### 3. Exhausted unfinished claims fail

If a claimed request is still `in_progress` after extraction and its
attempts have reached the retry limit, it becomes `failed`. Unfinished
claims below the limit still return to `pending`.

## Control flow

```
recover stuck claims
while stored < article cap and claim budget remains:
  load eligible pending crawls
  allocate and claim a batch
  extract claimed pages
  retire exhausted unfinished claims
```

## Trust boundaries

The helpers still fetch public pages and write Acta crawl/article rows.

## Failure modes

Blocked pages do not stop the slice while eligible fetchable work
remains. Existing articles stay in place.

## Rollback

Revert the extraction loop and retry retirement.

## Test Mapping

- **Unit:** catalog loading excludes exhausted retries; extraction
  continues after a short batch.
- **Integration:** oldest unfetchable pages do not prevent storing
  fetchable fixture articles.
- **E2E:** watched production slice stores at least one new article.

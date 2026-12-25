# Proposal

## Why

CAI-264 exists because the watched production slice completed and sent mail
without refreshing the site. RSS refresh is a no-op, extraction only claims
crawl requests, and classification selects articles without storing stances.
The newest stored article is still from 19 February 2026.

## What Changes

- Make the production `pipeline:run-slice` CLI refresh RSS feeds with Cheerio.
- Fetch claimed pages, extract article text, and persist articles.
- Match new articles to approved topics, classify selected articles under the
  LLM budget, and recalculate affected verdicts.
- Count extracted, failed, and waiting articles honestly on owner receipts.
- Keep auto-approval off, the schedule disabled, and existing public content
  published.

## Capabilities

### New Capabilities

- `production-slice-real-crawl`: Production slice stages that refresh feeds,
  extract articles, and update analysis for already approved topics.

### Modified Capabilities

None.

## Impact

- **Linear issue:** CAI-264.
- **Affected systems:** Production slice CLI, Cheerio crawler helpers, analysis
  stages, receipt metrics, Linux CI.
- **Security:** Playwright is not used. Secrets and the owner inbox address stay
  out of the repository. Auto-approval stays off.
- **Cost:** RSS and extraction use free fetches. Classification stays inside the
  USD 30 monthly ceiling. Tests use a local fixture server and a fake classifier.
- **Rollback:** Revert the production CLI adapters. Existing articles, topics,
  and questions stay in place.
- **Out of scope:** Topic discovery, question discovery, content generation,
  enabling the six-hour schedule, auto-approval, rewriting Neon migration
  history, and changing public site routes.

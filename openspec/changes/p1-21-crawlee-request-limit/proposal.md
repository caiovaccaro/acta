# Proposal

## Why

CAI-265 exists because the watched production slice after CAI-264 refreshed
RSS feeds and then extracted zero articles. Crawlee reused request-limit
state across crawlers in the same process, so claimed pages were never
fetched.

## What Changes

- Give each pipeline RSS and article crawl its own request queue.
- Keep article extraction running after a multi-feed RSS refresh.
- Leave auto-approval off and the schedule disabled.

## Capabilities

### New Capabilities

- `crawlee-request-limit`: Isolated Cheerio request queues so extraction
  still runs after RSS refresh.

### Modified Capabilities

None.

## Impact

- **Linear issue:** CAI-265.
- **Affected systems:** Pipeline Cheerio helpers, production slice extraction.
- **Security:** Playwright stays unused. No new secrets.
- **Cost:** Free fetches only.
- **Rollback:** Revert the crawl helper queue isolation.
- **Out of scope:** Schedule enablement, auto-approval, discovery, and
  content generation.

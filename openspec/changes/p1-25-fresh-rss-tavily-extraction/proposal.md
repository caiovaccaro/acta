# Proposal

## Why

CAI-269 exists because the watched production slice after CAI-267
refreshed RSS, discovered 3 new crawl requests, then extracted 4 older
pending pages from the historical queue. Matching and classification then
looked at previously stored articles instead of the pages fetched in that
run.

## What Changes

- Record the crawl requests that belong to the current RSS fetch.
- Queue unmatched Tavily URLs from known outlets for the current run.
- Extract, match, and classify only articles from that current fetch.
- Leave the historical pending queue unused.
- Leave auto-approval off and the schedule disabled.

## Capabilities

### New Capabilities

- `fresh-rss-tavily-extraction`: A production slice extracts and analyzes
  articles from the current RSS and Tavily fetch.

### Modified Capabilities

None.

## Impact

- **Linear issue:** CAI-269.
- **Affected systems:** Production RSS refresh, Tavily priority, article
  extraction, topic matching, and stance classification.
- **Security:** Playwright stays unused. No new secrets.
- **Cost:** Free fetches only. Slice article caps stay in force.
- **Rollback:** Revert the current-fetch filters and Tavily enqueue step.
- **Out of scope:** Schedule enablement, auto-approval, topic discovery,
  question discovery, and draining the historical queue.

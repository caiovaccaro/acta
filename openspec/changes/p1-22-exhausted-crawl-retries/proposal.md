# Proposal

## Why

CAI-266 exists because the watched production slice after CAI-265 fetched
claimed pages and still stored zero articles. The oldest pending crawl
requests were year-old Politico tracking URLs that return 403. Those
requests returned to pending, allocation still loaded them, and a later
exhausted retry would stay pending forever.

## What Changes

- Keep claiming eligible pages until the article cap is stored or no
  eligible pending work remains.
- Exclude crawl requests that already exhausted retries from allocation.
- Mark unfinished claims that exhausted retries as failed.
- Leave auto-approval off and the schedule disabled.

## Capabilities

### New Capabilities

- `exhausted-crawl-retries`: Production extraction continues past
  unfetchable pages and retires exhausted crawl requests.

### Modified Capabilities

None.

## Impact

- **Linear issue:** CAI-266.
- **Affected systems:** Production slice extraction, crawl catalog
  loading, Cheerio claimed-page extraction.
- **Security:** Playwright stays unused. No new secrets.
- **Cost:** Free fetches only. Slice article caps stay in force.
- **Rollback:** Revert the extraction loop and retry retirement.
- **Out of scope:** Schedule enablement, auto-approval, discovery,
  content generation, and publisher bot policy.

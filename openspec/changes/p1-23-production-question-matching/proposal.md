# Proposal

## Why

CAI-267 exists because the watched production slice after CAI-266 stored 4
new articles and matched them to approved topics, then skipped stance
classification for all 4. The default question matcher requires a 0.5
confidence score, and the current formula only reaches that score when
nearly every question term appears in the article.

## What Changes

- Let production classification accept partial question-term overlap.
- Cap the number of questions classified per article.
- Keep classification inside the monthly language-model ceiling.
- Leave auto-approval off and the schedule disabled.

## Capabilities

### New Capabilities

- `production-question-matching`: Production stance classification scores
  stored articles against a bounded set of partially matching questions.

### Modified Capabilities

None.

## Impact

- **Linear issue:** CAI-267.
- **Affected systems:** Production stance classification adapter.
- **Security:** Playwright stays unused. No new secrets.
- **Cost:** Existing language-model budget guard. Questions per article stay capped.
- **Rollback:** Revert the production matcher threshold and question cap.
- **Out of scope:** Schedule enablement, auto-approval, discovery, and
  content generation.

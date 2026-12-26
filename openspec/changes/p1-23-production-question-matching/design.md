# Design

## Context

See `proposal.md`. After CAI-266, 4 new articles were stored and matched
to approved topics. Classification skipped all 4 because no question
reached the default 0.5 matcher score. On those articles the best scores
were below 0.5 even when several distinctive terms overlapped.

## Goals / Non-Goals

**Goals:**
- Classify newly stored articles against matching active questions.
- Accept partial term overlap in the production slice.
- Cap questions classified per article.

**Non-Goals:**
- Changing the public site or enabling the schedule.
- Changing the default matcher used by the older analysis scripts.

## Decisions

### 1. Production matcher threshold

The production classification adapter scores questions with
`minConfidence` 0.2. That accepts partial overlap while still requiring
the matcher’s existing 40% term floor.

### 2. Cap questions per article

After matching, keep the highest-scoring questions and classify at most 3
per article. This bounds language-model spend inside the monthly ceiling.

## Control flow

```
select newest unmatched articles
load active questions on approved topics
match with partial-overlap threshold
cap questions per article
classify and store stances
```

## Trust boundaries

Classification still writes Acta analysis rows and uses the existing
budget guard.

## Failure modes

If no question matches, the article is skipped and no language-model call
is made. Existing verdicts stay in place.

## Rollback

Revert the production matcher threshold and question cap.

## Test Mapping

- **Unit:** production adapter uses the partial-overlap threshold and cap.
- **Integration:** a fixture article with partial overlap stores a stance.
- **E2E:** watched production slice stores at least one stance.

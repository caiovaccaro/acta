# Design

## Context

See `proposal.md`. After CAI-267, production classification selected
matched unclassified articles, reserved language-model budget, then
failed because the default model `gpt-4-turbo-preview` returned HTTP 404.
The provider wrapped that 404 as `Unknown error in OpenAI provider`.
The workflow job still concluded success because `failed_recoverable`
currently exits 0.

## Goals / Non-Goals

**Goals:**
- Classify production articles with a currently available OpenAI model.
- Report missing-model failures clearly and without retrying them as
  unknown errors.
- Fail the workflow job when a run ends `failed_recoverable`.

**Non-Goals:**
- Changing the public site or enabling the schedule.
- Rewriting historical analysis documentation.

## Decisions

### 1. Live default model

The default OpenAI model becomes `gpt-4o-mini`. The production workflow
sets `OPENAI_MODEL` to that same value so the watched job does not depend
on an unset secret. Operators can still override the model with
environment variables.

### 2. 404 mapping

OpenAI HTTP 404 responses become a non-retryable provider error whose
message includes the provider detail. This stops the previous retry loop
that hid the missing model behind `Unknown error in OpenAI provider`.

### 3. Recoverable failure exit code

`failed_recoverable` now returns exit code 1. Completed, paused, and
lease-contention outcomes keep their current success or failure mapping.
This makes a watched classification failure fail the GitHub job.

## Control flow

```
create classification config
use OPENAI_MODEL override or gpt-4o-mini
call OpenAI
if 404: fail the stage with the missing-model message
if the run is failed_recoverable: exit 1
```

## Trust boundaries

Classification still writes Acta analysis rows and uses the existing
budget guard. No new secrets are introduced.

## Failure modes

If the configured model is unavailable, classification fails the run and
the workflow job. Existing verdicts stay in place. Existing public
content stays published.

## Rollback

Restore the previous default model, 404 mapping, and recoverable-failure
exit code.

## Test Mapping

- **Unit:** live default model and recoverable exit code. 404 mapping is covered by the same unit suite.
- **Integration:** production adapter uses the live default model.
- **E2E:** watched production slice stores at least one stance.

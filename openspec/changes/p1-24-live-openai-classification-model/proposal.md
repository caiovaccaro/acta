# Proposal

## Why

CAI-268 exists because the watched production slice after CAI-267 stored
4 more articles, then stance classification failed with
`Unknown error in OpenAI provider`. The default model is
`gpt-4-turbo-preview`, which the current OpenAI account rejects with
HTTP 404. No stance was stored. The GitHub job still concluded success
because a recoverable pipeline failure currently exits 0.

## What Changes

- Use a currently available default OpenAI model for classification.
- Map OpenAI 404 model errors to a non-retryable missing-model failure.
- Fail the workflow job when a pipeline run ends `failed_recoverable`.
- Keep classification inside the monthly language-model ceiling.
- Leave auto-approval off and the schedule disabled.

## Capabilities

### New Capabilities

- `live-openai-classification-model`: Production classification calls a
  currently available OpenAI model, reports missing-model failures
  clearly, and fails the workflow when classification cannot complete.

### Modified Capabilities

None.

## Impact

- **Linear issue:** CAI-268.
- **Affected systems:** LLM default model configuration, OpenAI error
  mapping, production workflow environment, and pipeline slice exit
  status.
- **Security:** Playwright stays unused. No new secrets.
- **Cost:** Existing language-model budget guard. The replacement default
  is a lower-cost current model.
- **Rollback:** Restore the previous default model, 404 mapping, and
  recoverable-failure exit code.
- **Out of scope:** Schedule enablement, auto-approval, discovery,
  content generation, and rewriting historical analysis docs.

# Tasks

## 1. Use a live classification model

- [x] 1.1 Change the default OpenAI model to a currently available model and verify unit coverage
- [x] 1.2 Map OpenAI 404 model errors to a non-retryable missing-model failure and verify unit coverage
- [x] 1.3 Fail the workflow job on `failed_recoverable` and verify the slice exit code

## 2. Tests and CI

- [x] 2.1 Add unit coverage and verify `test:p1-24:unit` passes
- [x] 2.2 Add integration coverage for the production adapter default model and verify `test:p1-24:integration` passes
- [x] 2.3 Reuse P1-20 E2E for regression and add linux-ci steps

## 3. Governance

- [x] 3.1 Synchronize CAI-268 with the OpenSpec scenarios and verify the Linear fixture matches the delta spec
- [ ] 3.2 Run strict OpenSpec validation and commit-bound `verify:pr-ready` and verify the report is bound to CAI-268

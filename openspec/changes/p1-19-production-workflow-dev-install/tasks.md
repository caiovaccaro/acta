# Tasks

## 1. Workflow install contract

- [x] 1.1 Change the production workflow install step to `npm ci --include=dev` and verify the workflow file contains that command
- [x] 1.2 Require `--include=dev` in workflow policy validation and verify the unit test fails without it

## 2. Tests and CI

- [x] 2.1 Add unit, integration, and E2E tests for the install contract and verify `test:p1-19:unit`, `test:p1-19:integration`, and `test:p1-19:e2e` pass
- [x] 2.2 Add Linux CI steps and a regression command and verify the new scripts exist in `package.json`

## 3. Governance

- [x] 3.1 Synchronize CAI-263 with the OpenSpec scenarios and verify the Linear fixture matches the delta spec
- [ ] 3.2 Run strict OpenSpec validation and commit-bound `verify:pr-ready` and verify the report is bound to CAI-263

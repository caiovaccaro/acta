# Tasks

## 1. Extract and analyze the current fetch

- [x] 1.1 Record current RSS crawl IDs and verify unit coverage
- [x] 1.2 Queue current Tavily URLs from known outlets and verify the adapter records those crawl IDs
- [x] 1.3 Extract, match, and classify only current-run articles and verify the historical queue stays unused

## 2. Tests and CI

- [x] 2.1 Add unit coverage and verify `test:p1-25:unit` passes
- [x] 2.2 Add integration coverage for the unused historical queue and verify `test:p1-25:integration` stores current feed articles
- [x] 2.3 Reuse P1-20 E2E for regression and add linux-ci steps

## 3. Governance

- [x] 3.1 Synchronize CAI-269 with the OpenSpec scenarios and verify the Linear fixture matches the delta spec
- [ ] 3.2 Run strict OpenSpec validation and commit-bound `verify:pr-ready` and verify the report is bound to CAI-269

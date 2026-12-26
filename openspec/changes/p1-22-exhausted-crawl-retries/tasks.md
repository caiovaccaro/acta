# Tasks

## 1. Retire exhausted crawl retries

- [x] 1.1 Exclude exhausted pending crawl requests from production extraction allocation and verify unit coverage
- [x] 1.2 Mark unfinished claims that exhausted retries as failed and return remaining unfinished claims to pending
- [x] 1.3 Keep claiming eligible pages until the article cap is stored or no eligible work remains

## 2. Tests and CI

- [x] 2.1 Add unit coverage and verify `test:p1-22:unit` passes
- [x] 2.2 Add integration coverage for unfetchable oldest pages and verify `test:p1-22:integration` stores fixture articles
- [x] 2.3 Reuse P1-20 E2E for regression and add linux-ci steps

## 3. Governance

- [x] 3.1 Synchronize CAI-266 with the OpenSpec scenarios and verify the Linear fixture matches the delta spec
- [ ] 3.2 Run strict OpenSpec validation and commit-bound `verify:pr-ready` and verify the report is bound to CAI-266

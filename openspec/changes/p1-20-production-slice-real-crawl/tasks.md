# Tasks

## 1. Production crawl and analysis adapters

- [x] 1.1 Add Cheerio RSS refresh and claimed-page extraction helpers and verify a fixture feed stores crawl requests
- [x] 1.2 Wire production CLI adapters for RSS, extraction, topic matching, classification, and verdicts and verify `pipeline:run-slice` no longer uses claim-only extraction
- [x] 1.3 Count extracted, failed, and claimed articles separately on receipts and verify the mapping no longer treats claimed crawls as extracted articles

## 2. Tests and CI

- [x] 2.1 Add unit, integration, and E2E tests for the production crawl path and verify `test:p1-20:unit`, `test:p1-20:integration`, and `test:p1-20:e2e` pass
- [x] 2.2 Add Linux CI steps and a regression command and verify the new scripts exist in `package.json`

## 3. Governance

- [x] 3.1 Synchronize CAI-264 with the OpenSpec scenarios and verify the Linear fixture matches the delta spec
- [ ] 3.2 Run strict OpenSpec validation and commit-bound `verify:pr-ready` and verify the report is bound to CAI-264

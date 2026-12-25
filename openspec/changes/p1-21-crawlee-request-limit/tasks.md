# Tasks

## 1. Isolate Crawlee queues

- [x] 1.1 Open a fresh request queue for each pipeline RSS and article crawl and verify the helper source no longer shares one crawl counter
- [x] 1.2 Keep fixture extraction storing articles after RSS refresh and verify `test:p1-20:integration` still passes

## 2. Tests and CI

- [x] 2.1 Add unit coverage for isolated queues and verify `test:p1-21:unit` passes
- [x] 2.2 Reuse P1-20 integration/E2E commands for regression and verify those scripts remain in `package.json`

## 3. Governance

- [x] 3.1 Synchronize CAI-265 with the OpenSpec scenarios and verify the Linear fixture matches the delta spec
- [ ] 3.2 Run strict OpenSpec validation and commit-bound `verify:pr-ready` and verify the report is bound to CAI-265

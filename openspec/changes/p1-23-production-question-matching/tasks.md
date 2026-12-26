# Tasks

## 1. Match production questions with partial overlap

- [x] 1.1 Score production classification questions with a partial-overlap threshold and verify unit coverage
- [x] 1.2 Cap classified questions per article and verify the adapter source includes the cap

## 2. Tests and CI

- [x] 2.1 Add unit coverage and verify `test:p1-23:unit` passes
- [x] 2.2 Add integration coverage for partial overlap and verify `test:p1-23:integration` stores a stance
- [x] 2.3 Reuse P1-20 E2E for regression and add linux-ci steps

## 3. Governance

- [x] 3.1 Synchronize CAI-267 with the OpenSpec scenarios and verify the Linear fixture matches the delta spec
- [ ] 3.2 Run strict OpenSpec validation and commit-bound `verify:pr-ready` and verify the report is bound to CAI-267

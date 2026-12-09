# CAI-245 production validation audit

Audit date: 2026-11-21

## Verified

- `https://acta-live.vercel.app/api/health` returned HTTP 200 and reported `database.status=connected`.
- Public production APIs returned non-empty data: 46 topics and 141 questions.
- Vercel production defines `DATABASE_URL`; its endpoint metadata identifies it as pooled.
- The repository never printed or persisted the URL, record IDs, or row contents.
- Local disposable PostgreSQL 16 recovery passed on host port 55434 with 26 repository migration ledger entries, required tables, bounded counts, and representative fixture IDs.
- Unit, E2E fixture, governance, regression, lint, strict OpenSpec, actionlint, and clean production build verification passed.
- On PR #59, Linux CI, governance, and Vercel passed. The 2026-12-09 direct-host dump and disposable restore below is the production recovery proof. Drift is reported and is not repaired by this pull request.

## Production recovery evidence (2026-12-09)

The direct Neon host is the already-stored pooled URL with the `-pooler` hostname suffix removed. No connection string, password, or representative id was printed or committed. A read-only session against that direct host saw 103 topics, 2419 questions, and 29 successful migration rows.

A custom-format `pg_dump` of that host was restored into disposable PostgreSQL 16 on `127.0.0.1:55434`. The restored database had the same counts: 103 topics, 2419 questions, 29 successful migrations. `pg_restore` exited 0. The dump directory and the container were then deleted.

No production migration, provisioning, replacement, or data mutation was run.

## Migration drift, left untouched

Successful Neon names and `origin/main` migration directories do not match exactly:

- Only on Neon, three historical rows whose names are the literal unexpanded text `$(date +%Y%m%d%H%M%S)_add_context_blurb_to_questions`, `$(date +%Y%m%d%H%M%S)_add_debate_card_storage`, and `$(date +%Y%m%d%H%M%S)_add_question_redirect`.
- Only on `main`: `20261010170000_add_pipeline_coordination`.

Manual reconciliation, and the only allowed one:

1. Compare migration names. Do not print or copy connection strings.
2. Do not delete or rename the three literal `$(date ...)` rows. They already applied, and rewriting `_prisma_migrations` can hide history.
3. Do not run `db:production:migrate` to "make the counts match".
4. Apply `20261010170000_add_pipeline_coordination` only as part of a later, separately approved deploy, after a fresh disposable restore of a new dump. It adds pipeline tables. It is not part of this pull request.
5. The integrity command keeps failing closed while those names differ. That failure is the safety behavior, not a reason to mutate production.

## Additional repository migration evidence

A non-production database from the parent local `.env` was inspected only to exercise read-only diagnostics. It contained 30 successful migration ledger entries versus 26 migration directories in this worktree. Four database-only names were reported:

- `$(date +%Y%m%d%H%M%S)_add_context_blurb_to_questions`
- `$(date +%Y%m%d%H%M%S)_add_debate_card_storage`
- `$(date +%Y%m%d%H%M%S)_add_question_redirect`
- `20261004120000_add_outlet_country_code`

This is not Neon production evidence and is not used to claim production integrity. The last entry corresponds to the unrelated untracked migration in the main workspace; that file was not copied, modified, or included in this branch.

## Cost

No paid resource was provisioned and no recurring cost was added. Verification used existing Vercel/Neon service access and disposable local Docker PostgreSQL. Task-attributed Cursor cost is unavailable and is not estimated.

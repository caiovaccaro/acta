#!/usr/bin/env bash
set -euo pipefail
node scripts/testing/ensure-pipeline-postgres.mjs
db=actaweekly_$$
container=acta-cai-252-postgres
docker exec "$container" createdb -U acta "$db"
trap 'docker exec "$container" dropdb -U acta "$db"' EXIT
export DATABASE_URL="postgresql://acta:acta@127.0.0.1:55435/$db"
baseline=$(mktemp)
trap 'rm -f "$baseline"; docker exec "$container" dropdb -U acta "$db"' EXIT
# The legacy migration chain cannot bootstrap a blank database.
sed -e '/^model EditorialMail {/,/^}/d' -e '/editorialBatchId/d' -e '/editorialRunId/d' -e '/questionRunId/d' -e '/^  mode .*@default("production")/d' modules/db/prisma/schema.prisma > "$baseline"
node_modules/.bin/prisma db push --skip-generate --schema "$baseline"
node_modules/.bin/prisma db execute --schema modules/db/prisma/schema.prisma --file modules/db/prisma/migrations/20261227190000_weekly_editorial_cycle/migration.sql
node_modules/.bin/prisma db execute --schema modules/db/prisma/schema.prisma --file modules/db/prisma/migrations/20261228130000_question_editorial_approval/migration.sql
node_modules/.bin/prisma db execute --schema modules/db/prisma/schema.prisma --file modules/db/prisma/migrations/20261229190000_pipeline_run_mode/migration.sql
RUN_WEEKLY_EDITORIAL_TEST=1 node --import tsx --test scripts/pipeline/__tests__/weekly-editorial.e2e.test.mjs

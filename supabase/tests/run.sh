#!/bin/sh
# Run the SQL tests on an empty PostgreSQL 15 or later: supabase/tests/run.sh postgresql://...
set -eu
cd "$(dirname "$0")/.."
run() { psql "$1" -q -v ON_ERROR_STOP=1 -f "$2"; }
for file in tests/local.sql migrations/20261227190000_approvals.sql migrations/20261227220000_jobs.sql \
  migrations/20261227230000_spans.sql migrations/20261228001500_metrics.sql tests/approvals.sql tests/jobs.sql tests/spans.sql tests/metrics.sql; do
  run "$1" "$file"
done
echo "SQL tests passed"

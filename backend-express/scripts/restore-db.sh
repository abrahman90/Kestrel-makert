#!/usr/bin/env bash
set -euo pipefail

# Restores a custom-format PostgreSQL backup into TARGET_DATABASE_URL (typically a staging/test DB).
# Usage:
#   TARGET_DATABASE_URL="postgresql://..." ./backend-express/scripts/restore-db.sh path/to/backup.dump

if [ -z "${TARGET_DATABASE_URL:-}" ]; then
  echo "ERROR: TARGET_DATABASE_URL environment variable is required." >&2
  exit 1
fi

DUMP_FILE="${1:-}"
if [ -z "$DUMP_FILE" ] || [ ! -f "$DUMP_FILE" ]; then
  echo "ERROR: Backup dump file not found: $DUMP_FILE" >&2
  exit 1
fi

echo "[restore-db] Restoring $DUMP_FILE into target database..."
pg_restore \
  --clean \
  --if-exists \
  --no-owner \
  --no-privileges \
  --dbname="$TARGET_DATABASE_URL" \
  "$DUMP_FILE"

echo "[restore-db] Verifying key tables after restore:"
psql "$TARGET_DATABASE_URL" -c "
SELECT table_name,
       (xpath('/row/cnt/text()', query_to_xml(format('SELECT count(*) AS cnt FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text::int AS row_count
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN ('users', 'symbols', 'candles', 'price_alerts', 'notifications')
ORDER BY table_name;
"

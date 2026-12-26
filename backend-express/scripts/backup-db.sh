#!/usr/bin/env bash
set -euo pipefail

# Creates a compressed PostgreSQL custom-format backup using DATABASE_URL.
# Usage:
#   DATABASE_URL="postgresql://..." ./backend-express/scripts/backup-db.sh [output_file.dump]

if [ -z "${DATABASE_URL:-}" ]; then
  echo "ERROR: DATABASE_URL environment variable is required." >&2
  exit 1
fi

OUT_FILE="${1:-kestrel-backup-$(date -u +%Y%m%dT%H%M%SZ).dump}"
mkdir -p "$(dirname "$OUT_FILE")"

echo "[backup-db] Starting pg_dump -> $OUT_FILE"
pg_dump --format=custom --no-owner --no-privileges --file="$OUT_FILE" "$DATABASE_URL"

# Verify archive table-of-contents is readable
TOC_COUNT=$(pg_restore --list "$OUT_FILE" | wc -l)
SIZE_BYTES=$(wc -c < "$OUT_FILE")
echo "[backup-db] Verified archive: $OUT_FILE ($SIZE_BYTES bytes, $TOC_COUNT TOC entries)"

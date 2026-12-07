#!/usr/bin/env bash
set -euo pipefail

# Kestrel Phase 2 Kafka Offset Inspection, Backup, Reset, and Post-Reset Verification Runbook
#
# Conditions enforced:
#  1. Deploy batched consumers FIRST before resetting offsets.
#  2. Inspect per-partition lag & hot-partition skew before scaling or resetting.
#  3. Save current offsets for rollback, stop app consumers, reset ONLY the 3 market-data
#     consumer groups (--to-latest), then restart app. Never reset kestrel-notification-dispatcher.
#  4. After reset, verify candle gaps / backfill counts and measure real gzip sizes on /api/v1/candles.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
COMPOSE_FILE="${BACKEND_DIR}/docker-compose.yml"
BACKUP_ROOT="${BACKEND_DIR}/data/kafka-offset-backups"

KAFKA_CONTAINER="${KAFKA_CONTAINER:-kestrel-kafka}"
DB_CONTAINER="${DB_CONTAINER:-kestrel-timescaledb}"
API_BASE="${API_BASE:-http://127.0.0.1:8080}"
BOOTSTRAP="${KAFKA_BOOTSTRAP_INTERNAL:-localhost:9092}"

MD_GROUPS=(
  "kestrel-md-normalization"
  "kestrel-md-aggregation"
  "kestrel-alert-evaluator"
)
ALL_KNOWN_GROUPS=(
  "kestrel-md-normalization"
  "kestrel-md-aggregation"
  "kestrel-alert-evaluator"
  "kestrel-notification-dispatcher"
)

if [[ -f "${BACKEND_DIR}/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "${BACKEND_DIR}/.env"
  set +a
fi

DB_NAME_VAL="${DB_NAME:-kestrel}"
DB_USER_VAL="${DB_USERNAME:-kestrel}"

usage() {
  cat <<EOF
Usage: $(basename "$0") <mode> [options]

Modes:
  --inspect                              List all consumer groups, print per-partition lag, and detect hot-key skew.
  --backup-and-reset --confirm-batched-deployed
                                         Back up current offsets for rollback, stop app, reset ONLY the 3
                                         market-data groups (--to-latest), restart app, and verify lag, gaps,
                                         and real stored gzip payload sizes.
  --rollback <backup-dir>                Restore saved offsets from a backup directory (stops app, restores, starts app).
  --verify-post-reset                    Run lag check, candle gap/backfill inspection, and real gzip measurement.
EOF
}

kafka_cmd() {
  docker exec "${KAFKA_CONTAINER}" "$@"
}

print_group_lag() {
  local group="$1"
  echo ""
  echo "=== Consumer Group: ${group} ==="
  local out
  if ! out=$(kafka_cmd /opt/kafka/bin/kafka-consumer-groups.sh \
    --bootstrap-server "${BOOTSTRAP}" \
    --describe --group "${group}" 2>&1); then
    echo "${out}"
    return 0
  fi
  echo "${out}"

  echo "${out}" | awk '
    NR > 1 && NF >= 6 && $6 ~ /^[0-9]+$/ {
      topic = $2; part = $3; lag = $6 + 0;
      total += lag;
      key = topic "[" part "]";
      if (lag > max_lag) { max_lag = lag; max_key = key; }
      count++;
    }
    END {
      if (count > 0) {
        share = (total > 0) ? (max_lag * 100.0 / total) : 0;
        printf("  -> partitions=%d total_lag=%d max_partition_lag=%d (%s, %.1f%%)\n", count, total, max_lag, max_key, share);
        if (total > 100 && share > 50.0) {
          printf("  !! WARNING: Hot-partition skew detected (>50%% lag on %s). Verify symbol partitioning before raising concurrency.\n", max_key);
        }
      }
    }
  '
}

mode_inspect() {
  echo "Discovering all Kafka consumer groups on ${KAFKA_CONTAINER} (${BOOTSTRAP})..."
  local groups
  groups=$(kafka_cmd /opt/kafka/bin/kafka-consumer-groups.sh \
    --bootstrap-server "${BOOTSTRAP}" --list 2>/dev/null || true)
  echo "Discovered groups:"
  echo "${groups}" | sed 's/^/  - /'

  local seen=()
  for g in "${ALL_KNOWN_GROUPS[@]}"; do
    seen+=("$g")
    print_group_lag "$g"
  done
  while IFS= read -r g; do
    [[ -z "$g" ]] && continue
    local already=0
    for s in "${seen[@]}"; do
      if [[ "$s" == "$g" ]]; then already=1; break; fi
    done
    if [[ $already -eq 0 ]]; then
      print_group_lag "$g"
    fi
  done <<< "${groups}"
}

verify_post_reset() {
  echo ""
  echo "=== Post-Reset Consumer Lag ==="
  for g in "${ALL_KNOWN_GROUPS[@]}"; do
    print_group_lag "$g"
  done

  echo ""
  echo "=== Stored Candle Counts & Recent Timestamp Bounds (TimescaleDB) ==="
  docker exec "${DB_CONTAINER}" psql -U "${DB_USER_VAL}" -d "${DB_NAME_VAL}" -c "
    SELECT timeframe,
           COUNT(*) AS rows,
           MIN(to_timestamp(open_time)) AS oldest,
           MAX(to_timestamp(open_time)) AS newest
    FROM candles
    GROUP BY timeframe
    ORDER BY timeframe;
  " || true

  echo ""
  echo "=== Top Active Symbols Latest 1m Candle & Gap Check ==="
  docker exec "${DB_CONTAINER}" psql -U "${DB_USER_VAL}" -d "${DB_NAME_VAL}" -c "
    SELECT s.symbol,
           COUNT(c.*) AS rows_1m,
           MAX(to_timestamp(c.open_time)) AS latest_1m
    FROM symbols s
    LEFT JOIN candles c ON c.symbol_id = s.id AND c.timeframe = '1m'
    WHERE s.active = true
    GROUP BY s.symbol
    ORDER BY s.symbol
    LIMIT 15;
  " || true

  echo ""
  echo "=== Real Stored Candle Payload Size (Raw vs Gzip) ==="
  for sym in "GBP/JPY" "BTC/USDT"; do
    for tf in "1m" "1D"; do
      for fmt in "standard" "compact"; do
        local encoded_sym="${sym//\//%2F}"
        local url="${API_BASE}/api/v1/candles?symbol=${encoded_sym}&tf=${tf}&limit=500&format=${fmt}"
        local raw_bytes gz_bytes http_code
        raw_bytes=$(curl -sS -o /tmp/kestrel_raw.json -w "%{http_code} %{size_download}" "${url}" || echo "000 0")
        http_code=$(echo "${raw_bytes}" | awk '{print $1}')
        raw_bytes=$(echo "${raw_bytes}" | awk '{print $2}')
        gz_bytes=$(curl -sS --compressed -H "Accept-Encoding: gzip" -o /tmp/kestrel_gz.json -w "%{size_download}" "${url}" || echo "0")
        printf "  %-8s tf=%-3s fmt=%-8s status=%s raw=%s bytes gzip=%s bytes\n" \
          "${sym}" "${tf}" "${fmt}" "${http_code}" "${raw_bytes}" "${gz_bytes}"
      done
    done
  done
  rm -f /tmp/kestrel_raw.json /tmp/kestrel_gz.json
}

mode_backup_and_reset() {
  local confirm="${1:-}"
  if [[ "${confirm}" != "--confirm-batched-deployed" ]]; then
    echo "ERROR: Refusing to reset offsets without --confirm-batched-deployed."
    echo "Deploy the batched consumer image first (docker compose up -d --build app), then re-run:"
    echo "  $0 --backup-and-reset --confirm-batched-deployed"
    exit 1
  fi

  local ts backup_dir
  ts="$(date -u +%Y%m%dT%H%M%SZ)"
  backup_dir="${BACKUP_ROOT}/${ts}"
  mkdir -p "${backup_dir}"

  echo "1/5 Inspecting current lag before backup/reset..."
  mode_inspect | tee "${backup_dir}/pre_reset_describe.txt"

  echo ""
  echo "2/5 Backing up current offsets for rollback to ${backup_dir}..."
  for g in "${MD_GROUPS[@]}"; do
    kafka_cmd /opt/kafka/bin/kafka-consumer-groups.sh \
      --bootstrap-server "${BOOTSTRAP}" \
      --describe --group "${g}" > "${backup_dir}/${g}.describe.txt"

    awk 'NR > 1 && NF >= 4 && $4 ~ /^[0-9]+$/ { printf("%s,%s,%s\n", $2, $3, $4) }' \
      "${backup_dir}/${g}.describe.txt" > "${backup_dir}/${g}.offsets.csv"
    echo "  Saved $(wc -l < "${backup_dir}/${g}.offsets.csv") partition offsets for ${g}"
  done

  echo ""
  echo "3/5 Stopping kestrel-backend consumers before resetting offsets..."
  docker compose -f "${COMPOSE_FILE}" stop app

  echo ""
  echo "4/5 Resetting ONLY market-data groups (--to-latest --execute)..."
  for g in "${MD_GROUPS[@]}"; do
    echo "  Resetting group: ${g}"
    kafka_cmd /opt/kafka/bin/kafka-consumer-groups.sh \
      --bootstrap-server "${BOOTSTRAP}" \
      --group "${g}" \
      --all-topics \
      --reset-offsets --to-latest \
      --execute
  done

  echo ""
  echo "5/5 Restarting app and waiting for health..."
  docker compose -f "${COMPOSE_FILE}" start app

  echo "Waiting up to 90s for backend health endpoint..."
  for _ in $(seq 1 45); do
    if curl -sf "${API_BASE}/actuator/health" > /dev/null 2>&1; then
      echo "Backend healthy."
      break
    fi
    sleep 2
  done

  sleep 5
  verify_post_reset | tee "${backup_dir}/post_reset_verify.txt"
  echo ""
  echo "Backup & verification logs stored in: ${backup_dir}"
}

mode_rollback() {
  local backup_dir="${1:-}"
  if [[ -z "${backup_dir}" || ! -d "${backup_dir}" ]]; then
    echo "ERROR: Provide a valid backup directory path created by --backup-and-reset."
    exit 1
  fi

  echo "Stopping kestrel-backend before rolling back offsets..."
  docker compose -f "${COMPOSE_FILE}" stop app

  for g in "${MD_GROUPS[@]}"; do
    local csv="${backup_dir}/${g}.offsets.csv"
    if [[ ! -s "${csv}" ]]; then
      echo "Skipping ${g}: no saved offsets in ${csv}"
      continue
    fi
    echo "Restoring offsets for ${g}..."
    while IFS=, read -r topic partition offset; do
      [[ -z "${topic}" ]] && continue
      kafka_cmd /opt/kafka/bin/kafka-consumer-groups.sh \
        --bootstrap-server "${BOOTSTRAP}" \
        --group "${g}" \
        --topic "${topic}:${partition}" \
        --reset-offsets --to-offset "${offset}" \
        --execute > /dev/null
    done < "${csv}"
  done

  echo "Starting kestrel-backend..."
  docker compose -f "${COMPOSE_FILE}" start app
  echo "Rollback complete."
}

case "${1:-}" in
  --inspect)
    mode_inspect
    ;;
  --backup-and-reset)
    mode_backup_and_reset "${2:-}"
    ;;
  --rollback)
    mode_rollback "${2:-}"
    ;;
  --verify-post-reset)
    verify_post_reset
    ;;
  *)
    usage
    exit 1
    ;;
esac

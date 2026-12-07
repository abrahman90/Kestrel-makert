#!/usr/bin/env bash
set -euo pipefail

# Kestrel Backend Local Development Runner
# Starts TimescaleDB, Redis, and Kafka via Docker Compose, safely loads .env
# (preserving quoted values with spaces), and starts Spring Boot on the host.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${BACKEND_DIR}"

if [ ! -f ".env" ]; then
  echo "No backend/.env file found. Creating one from .env.example..."
  cp .env.example .env
  echo "Please review backend/.env (especially DB_PASSWORD and JWT_SECRET) before continuing."
fi

# Safely load .env without word-splitting quoted values containing spaces
set -a
# shellcheck disable=SC1091
source ".env"
set +a

# Default host-run overrides so the host JVM connects to docker-compose exposed ports
export DB_HOST="${DB_HOST:-127.0.0.1}"
export DB_PORT="${DB_PORT:-5433}"
export REDIS_HOST="${REDIS_HOST:-127.0.0.1}"
export REDIS_PORT="${REDIS_PORT:-6379}"
export KAFKA_BOOTSTRAP_SERVERS="${KAFKA_BOOTSTRAP_SERVERS:-127.0.0.1:29092}"
export SPRING_PROFILES_ACTIVE="${SPRING_PROFILES_ACTIVE:-dev}"

echo "[1/3] Starting TimescaleDB, Redis, and Kafka containers..."
docker compose up -d timescaledb redis kafka

echo "[2/3] Waiting for infrastructure containers to report healthy..."
for service in timescaledb redis kafka; do
  for attempt in $(seq 1 60); do
    status="$(docker compose ps --format json "${service}" 2>/dev/null | grep -o '"Health":"[^"]*"' | head -n1 | cut -d'"' -f4 || true)"
    if [ "${status}" = "healthy" ]; then
      echo "  - ${service}: healthy"
      break
    fi
    if [ "${attempt}" -eq 60 ]; then
      echo "ERROR: Timed out waiting for ${service} to become healthy." >&2
      docker compose logs --tail=50 "${service}" >&2
      exit 1
    fi
    sleep 2
  done
done

echo "[3/3] Starting Kestrel backend (profile=${SPRING_PROFILES_ACTIVE}, DB=${DB_HOST}:${DB_PORT}, Kafka=${KAFKA_BOOTSTRAP_SERVERS})..."
exec mvn spring-boot:run "-Dspring-boot.run.profiles=${SPRING_PROFILES_ACTIVE}"

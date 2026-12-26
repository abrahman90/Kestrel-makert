# Kestrel Operations Runbook (Phase 4: Availability, Monitoring & Backups)

## 1. Health & Uptime Monitoring

`GET /health` returns HTTP `200` when PostgreSQL is reachable (`503` if degraded) with:
- `db` (`UP` / `DOWN`) and `dbLatencyMs`
- `providers.mode` and `providers.lastRealTickByProvider` (`lastTickAt`, `ageSeconds`)
- `alerts.lastAlertCheckAt`, `alerts.lastAlertCheckAgeSeconds`, `alerts.lastRestartCatchUpAt`
- `errorTracking` (`totalCaptured`, `recentCount`, `lastErrorAt`, `webhookConfigured`)
- `wsConnections`, `memoryRssMb`, `uptimeSeconds`

### Free Uptime Setup
1. **Built-in GitHub Actions monitor**: [.github/workflows/uptime-monitor.yml](../.github/workflows/uptime-monitor.yml) pings `/health` every 15 minutes and checks `db === "UP"`. Set repository variable `BACKEND_HEALTH_URL` (optional, defaults to Vercel backend) and secret `ERROR_WEBHOOK_URL` (Slack/Discord webhook) for failure alerts.
2. **External 5-minute monitor (free tier)**: Add `https://<your-backend-domain>/health` to **UptimeRobot** or **Better Stack** (keyword monitor: `"db":"UP"`).

## 2. Error Tracking
- **Backend**: `backend-express/src/services/errorTracker.ts` captures Express 5xx errors, `uncaughtException`, and `unhandledRejection`, sanitizes secrets/credentials, emits structured JSON logs, exposes summary counts in `/health`, and forwards alerts to `ERROR_WEBHOOK_URL` when set.
- **Frontend**: `src/utils/errorTracker.ts` captures React `PlatformErrorBoundary` crashes, `window.error`, and `unhandledrejection`, optionally beaconing to `VITE_ERROR_ENDPOINT`.

## 3. Daily PostgreSQL Backups & Restore Testing
- **Automated daily backup**: [.github/workflows/daily-db-backup.yml](../.github/workflows/daily-db-backup.yml) runs `pg_dump --format=custom` daily at `03:00 UTC` (requires GitHub Actions secret `DATABASE_URL`), verifies archive readability via `pg_restore --list`, and retains artifacts for 14 days.
- **Manual backup**:
  ```bash
  DATABASE_URL="postgresql://..." ./backend-express/scripts/backup-db.sh ./backup.dump
  ```
- **Manual restore to a staging/test database**:
  ```bash
  TARGET_DATABASE_URL="postgresql://..." ./backend-express/scripts/restore-db.sh ./backup.dump
  ```

## 4. Staging Load Test (100 / 500 / 1,000 Users with WebSockets)
Always run against a **staging** backend started with `MARKETDATA_PROVIDER=simulated` so real upstream market data providers are never flooded:
```bash
cd backend-express
MARKETDATA_PROVIDER=simulated PORT=18080 JWT_SECRET="<32+ char test secret>" node dist/index.js
npx tsx src/scripts/loadTestStaging.ts --base-url=http://127.0.0.1:18080 --levels=100,500,1000
```
Targets: `p95 < 500 ms`, error rate `< 1%`, alert delay `< 10,000 ms`.

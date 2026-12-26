# Kestrel Always-On Backend Deployment & Rollback Runbook (Phase 3)

> **Architecture**: Run **exactly ONE** always-on Express instance (`numReplicas: 1` / `numInstances: 1`) on Railway Hobby or Render Starter (never sleep), while keeping the React frontend on Vercel and PostgreSQL on your existing managed database (e.g., Neon).
> Why single instance: WebSocket tickets (`wsTicketStore`), rate-limit counters (`SlidingWindowLimiter`), live quote cache, and the `/ws/market` hub are stored in-process memory.

---

## 1. Pre-Deployment Checklist (Before Switching Production Traffic)

1. Confirm your exact production frontend domain (e.g., `https://kestrel-beta-five.vercel.app` or your custom domain) — **no trailing slash, no wildcards**.
2. Generate strong secrets locally (never commit them):
   ```bash
   openssl rand -hex 32   # -> JWT_SECRET (>= 32 chars)
   openssl rand -hex 24   # -> CRON_SECRET
   ```
3. Keep the existing Vercel backend & daily Vercel cron (`backend-express/vercel.json`) running as a safety net until Step 4 verification passes completely.

---

## 2. Step-by-Step Deployment

### Option A: Railway Hobby ($5/mo with $5 included usage credit)
1. Create a new project in Railway -> **Deploy from GitHub repo** (`abrahman90/Kestrel-makert`).
2. Set **Root Directory** to `backend-express` (Railway automatically picks up `backend-express/railway.json` and `backend-express/Dockerfile`, pinning `numReplicas: 1` and `sleepApplication: false`).
3. Add all required environment variables from Section 3 below in Railway **Variables**.
4. Deploy and copy the generated HTTPS domain (e.g., `https://kestrel-backend.up.railway.app`).

### Option B: Render Starter ($7/mo flat on Hobby workspace)
1. In Render -> **New + -> Blueprint** (or **Web Service** -> Docker -> Root Directory `backend-express`, `Starter` plan, `1` instance).
2. Render loads `backend-express/render.yaml` (`plan: starter`, `numInstances: 1`, health check `/health`).
3. Populate every `sync: false` secret/variable from Section 3 below.
4. Deploy and copy the generated HTTPS domain (e.g., `https://kestrel-backend-express.onrender.com`).

---

## 3. Environment Variables

### Backend (`backend-express` on Railway / Render)
| Variable | Required | Value / Notes |
| :--- | :--- | :--- |
| `NODE_ENV` | Yes | `production` |
| `PORT` | Yes | `8080` |
| `DATABASE_URL` | Yes | Your PostgreSQL connection string |
| `DB_SSL` | Yes | `true` (for Neon / Supabase / Render / Railway Postgres) |
| `JWT_SECRET` | Yes | Random string, **≥ 32 chars** (server refuses to start without it) |
| `CRON_SECRET` | Yes | Random string (required for `/api/v1/cron/evaluate-alerts`) |
| `APP_PUBLIC_URL` | Yes | Your exact frontend origin (e.g., `https://your-frontend.example.com`) |
| `CORS_ALLOWED_ORIGINS` | Yes | Same exact frontend origin (comma-separated if you also use `www.`) |
| `MARKETDATA_PROVIDER` | Yes | `live` |
| `BINANCE_ENABLED` | Yes | `true` |
| `BIQUOTE_ENABLED` | Yes | `true` |
| `BIQUOTE_BASE_URL` | Optional | `https://biquote.io` |
| `ALERT_CHECK_INTERVAL_MS` | Optional | `15000` (15s continuous alert check loop) |
| `EMAIL_RETRY_MAX_ATTEMPTS` | Optional | `5` (durable PostgreSQL email retry cap) |
| `EMAIL_RETRY_POLL_MS` | Optional | `15000` (15s retry queue worker) |
| `GOOGLE_CLIENT_ID` | If using Google Sign-In | Exact Google OAuth Web Client ID |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | For email alerts/OTP | e.g., `smtp.gmail.com`, `587`, Gmail + App Password |
| `FINNHUB_API_KEY` | Optional | Enables live news sync |
| `TWELVEDATA_API_KEY` | Optional | Secondary historical OHLC fallback |

### Frontend (Vercel Project Settings -> Environment Variables)
| Variable | Value |
| :--- | :--- |
| `VITE_API_BASE_URL` | `https://<your-railway-or-render-host>/api/v1` (no trailing space!) |
| `VITE_WS_BASE_URL` | `wss://<your-railway-or-render-host>/ws/market` |
| `VITE_GOOGLE_CLIENT_ID` | Same value as backend `GOOGLE_CLIENT_ID` (if Google Sign-In enabled) |

---

## 4. Cutover & Live Verification

1. Verify the new always-on backend **before** updating Vercel frontend env vars:
   ```bash
   curl -fsS https://<new-backend-host>/health
   # Expect: status:"UP", db:"UP", migrated:true, memoryRssMb:~80-140
   ```
2. Update `VITE_API_BASE_URL` and `VITE_WS_BASE_URL` in the Vercel **Frontend** project and trigger a production redeploy.
3. Open the frontend in a browser -> DevTools Network -> **WS** tab:
   - Confirm a single WebSocket connects to `wss://<new-backend-host>/ws/market?ticket=...` and stays `101 Switching Protocols` with live `tick` frames.
4. Test **browser-closed alert delivery**:
   - Create a real price alert close to live spot with **Email** enabled.
   - **Close all browser tabs completely.**
   - Confirm the alert triggers within ~15 seconds and the email arrives in your inbox.
5. Test **restart catch-up**:
   - Restart the Railway/Render container once and check logs for normal startup + no duplicate emails.
6. **Only AFTER Steps 1–5 are verified live**: remove the `crons` block from `backend-express/vercel.json` (and pause/delete the old Vercel serverless backend project so it does not double-run anything).

---

## 5. Rollback Procedure (< 2 Minutes, Zero Data Loss)

Because both the always-on backend and the old Vercel serverless backend point to the **same PostgreSQL database** (and all Phase 1–3 schema changes are additive `ADD COLUMN IF NOT EXISTS` migrations):

1. In the **Vercel Frontend** project -> Settings -> Environment Variables:
   - Restore `VITE_API_BASE_URL` to `https://<old-vercel-backend>/api/v1`
   - Restore `VITE_WS_BASE_URL` to `wss://<old-vercel-backend>/ws/market`
2. Trigger a Vercel **Redeploy** (or **Instant Rollback** in Vercel Deployments to the previous frontend deployment).
3. Keep the old Vercel serverless backend's daily cron enabled (it was untouched).
4. Pause/stop the Railway or Render service while investigating logs.
5. Verify `https://<old-vercel-backend>/health` and sign-in on the frontend.

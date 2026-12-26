/**
 * Phase 4 Staging Load Test Harness (100, 500, and 1,000 concurrent users with WebSockets)
 *
 * IMPORTANT: Always run against a STAGING server started with:
 *   MARKETDATA_PROVIDER=simulated
 * so real upstream providers (Binance / Biquote / Twelve Data) are never flooded.
 *
 * Targets:
 *   - p95 API response time < 500 ms
 *   - HTTP/WS error rate    < 1%
 *   - Alert trigger delay   < 10,000 ms (10s)
 *
 * Usage:
 *   npx tsx src/scripts/loadTestStaging.ts --base-url=http://127.0.0.1:18080 --levels=100,500,1000
 */
import WebSocket from 'ws';

interface LevelResult {
  users: number;
  wsOpened: number;
  wsFailed: number;
  wsMessagesReceived: number;
  apiRequests: number;
  apiErrors: number;
  errorRatePct: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  alertDelayMs: number | null;
  alertMatched: boolean;
  passP95: boolean;
  passErrorRate: boolean;
  passAlertDelay: boolean;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(1));
}

function parseArg(name: string, fallback: string): string {
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

async function apiJson<T>(
  baseUrl: string,
  path: string,
  opts: { method?: string; token?: string; body?: unknown } = {}
): Promise<{ ok: boolean; status: number; latencyMs: number; data: T | null }> {
  const t0 = performance.now();
  try {
    const resp = await fetch(`${baseUrl}${path}`, {
      method: opts.method ?? 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      },
      ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
      signal: AbortSignal.timeout(10_000),
    });
    const latencyMs = performance.now() - t0;
    const data = (await resp.json().catch(() => null)) as T | null;
    return { ok: resp.ok, status: resp.status, latencyMs, data };
  } catch {
    return { ok: false, status: 0, latencyMs: performance.now() - t0, data: null };
  }
}

async function ensureTestUserToken(baseUrl: string): Promise<string> {
  const email = `loadtest_${Date.now()}@kestrel.local`;
  const password = 'LoadTestPassword123!';
  const reg = await apiJson<{ accessToken?: string }>(baseUrl, '/api/v1/auth/register', {
    method: 'POST',
    body: { email, password, fullName: 'Staging Load Test' },
  });
  if (reg.ok && reg.data?.accessToken) {
    return reg.data.accessToken;
  }
  // Fallback to bootstrap admin if registration is disabled
  const login = await apiJson<{ accessToken?: string }>(baseUrl, '/api/v1/auth/login', {
    method: 'POST',
    body: {
      email: process.env.LOADTEST_EMAIL || 'admin@kestrel.local',
      password: process.env.LOADTEST_PASSWORD || 'ChangeMe1234!',
    },
  });
  if (!login.ok || !login.data?.accessToken) {
    throw new Error(`Unable to authenticate against ${baseUrl} (register HTTP ${reg.status}, login HTTP ${login.status})`);
  }
  return login.data.accessToken;
}

async function openWsClient(
  baseUrl: string,
  wsBaseUrl: string,
  token: string,
  symbol: string,
  onAlert?: (msg: { alertId?: string; triggeredAt?: string }) => void
): Promise<{ ws: WebSocket | null; ticketMs: number; opened: boolean; msgCount: () => number }> {
  const ticketRes = await apiJson<{ ticket: string }>(baseUrl, '/api/v1/ws/ticket', {
    method: 'POST',
    token,
  });
  if (!ticketRes.ok || !ticketRes.data?.ticket) {
    return { ws: null, ticketMs: ticketRes.latencyMs, opened: false, msgCount: () => 0 };
  }

  let received = 0;
  return await new Promise((resolve) => {
    const ws = new WebSocket(`${wsBaseUrl}/ws/market?ticket=${encodeURIComponent(ticketRes.data!.ticket)}`);
    let settled = false;
    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          ws.terminate();
        } catch {
          // ignore
        }
        resolve({ ws: null, ticketMs: ticketRes.latencyMs, opened: false, msgCount: () => received });
      }
    }, 8_000);

    ws.on('open', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      ws.send(JSON.stringify({ action: 'subscribe', symbols: [symbol], timeframes: ['1m'] }));
      resolve({ ws, ticketMs: ticketRes.latencyMs, opened: true, msgCount: () => received });
    });

    ws.on('message', (raw) => {
      received += 1;
      if (onAlert) {
        try {
          const parsed = JSON.parse(String(raw)) as { type?: string; alertId?: string; triggeredAt?: string };
          if (parsed.type === 'alert') {
            onAlert(parsed);
          }
        } catch {
          // ignore
        }
      }
    });

    ws.on('error', () => {
      if (!settled) {
        settled = true;
        clearTimeout(timeout);
        resolve({ ws: null, ticketMs: ticketRes.latencyMs, opened: false, msgCount: () => received });
      }
    });
  });
}

async function runLevel(
  baseUrl: string,
  wsBaseUrl: string,
  token: string,
  userCount: number
): Promise<LevelResult> {
  const latencies: number[] = [];
  let apiRequests = 0;
  let apiErrors = 0;
  let wsOpened = 0;
  let wsFailed = 0;
  const sockets: Array<{ ws: WebSocket; msgCount: () => number }> = [];

  // Measure end-to-end alert delay on a dedicated observer WS while load is active
  let alertCreatedAtMs = 0;
  let alertDelayMs: number | null = null;
  let targetAlertId: string | null = null;

  const symbols = ['BTC/USD', 'ETH/USD', 'EUR/USD', 'GBP/JPY', 'XAU/USD'];

  // Connect WebSockets in controlled waves of 50 so local ephemeral sockets don't drop SYN packets
  const waveSize = 50;
  for (let offset = 0; offset < userCount; offset += waveSize) {
    const batchCount = Math.min(waveSize, userCount - offset);
    const wave = await Promise.all(
      Array.from({ length: batchCount }, (_, i) => {
        const idx = offset + i;
        const sym = symbols[idx % symbols.length];
        return openWsClient(
          baseUrl,
          wsBaseUrl,
          token,
          sym,
          idx === 0
            ? (msg) => {
                if (
                  alertDelayMs === null &&
                  alertCreatedAtMs > 0 &&
                  (!targetAlertId || msg.alertId === targetAlertId)
                ) {
                  alertDelayMs = Math.round(performance.now() - alertCreatedAtMs);
                }
              }
            : undefined
        );
      })
    );
    for (const c of wave) {
      apiRequests += 1;
      latencies.push(c.ticketMs);
      if (c.opened && c.ws) {
        wsOpened += 1;
        sockets.push({ ws: c.ws, msgCount: c.msgCount });
      } else {
        wsFailed += 1;
        apiErrors += 1;
      }
    }
  }

  // Create an alert that triggers on the very next simulated BTC/USD tick (Greater Than 1)
  const alertRes = await apiJson<{ id?: string }>(baseUrl, '/api/v1/alerts', {
    method: 'POST',
    token,
    body: {
      symbol: 'BTC/USD',
      condition: 'Greater Than',
      targetPrice: 1,
      notificationMethod: ['In-App'],
      note: `Load test ${userCount} users`,
    },
  });
  apiRequests += 1;
  latencies.push(alertRes.latencyMs);
  if (alertRes.ok && alertRes.data?.id) {
    targetAlertId = alertRes.data.id;
    alertCreatedAtMs = performance.now();
  } else {
    apiErrors += 1;
  }

  // Fire concurrent realistic read API requests across all connected virtual users (waves of 100)
  const endpoints = [
    '/health',
    '/api/v1/symbols',
    '/api/v1/quotes?symbols=BTC/USD,EUR/USD',
    '/api/v1/candles?symbol=BTC/USD&timeframe=1m&limit=100',
  ];
  const reqWave = 100;
  for (let offset = 0; offset < userCount; offset += reqWave) {
    const batchCount = Math.min(reqWave, userCount - offset);
    const results = await Promise.all(
      Array.from({ length: batchCount }, (_, i) => {
        const ep = endpoints[(offset + i) % endpoints.length];
        return apiJson(baseUrl, ep, { token });
      })
    );
    for (const r of results) {
      apiRequests += 1;
      latencies.push(r.latencyMs);
      if (!r.ok) apiErrors += 1;
    }
  }

  // Wait up to 6s for simulated tick to trigger the alert over WebSocket
  const waitDeadline = Date.now() + 6_000;
  while (alertDelayMs === null && Date.now() < waitDeadline) {
    await new Promise((r) => setTimeout(r, 150));
  }

  const wsMessagesReceived = sockets.reduce((acc, s) => acc + s.msgCount(), 0);
  for (const s of sockets) {
    try {
      s.ws.close(1000, 'loadtest_done');
    } catch {
      // ignore
    }
  }

  // Brief settle pause between levels
  await new Promise((r) => setTimeout(r, 400));

  const sorted = latencies.slice().sort((a, b) => a - b);
  const p50Ms = percentile(sorted, 50);
  const p95Ms = percentile(sorted, 95);
  const p99Ms = percentile(sorted, 99);
  const maxMs = sorted.length > 0 ? Number(sorted[sorted.length - 1].toFixed(1)) : 0;
  const totalOps = apiRequests + userCount;
  const totalErrors = apiErrors + wsFailed;
  const errorRatePct = Number(((totalErrors / Math.max(1, totalOps)) * 100).toFixed(2));

  return {
    users: userCount,
    wsOpened,
    wsFailed,
    wsMessagesReceived,
    apiRequests,
    apiErrors,
    errorRatePct,
    p50Ms,
    p95Ms,
    p99Ms,
    maxMs,
    alertDelayMs,
    alertMatched: alertDelayMs !== null,
    passP95: p95Ms < 500,
    passErrorRate: errorRatePct < 1,
    passAlertDelay: alertDelayMs !== null && alertDelayMs < 10_000,
  };
}

async function main() {
  const baseUrl = parseArg('base-url', 'http://127.0.0.1:18080').replace(/\/+$/, '');
  const wsBaseUrl = baseUrl.replace(/^http/i, 'ws');
  const levels = parseArg('levels', '100,500,1000')
    .split(',')
    .map((s) => parseInt(s.trim(), 10))
    .filter((n) => Number.isFinite(n) && n > 0);

  // Guard: verify target server is running in simulated mode before loading it
  const health = await apiJson<{ providers?: { mode?: string }; status?: string }>(baseUrl, '/health');
  if (!health.ok) {
    throw new Error(`Target staging server unreachable at ${baseUrl}/health (HTTP ${health.status})`);
  }
  const mode = health.data?.providers?.mode;
  if (mode && mode !== 'simulated') {
    throw new Error(
      `Refusing to load-test a live server (providers.mode=${mode}). Start staging with MARKETDATA_PROVIDER=simulated.`
    );
  }

  const token = await ensureTestUserToken(baseUrl);
  const results: LevelResult[] = [];
  for (const users of levels) {
    const res = await runLevel(baseUrl, wsBaseUrl, token, users);
    results.push(res);
  }

  console.log(JSON.stringify({ baseUrl, mode: mode ?? 'simulated', results }, null, 2));
}

main().catch((err) => {
  console.error('[load-test] Error:', err instanceof Error ? err.message : err);
  process.exit(1);
});

#!/usr/bin/env node
/**
 * Kestrel WebSocket Load Smoke Test
 *
 * Opens N concurrent WebSocket connections (default: 500), authenticates via single-use
 * POST /api/v1/ws/ticket tokens, subscribes each socket to multiple symbols, runs for
 * DURATION_SECONDS (default: 60s), and reports message throughput, latency percentiles,
 * error/drop counts, and backend JVM memory usage from the Actuator Prometheus endpoint.
 *
 * Requirements: Node.js 22+ (native fetch & WebSocket).
 *
 * Usage:
 *   BASE_URL=http://127.0.0.1:8080 \
 *   MANAGEMENT_URL=http://127.0.0.1:8081 \
 *   WS_CONNECTIONS=500 \
 *   DURATION_SECONDS=60 \
 *   node backend/scripts/ws-load-smoke.mjs
 */

const BASE_URL = (process.env.BASE_URL || "http://127.0.0.1:8080").replace(/\/$/, "");
const MANAGEMENT_URL = (process.env.MANAGEMENT_URL || "http://127.0.0.1:8081").replace(/\/$/, "");
const WS_CONNECTIONS = Number.parseInt(process.env.WS_CONNECTIONS || "500", 10);
const DURATION_SECONDS = Number.parseInt(process.env.DURATION_SECONDS || "60", 10);
const SYMBOLS = (process.env.WS_SYMBOLS || "BTC/USD,EUR/USD,NVDA,XAU/USD")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const ORIGIN = process.env.WS_ORIGIN || "http://localhost:3000";
const CONCURRENCY_BATCH = Number.parseInt(process.env.CONNECT_BATCH_SIZE || "25", 10);
const USERS_TO_CREATE = Number.parseInt(process.env.LOAD_USERS || "100", 10);

const wsBaseUrl = BASE_URL.replace(/^http/, "ws");

async function registerOrLoginUser(index) {
  const email = `ws-smoke-${Date.now()}-${index}@kestrel.load`;
  const password = "SmokeTestPassword123!";
  const res = await fetch(`${BASE_URL}/api/v1/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email,
      password,
      fullName: `WS Smoke ${index}`,
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Failed to register load user ${index}: HTTP ${res.status} ${body}`);
  }
  const data = await res.json();
  return data.accessToken;
}

async function fetchWsTicket(accessToken) {
  const res = await fetch(`${BASE_URL}/api/v1/ws/ticket`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
  });
  if (!res.ok) {
    throw new Error(`Ticket request failed: HTTP ${res.status}`);
  }
  const data = await res.json();
  return data.ticket;
}

async function scrapeJvmMemoryMb() {
  try {
    const res = await fetch(`${MANAGEMENT_URL}/actuator/prometheus`);
    if (!res.ok) {
      return null;
    }
    const text = await res.text();
    let heapBytes = 0;
    let nonHeapBytes = 0;
    for (const line of text.split("\n")) {
      if (line.startsWith("jvm_memory_used_bytes{") && line.includes('area="heap"')) {
        const val = Number.parseFloat(line.trim().split(/\s+/).pop());
        if (Number.isFinite(val)) heapBytes += val;
      } else if (line.startsWith("jvm_memory_used_bytes{") && line.includes('area="nonheap"')) {
        const val = Number.parseFloat(line.trim().split(/\s+/).pop());
        if (Number.isFinite(val)) nonHeapBytes += val;
      }
    }
    return {
      heapMb: +(heapBytes / (1024 * 1024)).toFixed(1),
      nonHeapMb: +(nonHeapBytes / (1024 * 1024)).toFixed(1),
    };
  } catch {
    return null;
  }
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

async function main() {
  if (typeof WebSocket === "undefined") {
    console.error("Global WebSocket API not found. Run with Node.js 22+.");
    process.exit(1);
  }

  // Respect per-user WS connection cap (default 5) by spreading sockets across enough users
  const userCount = Math.max(1, Math.min(USERS_TO_CREATE, Math.ceil(WS_CONNECTIONS / 5)));
  console.log(
    `Preparing ${userCount} load-test users for ${WS_CONNECTIONS} WebSocket connections (${DURATION_SECONDS}s, symbols=${SYMBOLS.join(",")})...`
  );

  const memBefore = await scrapeJvmMemoryMb();
  const tokens = [];
  for (let i = 0; i < userCount; i++) {
    tokens.push(await registerOrLoginUser(i));
  }

  const sockets = [];
  const pingLatenciesMs = [];
  const pingSentAt = new Map();
  let openedCount = 0;
  let errorCount = 0;
  let closedEarlyCount = 0;
  let tickMessages = 0;
  let candleMessages = 0;
  let pongMessages = 0;
  let shuttingDown = false;

  const openOne = async (idx) => {
    const token = tokens[idx % tokens.length];
    const ticket = await fetchWsTicket(token);
    return new Promise((resolve) => {
      const ws = new WebSocket(`${wsBaseUrl}/ws/market?ticket=${encodeURIComponent(ticket)}`, {
        headers: { Origin: ORIGIN },
      });
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      ws.addEventListener("open", () => {
        openedCount++;
        ws.send(
          JSON.stringify({
            action: "subscribe",
            symbols: SYMBOLS,
            timeframes: ["1m"],
          })
        );
        done();
      });

      ws.addEventListener("message", (event) => {
        try {
          const msg = JSON.parse(String(event.data));
          if (msg.type === "tick") {
            tickMessages++;
          } else if (msg.type === "candle") {
            candleMessages++;
          } else if (msg.type === "pong") {
            pongMessages++;
            const started = pingSentAt.get(idx);
            if (started !== undefined) {
              pingLatenciesMs.push(Date.now() - started);
              pingSentAt.delete(idx);
            }
          }
        } catch {
          errorCount++;
        }
      });

      ws.addEventListener("error", () => {
        errorCount++;
        done();
      });

      ws.addEventListener("close", () => {
        if (!shuttingDown) {
          closedEarlyCount++;
        }
        done();
      });

      sockets.push({ idx, ws });
    });
  };

  const connectStart = Date.now();
  for (let i = 0; i < WS_CONNECTIONS; i += CONCURRENCY_BATCH) {
    const batch = [];
    for (let j = i; j < Math.min(WS_CONNECTIONS, i + CONCURRENCY_BATCH); j++) {
      batch.push(openOne(j));
    }
    await Promise.all(batch);
  }
  const connectMs = Date.now() - connectStart;
  console.log(`Connected ${openedCount}/${WS_CONNECTIONS} sockets in ${connectMs}ms. Streaming for ${DURATION_SECONDS}s...`);

  // Send periodic application pings every 5s to measure round-trip latency under load
  const pingInterval = setInterval(() => {
    const now = Date.now();
    for (const { idx, ws } of sockets) {
      if (ws.readyState === WebSocket.OPEN && !pingSentAt.has(idx)) {
        pingSentAt.set(idx, now);
        ws.send(JSON.stringify({ action: "ping" }));
      }
    }
  }, 5000);

  await new Promise((resolve) => setTimeout(resolve, DURATION_SECONDS * 1000));
  clearInterval(pingInterval);

  const memPeak = await scrapeJvmMemoryMb();
  shuttingDown = true;
  for (const { ws } of sockets) {
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      ws.close(1000, "load-smoke-done");
    }
  }

  pingLatenciesMs.sort((a, b) => a - b);
  const totalMessages = tickMessages + candleMessages + pongMessages;
  const msgsPerSec = +(totalMessages / Math.max(1, DURATION_SECONDS)).toFixed(1);

  console.log("\n=== Kestrel WebSocket Load Smoke Report ===");
  console.log(`Target connections : ${WS_CONNECTIONS}`);
  console.log(`Opened connections : ${openedCount}`);
  console.log(`Early disconnects  : ${closedEarlyCount}`);
  console.log(`Errors             : ${errorCount}`);
  console.log(`Tick frames        : ${tickMessages}`);
  console.log(`Candle frames      : ${candleMessages}`);
  console.log(`Pong frames        : ${pongMessages}`);
  console.log(`Throughput         : ${msgsPerSec} msg/s`);
  console.log(
    `Ping RTT (ms)      : p50=${percentile(pingLatenciesMs, 50)} p95=${percentile(pingLatenciesMs, 95)} p99=${percentile(pingLatenciesMs, 99)} max=${percentile(pingLatenciesMs, 100)}`
  );
  if (memBefore || memPeak) {
    console.log(`JVM Memory before  : ${JSON.stringify(memBefore)}`);
    console.log(`JVM Memory peak    : ${JSON.stringify(memPeak)}`);
  }

  if (openedCount < WS_CONNECTIONS * 0.95 || errorCount > WS_CONNECTIONS * 0.05) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

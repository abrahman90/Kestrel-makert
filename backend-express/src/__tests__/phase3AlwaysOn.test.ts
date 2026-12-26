import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeEmailRetryDelaySec,
  evaluateAlertAgainstMissedCandles,
  processDueEmailRetries,
  QueuedEmailRow,
} from '../services/marketData/alertEngine.js';
import { isCorsOriginAllowed } from '../config.js';

describe('Phase 3: Always-on restart catch-up, PostgreSQL email retries, and strict CORS', () => {
  it('restart catch-up uses ONLY real candles from AFTER the alert was created', () => {
    const createdAtSec = 1_760_100_000;

    // 1. Pre-creation candle crossed target (1.0800), post-creation real candles stayed below -> MUST NOT trigger
    const preOnly = evaluateAlertAgainstMissedCandles(
      {
        symbol: 'EUR/USD',
        condition: 'Crossing Up',
        targetPrice: 1.08,
        lastPrice: 1.075,
        createdAtSec,
      },
      [
        {
          time: createdAtSec - 60, // BEFORE alert creation
          open: 1.074,
          high: 1.085,
          low: 1.073,
          close: 1.076,
          volume: 100,
          dataSource: 'biquote',
        },
        {
          time: createdAtSec + 60, // AFTER alert creation, stays below 1.08
          open: 1.075,
          high: 1.079,
          low: 1.074,
          close: 1.078,
          volume: 90,
          dataSource: 'biquote',
        },
      ],
      'live'
    );
    assert.equal(preOnly.matched, false);
    assert.equal(preOnly.evaluatedBars, 1);
    assert.equal(preOnly.latestObservedClose, 1.078);

    // 2. Simulated post-creation candle crossed target -> MUST NOT trigger in live mode
    const simOnly = evaluateAlertAgainstMissedCandles(
      {
        symbol: 'EUR/USD',
        condition: 'Crossing Up',
        targetPrice: 1.08,
        lastPrice: 1.075,
        createdAtSec,
      },
      [
        {
          time: createdAtSec + 60,
          open: 1.075,
          high: 1.09,
          low: 1.075,
          close: 1.088,
          volume: 100,
          dataSource: 'simulated',
        },
      ],
      'live'
    );
    assert.equal(simOnly.matched, false);
    assert.equal(simOnly.evaluatedBars, 0);

    // 3. Real post-creation candle crossed target while server was restarting -> MUST trigger
    const missedUp = evaluateAlertAgainstMissedCandles(
      {
        symbol: 'BTC/USD',
        condition: 'Crossing Up',
        targetPrice: 95_000,
        lastPrice: 94_500,
        createdAtSec,
      },
      [
        {
          time: createdAtSec + 60,
          open: 94_600,
          high: 94_900,
          low: 94_400,
          close: 94_800,
          volume: 25,
          dataSource: 'binance',
        },
        {
          time: createdAtSec + 120,
          open: 94_800,
          high: 95_320,
          low: 94_750,
          close: 94_950, // pulled back below 95k before server came back, but high crossed 95k!
          volume: 42,
          dataSource: 'binance',
        },
      ],
      'live'
    );
    assert.equal(missedUp.matched, true);
    assert.equal(missedUp.triggeredPrice, 95_320);
    assert.equal(missedUp.candleTimeSec, createdAtSec + 120);

    // 4. Crossing Down on real post-creation candle
    const missedDown = evaluateAlertAgainstMissedCandles(
      {
        symbol: 'XAU/USD',
        condition: 'Crossing Down',
        targetPrice: 2650,
        lastPrice: 2660,
        createdAtSec,
      },
      [
        {
          time: createdAtSec + 60,
          open: 2658,
          high: 2661,
          low: 2647.5,
          close: 2652,
          volume: 80,
          dataSource: 'biquote',
        },
      ],
      'live'
    );
    assert.equal(missedDown.matched, true);
    assert.equal(missedDown.triggeredPrice, 2647.5);

    // 5. Hidden US stock in live mode -> never triggers
    const hiddenStock = evaluateAlertAgainstMissedCandles(
      {
        symbol: 'NVDA',
        condition: 'Greater Than',
        targetPrice: 130,
        lastPrice: 125,
        createdAtSec,
      },
      [
        {
          time: createdAtSec + 60,
          open: 135,
          high: 140,
          low: 134,
          close: 139,
          volume: 1000,
          dataSource: 'twelvedata',
        },
      ],
      'live'
    );
    assert.equal(hiddenStock.matched, false);
  });

  it('retries failed alert emails from PostgreSQL queue with backoff, stops at retry limit, and never sends duplicates', async () => {
    assert.deepEqual(
      [1, 2, 3, 4, 5].map(computeEmailRetryDelaySec),
      [30, 60, 180, 600, 1800]
    );

    interface SimNotifRow extends QueuedEmailRow {
      delivery_status: 'PENDING' | 'SENT' | 'FAILED' | 'SKIPPED';
      failure_reason: string | null;
      next_retry_at_sec: number | null;
      retry_claimed_at_sec: number | null;
      sent_at_sec: number | null;
    }

    const baseNowSec = 1_760_200_000;
    const rows: SimNotifRow[] = [
      {
        id: 'notif-recover',
        user_id: 'u1',
        alert_id: 'a1',
        recipient_email: 'trader@example.com',
        email_subject: 'Alert BTC/USD',
        email_text: 'BTC hit 95000',
        email_html: '<p>BTC hit 95000</p>',
        retry_count: 1,
        max_retries: 3,
        delivery_status: 'PENDING',
        failure_reason: 'ETIMEDOUT',
        next_retry_at_sec: baseNowSec,
        retry_claimed_at_sec: null,
        sent_at_sec: null,
      },
      {
        id: 'notif-exhaust',
        user_id: 'u2',
        alert_id: 'a2',
        recipient_email: 'exhaust@example.com',
        email_subject: 'Alert EUR/USD',
        email_text: 'EUR hit 1.08',
        email_html: '<p>EUR hit 1.08</p>',
        retry_count: 2,
        max_retries: 3,
        delivery_status: 'PENDING',
        failure_reason: '421 try again later',
        next_retry_at_sec: baseNowSec,
        retry_claimed_at_sec: null,
        sent_at_sec: null,
      },
      {
        id: 'notif-permanent',
        user_id: 'u3',
        alert_id: 'a3',
        recipient_email: 'bad@invalid.local',
        email_subject: 'Alert XAU/USD',
        email_text: 'XAU hit 2700',
        email_html: '<p>XAU hit 2700</p>',
        retry_count: 0,
        max_retries: 5,
        delivery_status: 'PENDING',
        failure_reason: null,
        next_retry_at_sec: baseNowSec,
        retry_claimed_at_sec: null,
        sent_at_sec: null,
      },
      {
        id: 'notif-already-claimed',
        user_id: 'u4',
        alert_id: 'a4',
        recipient_email: 'busy@example.com',
        email_subject: 'In-flight',
        email_text: 'In-flight',
        email_html: '<p>In-flight</p>',
        retry_count: 1,
        max_retries: 5,
        delivery_status: 'PENDING',
        failure_reason: null,
        next_retry_at_sec: baseNowSec - 10,
        retry_claimed_at_sec: baseNowSec - 10, // claimed 10s ago -> MUST NOT double-send
        sent_at_sec: null,
      },
    ];

    const mockQuery = async <T extends Record<string, unknown>>(sql: string, args: unknown[] = []) => {
      if (sql.includes('FOR UPDATE SKIP LOCKED')) {
        const [nowSec, staleCutoffSec] = args as [number, number];
        const due = rows.filter(
          (r) =>
            r.delivery_status === 'PENDING' &&
            r.next_retry_at_sec !== null &&
            r.next_retry_at_sec <= nowSec &&
            (r.retry_claimed_at_sec === null || r.retry_claimed_at_sec < staleCutoffSec)
        );
        for (const r of due) r.retry_claimed_at_sec = nowSec;
        return { rows: due.map((r) => ({ ...r }) as unknown as T), rowCount: due.length };
      }
      if (sql.includes("SET delivery_status = 'SENT'")) {
        const [sentAtSec, id] = args as [number, string];
        const row = rows.find((r) => r.id === id)!;
        row.delivery_status = 'SENT';
        row.failure_reason = null;
        row.next_retry_at_sec = null;
        row.retry_claimed_at_sec = null;
        row.sent_at_sec = sentAtSec;
        return { rows: [] as T[], rowCount: 1 };
      }
      if (sql.includes("SET delivery_status = 'PENDING'")) {
        const [retryCount, reason, nextRetrySec, id] = args as [number, string, number, string];
        const row = rows.find((r) => r.id === id)!;
        row.delivery_status = 'PENDING';
        row.retry_count = retryCount;
        row.failure_reason = reason;
        row.next_retry_at_sec = nextRetrySec;
        row.retry_claimed_at_sec = null;
        return { rows: [] as T[], rowCount: 1 };
      }
      if (sql.includes('SET delivery_status = $1')) {
        const [status, retryCount, reason, id] = args as [SimNotifRow['delivery_status'], number, string, string];
        const row = rows.find((r) => r.id === id)!;
        row.delivery_status = status;
        row.retry_count = retryCount;
        row.failure_reason = reason;
        row.next_retry_at_sec = null;
        row.retry_claimed_at_sec = null;
        return { rows: [] as T[], rowCount: 1 };
      }
      return { rows: [] as T[], rowCount: 0 };
    };

    const sendCallsByRecipient = new Map<string, number>();
    let recoverFailOnce = true;
    const mockSend = async (params: { to: string }) => {
      sendCallsByRecipient.set(params.to, (sendCallsByRecipient.get(params.to) ?? 0) + 1);
      if (params.to === 'trader@example.com') {
        if (recoverFailOnce) {
          recoverFailOnce = false;
          return { status: 'FAILED' as const, permanent: false, failureReason: 'SMTP 421 temporary busy' };
        }
        return { status: 'SENT' as const };
      }
      if (params.to === 'exhaust@example.com') {
        return { status: 'FAILED' as const, permanent: false, failureReason: 'ECONNRESET' };
      }
      if (params.to === 'bad@invalid.local') {
        return { status: 'FAILED' as const, permanent: true, failureReason: '550 User unknown' };
      }
      return { status: 'SENT' as const };
    };

    // Pass 1 at baseNowSec:
    // - notif-recover fails transiently -> rescheduled (retry_count=2, next_retry_at = +60s)
    // - notif-exhaust hits max_retries (3/3) -> final FAILED
    // - notif-permanent fails permanently -> immediate final FAILED
    // - notif-already-claimed is skipped (no duplicate send!)
    const pass1 = await processDueEmailRetries(mockQuery, mockSend, baseNowSec * 1000);
    assert.equal(pass1.claimed, 3);
    assert.equal(pass1.sent, 0);
    assert.equal(pass1.rescheduled, 1);
    assert.equal(pass1.failedFinal, 2);
    assert.equal(sendCallsByRecipient.get('busy@example.com'), undefined);

    const recoverRow = rows.find((r) => r.id === 'notif-recover')!;
    assert.equal(recoverRow.delivery_status, 'PENDING');
    assert.equal(recoverRow.retry_count, 2);
    assert.equal(recoverRow.next_retry_at_sec, baseNowSec + 60);

    const exhaustRow = rows.find((r) => r.id === 'notif-exhaust')!;
    assert.equal(exhaustRow.delivery_status, 'FAILED');
    assert.equal(exhaustRow.next_retry_at_sec, null);
    assert.match(exhaustRow.failure_reason || '', /Max retries \(3\) exceeded/);

    const permRow = rows.find((r) => r.id === 'notif-permanent')!;
    assert.equal(permRow.delivery_status, 'FAILED');
    assert.equal(permRow.next_retry_at_sec, null);

    // Pass 2 at +30s (before backoff elapsed): 0 claimed, 0 sent
    const pass2 = await processDueEmailRetries(mockQuery, mockSend, (baseNowSec + 30) * 1000);
    assert.equal(pass2.claimed, 0);

    // Pass 3 at +65s (backoff elapsed): notif-recover succeeds and transitions to SENT
    const pass3 = await processDueEmailRetries(mockQuery, mockSend, (baseNowSec + 65) * 1000);
    assert.equal(pass3.claimed, 1);
    assert.equal(pass3.sent, 1);
    assert.equal(recoverRow.delivery_status, 'SENT');
    assert.equal(recoverRow.next_retry_at_sec, null);

    // Pass 4 at +300s: SENT and FAILED rows are NEVER retried again (zero duplicate sends!)
    const pass4 = await processDueEmailRetries(mockQuery, mockSend, (baseNowSec + 300) * 1000);
    assert.equal(pass4.claimed, 1); // only notif-already-claimed whose 120s stale lease expired
    assert.equal(sendCallsByRecipient.get('trader@example.com'), 2); // 1 failed + 1 succeeded, never 3!
    assert.equal(sendCallsByRecipient.get('exhaust@example.com'), 1); // stopped at retry limit
    assert.equal(sendCallsByRecipient.get('bad@invalid.local'), 1); // permanent failure never retried
  });

  it('enforces strict exact-origin CORS and rejects wildcard patterns', () => {
    const allowed = ['https://kestrel-beta-five.vercel.app', 'https://*.vercel.app', '*'];
    assert.equal(isCorsOriginAllowed('https://kestrel-beta-five.vercel.app', allowed), true);
    assert.equal(isCorsOriginAllowed('https://kestrel-beta-five.vercel.app/', allowed), true);
    assert.equal(isCorsOriginAllowed('https://attacker-preview.vercel.app', allowed), false);
    assert.equal(isCorsOriginAllowed('https://evil.example.com', allowed), false);
  });
});

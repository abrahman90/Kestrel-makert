import { config } from '../config.js';

export interface CapturedErrorEntry {
  id: string;
  at: string;
  source: string;
  message: string;
  statusCode?: number;
  path?: string;
}

const MAX_RECENT_ERRORS = 50;

/**
 * Strips credentials, JWTs, API keys, and query secrets before recording or forwarding errors.
 */
export function sanitizeErrorText(raw: string): string {
  return raw
    .replace(/postgres(ql)?:\/\/[^@\s]+@/gi, 'postgresql://***@')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer ***')
    .replace(/(apikey|api_key|token|secret|password)=[^&\s]+/gi, '$1=***')
    .slice(0, 500);
}

class ServerErrorTracker {
  private recent: CapturedErrorEntry[] = [];
  private totalCaptured = 0;
  private lastErrorAt: string | null = null;
  private seq = 0;

  capture(
    err: unknown,
    context: { source: string; statusCode?: number; path?: string }
  ): CapturedErrorEntry {
    const rawMsg =
      err instanceof Error
        ? `${err.name}: ${err.message}`
        : typeof err === 'string'
        ? err
        : 'Unknown server error';
    const entry: CapturedErrorEntry = {
      id: `err_${Date.now()}_${++this.seq}`,
      at: new Date().toISOString(),
      source: context.source,
      message: sanitizeErrorText(rawMsg),
      ...(context.statusCode !== undefined ? { statusCode: context.statusCode } : {}),
      ...(context.path ? { path: context.path } : {}),
    };

    this.totalCaptured += 1;
    this.lastErrorAt = entry.at;
    this.recent.push(entry);
    if (this.recent.length > MAX_RECENT_ERRORS) {
      this.recent.shift();
    }

    // Structured JSON log line (ingested cleanly by Vercel, Render, Railway, Datadog, Grafana)
    console.error(
      JSON.stringify({
        level: 'error',
        service: 'kestrel-backend-express',
        env: config.nodeEnv,
        ...entry,
      })
    );

    const webhookUrl = (process.env.ERROR_WEBHOOK_URL || '').trim();
    if (webhookUrl) {
      void this.forwardWebhook(webhookUrl, entry);
    }

    return entry;
  }

  private async forwardWebhook(url: string, entry: CapturedErrorEntry): Promise<void> {
    try {
      await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: `[Kestrel ${config.nodeEnv}] ${entry.source}: ${entry.message}`,
          service: 'kestrel-backend-express',
          env: config.nodeEnv,
          ...entry,
        }),
        signal: AbortSignal.timeout(4_000),
      });
    } catch {
      // Never let error forwarding crash or block the request path
    }
  }

  getSummary(): {
    totalCaptured: number;
    recentCount: number;
    lastErrorAt: string | null;
    webhookConfigured: boolean;
  } {
    return {
      totalCaptured: this.totalCaptured,
      recentCount: this.recent.length,
      lastErrorAt: this.lastErrorAt,
      webhookConfigured: Boolean((process.env.ERROR_WEBHOOK_URL || '').trim()),
    };
  }

  getRecent(limit = 20): CapturedErrorEntry[] {
    return this.recent.slice(-Math.max(1, Math.min(limit, MAX_RECENT_ERRORS)));
  }

  resetForTests(): void {
    this.recent = [];
    this.totalCaptured = 0;
    this.lastErrorAt = null;
  }
}

export const errorTracker = new ServerErrorTracker();

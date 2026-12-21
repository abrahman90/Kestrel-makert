import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';

export const WEBHOOK_SIGNATURE_HEADER = 'X-Kestrel-Signature';
export const WEBHOOK_TIMESTAMP_HEADER = 'X-Kestrel-Timestamp';

/**
 * Computes HMAC-SHA256 webhook signature identical to Java WebhookSigner:
 * signed input: "<epochSeconds>.<rawJsonBody>"
 * header value: "sha256=<64-lowercase-hex-chars>"
 */
export function signWebhookPayload(
  secret: string,
  timestampEpochSeconds: number,
  rawBody: string
): string {
  if (!secret || !secret.trim()) {
    throw new Error('Webhook signing secret must not be blank');
  }
  const signedInput = `${timestampEpochSeconds}.${rawBody || ''}`;
  const hex = crypto.createHmac('sha256', secret).update(signedInput, 'utf8').digest('hex');
  return `sha256=${hex}`;
}

export function verifyWebhookSignature(
  secret: string,
  timestampEpochSeconds: number,
  rawBody: string,
  providedHeader: string
): boolean {
  if (!secret || !providedHeader || !providedHeader.startsWith('sha256=')) {
    return false;
  }
  const expected = signWebhookPayload(secret, timestampEpochSeconds, rawBody);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(providedHeader, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Checks whether an IPv4 or IPv6 address belongs to a private, loopback, link-local,
 * carrier-grade NAT, or cloud-metadata range (SSRF protection).
 */
export function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true; // 0.0.0.0/8, 10.0.0.0/8, 127.0.0.0/8
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 (AWS/GCP metadata)
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
    if (a >= 224) return true; // multicast / reserved
    return false;
  }

  if (net.isIPv6(clean)) {
    if (clean === '::' || clean === '::1') return true;
    if (clean.startsWith('fc') || clean.startsWith('fd')) return true; // Unique local fc00::/7
    if (clean.startsWith('fe8') || clean.startsWith('fe9') || clean.startsWith('fea') || clean.startsWith('feb')) {
      return true; // Link-local fe80::/10
    }
    if (clean.startsWith('::ffff:')) {
      return isPrivateOrReservedIp(clean.slice('::ffff:'.length));
    }
    return false;
  }

  return true;
}

/**
 * Validates that a webhook URL uses http(s), does not target localhost/internal hosts,
 * and resolves exclusively to public routable IPs.
 */
export async function assertSafeWebhookUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid webhook URL');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Webhook URL must use http or https');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Webhook URL must not embed credentials');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Webhook URL cannot target local or internal hosts');
  }

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('Webhook URL cannot target private or reserved IP ranges');
    }
    return parsed;
  }

  const resolved = await dns.lookup(host, { all: true });
  if (!resolved || resolved.length === 0) {
    throw new Error('Webhook hostname failed DNS resolution');
  }
  for (const rec of resolved) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error('Webhook hostname resolved to a private or reserved IP address');
    }
  }

  return parsed;
}

export interface WebhookDispatchOutcome {
  status: 'SENT' | 'FAILED' | 'SKIPPED';
  failureReason?: string;
}

/**
 * Delivers an HMAC-SHA256 signed alert webhook with SSRF checks, disabled redirects,
 * strict timeout, and bounded retries with exponential backoff.
 * Never logs webhook URLs or signing secrets.
 */
export async function dispatchWebhookWithRetry(params: {
  webhookUrl: string;
  webhookSecret: string;
  payload: Record<string, unknown>;
  maxAttempts?: number;
  timeoutMs?: number;
}): Promise<WebhookDispatchOutcome> {
  const url = params.webhookUrl?.trim();
  if (!url) {
    return { status: 'SKIPPED', failureReason: 'Webhook URL is not configured' };
  }

  try {
    await assertSafeWebhookUrl(url);
  } catch (err) {
    return {
      status: 'FAILED',
      failureReason: err instanceof Error ? err.message : 'Blocked by SSRF policy',
    };
  }

  const rawBody = JSON.stringify(params.payload);
  const maxAttempts = params.maxAttempts ?? 3;
  const timeoutMs = params.timeoutMs ?? 5_000;
  let lastError = 'Webhook delivery failed';

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const ts = Math.floor(Date.now() / 1000);
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'User-Agent': 'Kestrel-Alert-Webhook/1.0',
        [WEBHOOK_TIMESTAMP_HEADER]: String(ts),
      };
      if (params.webhookSecret && params.webhookSecret.trim()) {
        headers[WEBHOOK_SIGNATURE_HEADER] = signWebhookPayload(params.webhookSecret, ts, rawBody);
      }

      const resp = await fetch(url, {
        method: 'POST',
        headers,
        body: rawBody,
        redirect: 'error', // Prevent redirect pivoting to internal hosts
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (resp.ok) {
        return { status: 'SENT' };
      }

      lastError = `Webhook returned HTTP ${resp.status}`;
      // Do not retry client 4xx errors (except 429 rate limits)
      if (resp.status >= 400 && resp.status < 500 && resp.status !== 429) {
        return { status: 'FAILED', failureReason: lastError };
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Webhook request failed';
    }

    if (attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt - 1)));
    }
  }

  return { status: 'FAILED', failureReason: lastError };
}

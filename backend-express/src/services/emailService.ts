import nodemailer, { Transporter } from 'nodemailer';
import { config } from '../config.js';

let cachedTransporter: Transporter | null = null;

function getTransporter(): Transporter | null {
  if (!config.smtp.enabled || !config.smtp.host) return null;
  if (!cachedTransporter) {
    cachedTransporter = nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.secure,
      requireTLS: config.smtp.port === 587,
      connectionTimeout: 8_000,
      greetingTimeout: 8_000,
      socketTimeout: 10_000,
      auth: config.smtp.user
        ? { user: config.smtp.user, pass: config.smtp.pass }
        : undefined,
    });
  }
  return cachedTransporter;
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function isSmtpConfigured(): boolean {
  return Boolean(config.smtp.enabled && config.smtp.host);
}

export interface EmailSendOutcome {
  status: 'SENT' | 'SKIPPED' | 'FAILED';
  failureReason?: string;
  permanent?: boolean;
}

function isInvalidEmailFormat(email: string): boolean {
  return !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

/**
 * Sends an email via SMTP with bounded transient retries (never retries invalid addresses).
 */
export async function sendEmailWithRetry(params: {
  to: string;
  subject: string;
  text: string;
  html: string;
  maxAttempts?: number;
}): Promise<EmailSendOutcome> {
  if (isInvalidEmailFormat(params.to)) {
    return { status: 'FAILED', permanent: true, failureReason: 'Invalid recipient email address' };
  }
  if (/\.local$/i.test(params.to.trim())) {
    return {
      status: 'FAILED',
      permanent: true,
      failureReason: `Recipient "${params.to}" uses a non-deliverable .local address. Sign in with a real email account.`,
    };
  }

  const transporter = getTransporter();
  if (!transporter) {
    return { status: 'SKIPPED', permanent: true, failureReason: 'SMTP_HOST is not configured' };
  }

  const maxAttempts = params.maxAttempts ?? 3;
  let lastErr = 'SMTP delivery failed';

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await transporter.sendMail({
        from: config.smtp.from,
        to: params.to,
        subject: params.subject,
        text: params.text,
        html: params.html,
      });
      return { status: 'SENT' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      lastErr = msg;
      console.error('[smtp] Delivery attempt failed:', {
        to: params.to,
        attempt,
        maxAttempts,
        error: msg,
      });
      // Do not retry permanent 5xx recipient rejections or SMTP authentication errors
      if (/535|534|550|551|553|EAUTH|invalid login|username and password not accepted|rejected/i.test(msg)) {
        return { status: 'FAILED', permanent: true, failureReason: msg };
      }
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt - 1)));
      }
    }
  }

  return { status: 'FAILED', permanent: false, failureReason: lastErr };
}

export function buildAlertEmailHtml(params: {
  symbol: string;
  condition: string;
  targetPrice: number;
  triggeredPrice: number;
  triggeredAtFormatted: string;
}): { subject: string; text: string; html: string } {
  const sym = escapeHtml(params.symbol);
  const cond = escapeHtml(params.condition);
  const target = escapeHtml(String(params.targetPrice));
  const actual = escapeHtml(String(params.triggeredPrice));
  const when = escapeHtml(params.triggeredAtFormatted);
  const chartUrl = `${config.appPublicUrl}/chart?screen=charts&symbol=${encodeURIComponent(params.symbol)}`;

  const subject = `Kestrel Alert: ${params.symbol} ${params.condition} ${params.targetPrice}`;
  const text = `${params.symbol} triggered (${params.condition} ${params.targetPrice}) at ${params.triggeredPrice} on ${params.triggeredAtFormatted}. Open chart: ${chartUrl}`;
  const html = `
    <div style="font-family:Inter,Arial,sans-serif;background:#0e1117;color:#f1f5f9;padding:24px;border-radius:8px;max-width:520px;">
      <h2 style="margin:0 0 12px;color:#60a5fa;font-size:18px;">Kestrel Price Alert Triggered</h2>
      <p style="margin:0 0 16px;font-size:14px;color:#cbd5e1;">
        <strong>${sym}</strong> met condition <strong>${cond} ${target}</strong>
      </p>
      <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:18px;">
        <tr><td style="padding:6px 0;color:#94a3b8;">Symbol</td><td style="text-align:right;font-weight:600;">${sym}</td></tr>
        <tr><td style="padding:6px 0;color:#94a3b8;">Trigger Price</td><td style="text-align:right;font-weight:600;">${actual}</td></tr>
        <tr><td style="padding:6px 0;color:#94a3b8;">Time</td><td style="text-align:right;">${when}</td></tr>
      </table>
      <a href="${escapeHtml(chartUrl)}" style="display:inline-block;background:#2962ff;color:#ffffff;text-decoration:none;padding:10px 16px;border-radius:6px;font-weight:600;font-size:13px;">
        Open ${sym} Chart
      </a>
    </div>
  `.trim();

  return { subject, text, html };
}

import dotenv from 'dotenv';

dotenv.config();

function envStr(key: string, fallback = ''): string {
  const v = process.env[key];
  if (v === undefined) return fallback;
  const trimmed = v.trim();
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function envInt(key: string, fallback: number): number {
  const raw = process.env[key];
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

function envBool(key: string, fallback: boolean): boolean {
  const raw = process.env[key];
  if (!raw) return fallback;
  return raw.trim().toLowerCase() === 'true';
}

const rawDatabaseUrl =
  envStr('DATABASE_URL', '') ||
  envStr('POSTGRES_URL', '') ||
  envStr('POSTGRES_URL_NON_POOLING', '') ||
  envStr('NEON_DATABASE_URL', '') ||
  'postgresql://kestrel:kestrel@localhost:5433/kestrel';

// Strip channel_binding query param which older pg/OpenSSL builds reject on Neon URLs
function sanitizePgUrl(raw: string): string {
  try {
    const u = new URL(raw);
    u.searchParams.delete('channel_binding');
    return u.toString();
  } catch {
    return raw;
  }
}

export const config = {
  port: envInt('PORT', 8080),
  nodeEnv: envStr('NODE_ENV', 'development'),
  isProd: envStr('NODE_ENV', 'development') === 'production',
  appPublicUrl: envStr('APP_PUBLIC_URL', 'http://localhost:3000').replace(/\/+$/, ''),
  corsAllowedOrigins: envStr(
    'CORS_ALLOWED_ORIGINS',
    process.env.VERCEL === '1'
      ? 'https://*.vercel.app,http://localhost:3000,http://localhost:5173'
      : 'http://localhost:3000,http://localhost:5173'
  )
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean),

  databaseUrl: sanitizePgUrl(rawDatabaseUrl),
  hasExternalDatabaseUrl: Boolean(
    envStr('DATABASE_URL', '') ||
      envStr('POSTGRES_URL', '') ||
      envStr('POSTGRES_URL_NON_POOLING', '') ||
      envStr('NEON_DATABASE_URL', '')
  ),
  dbSsl: (() => {
    const raw = process.env.DB_SSL;
    if (raw !== undefined && raw.trim() !== '') {
      return raw.trim().toLowerCase() === 'true';
    }
    return /neon\.tech|supabase|render\.com|railway\.app|vercel-storage|sslmode=require/i.test(
      rawDatabaseUrl
    );
  })(),
  dbPoolMax: envInt('DB_POOL_MAX', 10),

  jwtSecret: envStr('JWT_SECRET', 'dev-only-kestrel-express-secret-change-me-in-production'),
  jwtAccessTtlSec: envInt('JWT_ACCESS_TTL_SECONDS', 900),
  jwtRefreshTtlSec: envInt('JWT_REFRESH_TTL_SECONDS', 30 * 24 * 3600),
  googleClientId: envStr('GOOGLE_CLIENT_ID', ''),
  requireEmailVerification: envBool('REQUIRE_EMAIL_VERIFICATION', false),

  adminEmail: envStr('ADMIN_EMAIL', '') || envStr('ADMIN_BOOTSTRAP_EMAIL', ''),
  adminPassword: envStr('ADMIN_PASSWORD', '') || envStr('ADMIN_BOOTSTRAP_PASSWORD', ''),
  adminFullName: envStr('ADMIN_FULL_NAME', 'Kestrel Administrator'),

  plans: {
    freeMaxHistoryBars: envInt('FREE_MAX_HISTORY_BARS', 5000),
    proMaxHistoryBars: envInt('PRO_MAX_HISTORY_BARS', 25000),
  },

  marketData: {
    mode: envStr('MARKETDATA_PROVIDER', 'live').toLowerCase(),
    binanceEnabled: envBool('BINANCE_ENABLED', true),
    biquoteEnabled: envBool('BIQUOTE_ENABLED', true),
    biquoteBaseUrl: envStr('BIQUOTE_BASE_URL', 'https://biquote.io').replace(/\/$/, ''),
    biquotePollMs: envInt('BIQUOTE_POLL_MS', 3000),
    twelveDataApiKey: envStr('TWELVEDATA_API_KEY', ''),
    finnhubApiKey: envStr('FINNHUB_API_KEY', ''),
    alertMaxTickAgeSeconds: envInt('ALERT_MAX_TICK_AGE_SECONDS', 60),
    alertMaxEmailsPerHour: envInt('ALERT_MAX_EMAILS_PER_HOUR', 20),
  },

  smtp: (() => {
    const host = envStr('SMTP_HOST', '') || envStr('MAIL_HOST', '');
    const port = envInt('SMTP_PORT', envInt('MAIL_PORT', 587));
    const explicitSecure = process.env.SMTP_SECURE ?? process.env.MAIL_SMTP_SSL_ENABLE;
    const secure =
      port === 465
        ? true
        : port === 587
        ? false
        : explicitSecure !== undefined
        ? explicitSecure.trim().toLowerCase() === 'true'
        : false;
    const user = envStr('SMTP_USER', '') || envStr('MAIL_USERNAME', '');
    const rawPass = envStr('SMTP_PASS', '') || envStr('MAIL_PASSWORD', '');
    // Gmail App Passwords are often pasted with spaces ("abcd efgh ijkl mnop")
    const pass = /gmail\.com/i.test(host) ? rawPass.replace(/\s+/g, '') : rawPass;
    const from =
      envStr('SMTP_FROM', '') ||
      envStr('MAIL_FROM', '') ||
      user ||
      'Kestrel Alerts <no-reply@kestrel.local>';
    return {
      enabled: envStr('MAIL_ENABLED', 'true').toLowerCase() !== 'false',
      host,
      port,
      secure,
      user,
      pass,
      from,
    };
  })(),

  cronSecret: envStr('CRON_SECRET', ''),

  avatarStoragePath: envStr('AVATAR_STORAGE_PATH', './data/avatars'),
};

export function maxHistoryBarsForPlan(planTier?: string | null): number {
  return (planTier || 'FREE').toUpperCase() === 'PRO'
    ? config.plans.proMaxHistoryBars
    : config.plans.freeMaxHistoryBars;
}

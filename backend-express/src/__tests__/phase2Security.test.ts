import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextFunction, Request, Response } from 'express';
import {
  assertValidJwtSecret,
  config,
  MIN_JWT_SECRET_LENGTH,
  validateJwtSecret,
} from '../config.js';
import { HttpError } from '../middleware/errorHandler.js';
import { signAccessToken, verifyAccessToken } from '../middleware/auth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import {
  AUTH_RATE_LIMITS,
  authRouter,
  resetUserPasswordAndRevokeRefreshTokens,
  validateGoogleTokenClaims,
} from '../routes/auth.js';
import { assertValidCronSecret } from '../routes/alerts.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '..', '..');
const tsxBin = path.join(backendRoot, 'node_modules', '.bin', 'tsx');

describe('Phase 2: Security hardening', () => {
  it('1. validates JWT_SECRET strictly and refuses startup (including serverless) when missing, default, or < 32 chars', () => {
    assert.equal(MIN_JWT_SECRET_LENGTH, 32);
    assert.equal(validateJwtSecret('').valid, false);
    assert.equal(validateJwtSecret('   ').valid, false);
    assert.equal(validateJwtSecret('dev-only-kestrel-express-secret-change-me-in-production').valid, false);
    assert.equal(validateJwtSecret('change_me_very_long_placeholder_secret_12345').valid, false);
    assert.equal(validateJwtSecret('a'.repeat(40)).valid, false);
    assert.equal(validateJwtSecret('Ab1!'.repeat(7) + 'xyz').valid, false); // 31 chars

    assert.throws(() => assertValidJwtSecret(''), /Startup refused/);
    assert.throws(() => assertValidJwtSecret('short-secret'), /at least 32 characters/);

    const strong = 'KestrelProdSecret_9f8e7d6c5b4a3210_random_entropy';
    assert.equal(validateJwtSecret(strong).valid, true);
    assert.doesNotThrow(() => assertValidJwtSecret(strong));

    // Real serverless boot test (VERCEL=1 importing src/app.ts) with missing/short/default JWT_SECRET
    // Pass DOTENV_CONFIG_PATH=/dev/null so local .env does not mask the missing secret test
    for (const badSecret of ['', 'dev-only-kestrel-secret-0123456789abcdef', 'too-short-secret-123']) {
      let failed = false;
      let stderrText = '';
      try {
        execFileSync(
          tsxBin,
          ['-e', "import('./src/app.ts').then(() => process.exit(0))"],
          {
            cwd: backendRoot,
            env: {
              ...process.env,
              VERCEL: '1',
              JWT_SECRET: badSecret,
              DOTENV_CONFIG_PATH: '/dev/null',
            },
            stdio: 'pipe',
            timeout: 15_000,
          }
        );
      } catch (err) {
        failed = true;
        const e = err as { stderr?: Buffer; stdout?: Buffer };
        stderrText = `${e.stderr?.toString() || ''}${e.stdout?.toString() || ''}`;
      }
      assert.equal(failed, true, `serverless startup must refuse bad JWT_SECRET="${badSecret}"`);
      assert.match(stderrText, /Startup refused|Invalid JWT_SECRET/i);
    }
  });

  it('2. attaches rate limiters to change-email, registration/verify, email-code/verify, reset-password, and generous refresh', () => {
    const routerStack = (
      authRouter as unknown as {
        stack: Array<{ route?: { path: string; stack: unknown[] } }>;
      }
    ).stack;

    const requiredProtectedPaths = [
      '/registration/change-email',
      '/registration/verify',
      '/email-code/verify',
      '/reset-password',
      '/refresh',
    ];

    for (const p of requiredProtectedPaths) {
      const layer = routerStack.find((l) => l.route?.path === p);
      assert.ok(layer?.route, `route ${p} must exist`);
      assert.ok(
        layer!.route!.stack.length >= 2,
        `route ${p} must include rate-limiting middleware before its handler`
      );
    }

    // Refresh limit must stay generous for shared office/carrier NAT IPs
    assert.ok(AUTH_RATE_LIMITS.refresh.maxRequests >= 100);
    assert.ok(AUTH_RATE_LIMITS.changeEmail.maxRequests <= 10);

    // Exercise the actual middleware on change-email and refresh
    const runMiddleware = (
      mw: ReturnType<typeof rateLimit>,
      ip: string
    ): { err?: unknown; headers: Record<string, string> } => {
      const headers: Record<string, string> = {};
      let capturedErr: unknown;
      const req = { ip, socket: { remoteAddress: ip } } as unknown as Request;
      const res = {
        setHeader: (k: string, v: string) => {
          headers[k] = v;
        },
      } as unknown as Response;
      const next: NextFunction = (err?: unknown) => {
        capturedErr = err;
      };
      mw(req, res, next);
      return { err: capturedErr, headers };
    };

    const uniqueIp = `198.51.100.${Math.floor(Math.random() * 200) + 1}`;
    const changeEmailMw = rateLimit({
      ...AUTH_RATE_LIMITS.changeEmail,
      keyPrefix: `test-change-email-${Date.now()}`,
    });
    for (let i = 0; i < AUTH_RATE_LIMITS.changeEmail.maxRequests; i++) {
      const r = runMiddleware(changeEmailMw, uniqueIp);
      assert.equal(r.err, undefined);
    }
    const blocked = runMiddleware(changeEmailMw, uniqueIp);
    assert.ok(blocked.err instanceof HttpError);
    assert.equal((blocked.err as HttpError).status, 429);
    assert.ok(blocked.headers['Retry-After']);

    const refreshMw = rateLimit({
      ...AUTH_RATE_LIMITS.refresh,
      keyPrefix: `test-refresh-${Date.now()}`,
    });
    for (let i = 0; i < AUTH_RATE_LIMITS.refresh.maxRequests; i++) {
      const r = runMiddleware(refreshMw, uniqueIp);
      assert.equal(r.err, undefined);
    }
    const blockedRefresh = runMiddleware(refreshMw, uniqueIp);
    assert.ok(blockedRefresh.err instanceof HttpError);
    assert.equal((blockedRefresh.err as HttpError).status, 429);
  });

  it('3. requires GOOGLE_CLIENT_ID, always enforces aud and email_verified, while other logins work without GOOGLE_CLIENT_ID', () => {
    const validClientId = '1234567890-abc.apps.googleusercontent.com';

    // Missing GOOGLE_CLIENT_ID -> 503
    assert.throws(
      () =>
        validateGoogleTokenClaims(
          { email: 'u@example.com', email_verified: true, aud: validClientId },
          ''
        ),
      (err: unknown) => err instanceof HttpError && err.status === 503 && err.code === 'GOOGLE_AUTH_NOT_CONFIGURED'
    );

    // Missing aud -> 401
    assert.throws(
      () =>
        validateGoogleTokenClaims(
          { email: 'u@example.com', email_verified: true },
          validClientId
        ),
      (err: unknown) => err instanceof HttpError && err.status === 401 && err.code === 'GOOGLE_AUDIENCE_MISMATCH'
    );

    // Wrong aud -> 401
    assert.throws(
      () =>
        validateGoogleTokenClaims(
          { email: 'u@example.com', email_verified: true, aud: 'other-client.apps.googleusercontent.com' },
          validClientId
        ),
      (err: unknown) => err instanceof HttpError && err.status === 401 && err.code === 'GOOGLE_AUDIENCE_MISMATCH'
    );

    // Unverified email (false, 'false', or missing) -> 401
    for (const unverified of [false, 'false', undefined]) {
      assert.throws(
        () =>
          validateGoogleTokenClaims(
            { email: 'u@example.com', email_verified: unverified, aud: validClientId },
            validClientId
          ),
        (err: unknown) => err instanceof HttpError && err.status === 401 && err.code === 'GOOGLE_EMAIL_UNVERIFIED'
      );
    }

    // Valid token -> accepted
    const ok = validateGoogleTokenClaims(
      { email: 'Trader@Example.com', email_verified: 'true', aud: validClientId, name: 'Trader' },
      validClientId
    );
    assert.equal(ok.email, 'trader@example.com');

    // Non-Google login tokens continue working when GOOGLE_CLIENT_ID is unset
    const prevGoogle = config.googleClientId;
    const prevJwt = config.jwtSecret;
    config.googleClientId = '';
    config.jwtSecret = 'KestrelUnitSecret_0123456789abcdef_strong';
    try {
      const token = signAccessToken({
        userId: 'u-local',
        email: 'local@example.com',
        role: 'USER',
        planTier: 'FREE',
      });
      const claims = verifyAccessToken(token);
      assert.equal(claims.userId, 'u-local');
    } finally {
      config.googleClientId = prevGoogle;
      config.jwtSecret = prevJwt;
    }
  });

  it('4. revokes all active refresh tokens for the user after a password reset without affecting other users', async () => {
    const users = [
      { id: 'user-target', email: 'alice@example.com', password_hash: 'old-hash' },
      { id: 'user-other', email: 'bob@example.com', password_hash: 'bob-hash' },
    ];
    const refreshTokens = [
      { id: 'rt-1', user_id: 'user-target', revoked: false },
      { id: 'rt-2', user_id: 'user-target', revoked: false },
      { id: 'rt-3', user_id: 'user-target', revoked: true },
      { id: 'rt-bob', user_id: 'user-other', revoked: false },
    ];

    const mockQuery = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => {
      if (sql.includes('UPDATE users SET password_hash')) {
        const [newHash, email] = args as [string, string];
        const u = users.find((x) => x.email === email);
        if (!u) return { rows: [] as T[], rowCount: 0 };
        u.password_hash = newHash;
        return { rows: [{ id: u.id } as unknown as T], rowCount: 1 };
      }
      if (sql.includes('UPDATE refresh_tokens SET revoked = TRUE')) {
        const [userId] = args as [string];
        let count = 0;
        for (const rt of refreshTokens) {
          if (rt.user_id === userId && !rt.revoked) {
            rt.revoked = true;
            count += 1;
          }
        }
        return { rows: [] as T[], rowCount: count };
      }
      return { rows: [] as T[], rowCount: 0 };
    };

    const res = await resetUserPasswordAndRevokeRefreshTokens(
      mockQuery,
      'alice@example.com',
      'new-bcrypt-hash'
    );
    assert.equal(res.userId, 'user-target');
    assert.equal(users[0].password_hash, 'new-bcrypt-hash');
    assert.equal(
      refreshTokens.filter((t) => t.user_id === 'user-target').every((t) => t.revoked),
      true
    );
    assert.equal(refreshTokens.find((t) => t.id === 'rt-bob')?.revoked, false);
  });

  it('5. requires CRON_SECRET on the cron endpoint and rejects missing or mismatched secrets', () => {
    // Missing CRON_SECRET in server config -> 503 (never publicly open)
    assert.throws(
      () => assertValidCronSecret('', '', ''),
      (err: unknown) => err instanceof HttpError && err.status === 503 && err.code === 'CRON_NOT_CONFIGURED'
    );
    assert.throws(
      () => assertValidCronSecret('   ', 'Bearer anything', ''),
      (err: unknown) => err instanceof HttpError && err.status === 503
    );

    // Configured secret but missing/wrong caller secret -> 401
    assert.throws(
      () => assertValidCronSecret('cron-secret-value-123456', '', ''),
      (err: unknown) => err instanceof HttpError && err.status === 401
    );
    assert.throws(
      () => assertValidCronSecret('cron-secret-value-123456', 'Bearer wrong-secret', ''),
      (err: unknown) => err instanceof HttpError && err.status === 401
    );
    assert.throws(
      () => assertValidCronSecret('cron-secret-value-123456', '', 'wrong-secret'),
      (err: unknown) => err instanceof HttpError && err.status === 401
    );

    // Matching Bearer header or query param -> accepted
    assert.doesNotThrow(() =>
      assertValidCronSecret('cron-secret-value-123456', 'Bearer cron-secret-value-123456', '')
    );
    assert.doesNotThrow(() =>
      assertValidCronSecret('cron-secret-value-123456', '', 'cron-secret-value-123456')
    );
  });
});

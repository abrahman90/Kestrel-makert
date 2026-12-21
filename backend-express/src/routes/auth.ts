import crypto from 'node:crypto';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { query } from '../db/pool.js';
import { ensureDefaultWatchlist } from '../db/migrate.js';
import { config, maxHistoryBarsForPlan } from '../config.js';
import { signAccessToken } from '../middleware/auth.js';
import { asyncHandler, HttpError } from '../middleware/errorHandler.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { escapeHtml, sendEmailWithRetry } from '../services/emailService.js';

export const authRouter = Router();

interface DbUserRow {
  id: string;
  email: string;
  password_hash: string;
  full_name: string;
  role_title: string;
  role: string;
  enabled: boolean;
  email_verified: boolean;
  account_status: string;
  plan_tier: string;
  avatar_path: string | null;
  avatar_version: number;
  created_at: Date;
}

export function formatUserDto(u: DbUserRow) {
  return {
    id: u.id,
    email: u.email,
    fullName: u.full_name,
    roleTitle: u.role_title,
    role: u.role,
    createdAt: u.created_at instanceof Date ? u.created_at.toISOString() : String(u.created_at),
    avatarUrl: u.avatar_path ? `/api/v1/users/${u.id}/avatar?v=${u.avatar_version}` : null,
    avatarVersion: u.avatar_version,
    accountStatus: u.account_status,
    emailVerified: u.email_verified,
    planTier: u.plan_tier || 'FREE',
    maxHistoryBars: maxHistoryBarsForPlan(u.plan_tier),
  };
}

function sha256(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function generateSixDigitCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

async function issueSessionTokens(user: DbUserRow) {
  const accessToken = signAccessToken({
    userId: user.id,
    email: user.email,
    role: user.role,
    planTier: user.plan_tier || 'FREE',
  });
  const refreshToken = crypto.randomBytes(36).toString('base64url');
  const expiresAt = new Date(Date.now() + config.jwtRefreshTtlSec * 1000);
  await query(
    `INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
    [user.id, sha256(refreshToken), expiresAt]
  );
  return {
    accessToken,
    refreshToken,
    tokenType: 'Bearer',
    expiresIn: config.jwtAccessTtlSec,
    user: formatUserDto(user),
  };
}

async function createAndSendOtp(email: string, purpose: 'REGISTRATION' | 'EMAIL_LOGIN' | 'PASSWORD_RESET') {
  const code = generateSixDigitCode();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
  await query(
    `INSERT INTO auth_otp_codes (email, purpose, code_hash, expires_at) VALUES ($1, $2, $3, $4)`,
    [email, purpose, sha256(code), expiresAt]
  );
  const label =
    purpose === 'REGISTRATION'
      ? 'Verify your Kestrel account'
      : purpose === 'PASSWORD_RESET'
      ? 'Reset your Kestrel password'
      : 'Your Kestrel sign-in code';

  const outcome = await sendEmailWithRetry({
    to: email,
    subject: `${label}: ${code}`,
    text: `Your Kestrel verification code is ${code}. It expires in 10 minutes.`,
    html: `<p style="font-family:Arial,sans-serif">Your Kestrel code is <strong style="font-size:20px;letter-spacing:3px">${escapeHtml(code)}</strong>. It expires in 10 minutes.</p>`,
  });
  if (outcome.status === 'SKIPPED' && !config.isProd) {
    console.log(`[auth-otp] (${purpose}) ${email} -> code: ${code}`);
  }
  return code;
}

async function verifyOtpOrThrow(email: string, purpose: string, code: string) {
  const res = await query<{
    id: string;
    code_hash: string;
    attempts: number;
    expires_at: Date;
    consumed: boolean;
  }>(
    `SELECT id, code_hash, attempts, expires_at, consumed
     FROM auth_otp_codes
     WHERE email = $1 AND purpose = $2
     ORDER BY created_at DESC LIMIT 1`,
    [email, purpose]
  );
  const row = res.rows[0];
  if (!row || row.consumed || new Date() > new Date(row.expires_at)) {
    throw new HttpError(400, 'OTP_EXPIRED', 'Verification code is invalid or expired');
  }
  if (row.attempts >= 5) {
    throw new HttpError(429, 'OTP_LOCKED', 'Too many failed attempts; request a new code');
  }
  if (row.code_hash !== sha256(code.trim())) {
    await query('UPDATE auth_otp_codes SET attempts = attempts + 1 WHERE id = $1', [row.id]);
    throw new HttpError(400, 'OTP_INVALID', 'Invalid verification code');
  }
  await query('UPDATE auth_otp_codes SET consumed = TRUE WHERE id = $1', [row.id]);
}

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128),
  confirmPassword: z.string().optional(),
  fullName: z.string().min(1).max(120),
  roleTitle: z.string().max(120).optional(),
});

authRouter.post(
  '/register',
  rateLimit({ keyPrefix: 'auth-reg', maxRequests: 15, windowMs: 60_000 }),
  asyncHandler(async (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid registration fields');
    }
    const { password, confirmPassword, fullName, roleTitle } = parsed.data;
    if (confirmPassword !== undefined && confirmPassword !== password) {
      throw new HttpError(400, 'PASSWORD_MISMATCH', 'Passwords do not match');
    }
    const email = parsed.data.email.trim().toLowerCase();
    const existing = await query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0) {
      throw new HttpError(409, 'EMAIL_EXISTS', 'An account with this email already exists');
    }

    const hash = await bcrypt.hash(password, 10);
    const verified = !config.requireEmailVerification;
    const inserted = await query<DbUserRow>(
      `INSERT INTO users (email, password_hash, full_name, role_title, role, enabled, email_verified, account_status, plan_tier)
       VALUES ($1, $2, $3, $4, 'USER', TRUE, $5, $6, 'FREE')
       RETURNING *`,
      [email, hash, fullName.trim(), (roleTitle || 'Trader').trim(), verified, verified ? 'ACTIVE' : 'PENDING_VERIFICATION']
    );
    const user = inserted.rows[0];
    await query('INSERT INTO user_settings (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [user.id]);
    await ensureDefaultWatchlist(user.id);

    if (config.requireEmailVerification) {
      await createAndSendOtp(email, 'REGISTRATION');
      res.status(202).json({
        status: 'PENDING_VERIFICATION',
        email,
        message: 'Verification code sent to your email.',
        expiresInSeconds: 600,
        resendCooldownSeconds: 30,
      });
      return;
    }

    // Immediate activation when REQUIRE_EMAIL_VERIFICATION=false (also return compatible pending/auth shape)
    const tokens = await issueSessionTokens(user);
    res.status(201).json({
      ...tokens,
      status: 'ACTIVE',
      email,
      message: 'Account created and ready.',
      expiresInSeconds: 600,
      resendCooldownSeconds: 30,
    });
  })
);

authRouter.post(
  '/registration/verify',
  rateLimit({ keyPrefix: 'auth-verify', maxRequests: 20, windowMs: 60_000 }),
  asyncHandler(async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const code = String(req.body?.code || '').trim();
    if (!email || !code) throw new HttpError(400, 'VALIDATION_ERROR', 'Email and code are required');
    await verifyOtpOrThrow(email, 'REGISTRATION', code);
    const updated = await query<DbUserRow>(
      `UPDATE users SET email_verified = TRUE, account_status = 'ACTIVE', updated_at = NOW()
       WHERE email = $1 RETURNING *`,
      [email]
    );
    if (updated.rows.length === 0) throw new HttpError(404, 'USER_NOT_FOUND', 'User not found');
    res.json(await issueSessionTokens(updated.rows[0]));
  })
);

authRouter.post(
  '/registration/resend',
  rateLimit({ keyPrefix: 'auth-resend', maxRequests: 6, windowMs: 60_000 }),
  asyncHandler(async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!email) throw new HttpError(400, 'VALIDATION_ERROR', 'Email is required');
    await createAndSendOtp(email, 'REGISTRATION');
    res.json({
      sent: true,
      email,
      expiresInSeconds: 600,
      resendCooldownSeconds: 30,
      message: 'Verification code resent.',
    });
  })
);

authRouter.post(
  '/registration/change-email',
  asyncHandler(async (req, res) => {
    const currentEmail = String(req.body?.currentEmail || '').trim().toLowerCase();
    const newEmail = String(req.body?.newEmail || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const userRes = await query<DbUserRow>('SELECT * FROM users WHERE email = $1', [currentEmail]);
    const user = userRes.rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      throw new HttpError(401, 'INVALID_CREDENTIALS', 'Invalid credentials');
    }
    await query('UPDATE users SET email = $1, updated_at = NOW() WHERE id = $2', [newEmail, user.id]);
    await createAndSendOtp(newEmail, 'REGISTRATION');
    res.json({
      status: 'PENDING_VERIFICATION',
      email: newEmail,
      message: 'Verification code sent to new email.',
      expiresInSeconds: 600,
      resendCooldownSeconds: 30,
    });
  })
);

authRouter.post(
  '/login',
  rateLimit({ keyPrefix: 'auth-login', maxRequests: 20, windowMs: 60_000 }),
  asyncHandler(async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!email || !password) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Email and password are required');
    }
    const found = await query<DbUserRow>('SELECT * FROM users WHERE email = $1', [email]);
    const user = found.rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      throw new HttpError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }
    if (!user.enabled) {
      throw new HttpError(403, 'ACCOUNT_DISABLED', 'Account is disabled');
    }
    if (config.requireEmailVerification && !user.email_verified) {
      throw new HttpError(403, 'EMAIL_NOT_VERIFIED', 'Please verify your email before signing in');
    }
    await ensureDefaultWatchlist(user.id);
    res.json(await issueSessionTokens(user));
  })
);

authRouter.post(
  '/email-code/send',
  rateLimit({ keyPrefix: 'auth-email-code', maxRequests: 8, windowMs: 60_000 }),
  asyncHandler(async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!email) throw new HttpError(400, 'VALIDATION_ERROR', 'Email is required');
    const found = await query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email]);
    if (found.rows.length > 0) {
      await createAndSendOtp(email, 'EMAIL_LOGIN');
    }
    res.json({
      sent: true,
      email,
      expiresInSeconds: 600,
      resendCooldownSeconds: 30,
      message: 'If the account exists, a login code was sent.',
    });
  })
);

authRouter.post(
  '/email-code/verify',
  asyncHandler(async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const code = String(req.body?.code || '').trim();
    await verifyOtpOrThrow(email, 'EMAIL_LOGIN', code);
    const found = await query<DbUserRow>('SELECT * FROM users WHERE email = $1', [email]);
    const user = found.rows[0];
    if (!user || !user.enabled) throw new HttpError(401, 'UNAUTHORIZED', 'Account unavailable');
    res.json(await issueSessionTokens(user));
  })
);

authRouter.post(
  '/forgot-password',
  rateLimit({ keyPrefix: 'auth-forgot', maxRequests: 6, windowMs: 60_000 }),
  asyncHandler(async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!email) throw new HttpError(400, 'VALIDATION_ERROR', 'Email is required');
    const found = await query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email]);
    if (found.rows.length > 0) {
      await createAndSendOtp(email, 'PASSWORD_RESET');
    }
    res.json({
      sent: true,
      email,
      expiresInSeconds: 600,
      resendCooldownSeconds: 30,
      message: 'If the account exists, a reset code was sent.',
    });
  })
);

authRouter.post(
  '/reset-password',
  asyncHandler(async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const code = String(req.body?.code || '').trim();
    const newPassword = String(req.body?.newPassword || '');
    const confirmPassword = String(req.body?.confirmPassword || '');
    if (newPassword.length < 8) {
      throw new HttpError(400, 'WEAK_PASSWORD', 'Password must be at least 8 characters');
    }
    if (confirmPassword && confirmPassword !== newPassword) {
      throw new HttpError(400, 'PASSWORD_MISMATCH', 'Passwords do not match');
    }
    await verifyOtpOrThrow(email, 'PASSWORD_RESET', code);
    const hash = await bcrypt.hash(newPassword, 10);
    await query('UPDATE users SET password_hash = $1, updated_at = NOW() WHERE email = $2', [
      hash,
      email,
    ]);
    res.json({ reset: true, message: 'Password updated successfully.' });
  })
);

authRouter.post(
  '/google',
  rateLimit({ keyPrefix: 'auth-google', maxRequests: 20, windowMs: 60_000 }),
  asyncHandler(async (req, res) => {
    const idToken = String(req.body?.idToken || '').trim();
    if (!idToken) throw new HttpError(400, 'VALIDATION_ERROR', 'Missing Google idToken');

    const verifyRes = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`
    );
    if (!verifyRes.ok) {
      throw new HttpError(401, 'GOOGLE_TOKEN_INVALID', 'Invalid Google ID token');
    }
    const payload = (await verifyRes.json()) as {
      email?: string;
      email_verified?: string | boolean;
      name?: string;
      aud?: string;
    };
    if (!payload.email) {
      throw new HttpError(401, 'GOOGLE_TOKEN_INVALID', 'Google token missing email');
    }
    if (config.googleClientId && payload.aud && payload.aud !== config.googleClientId) {
      throw new HttpError(401, 'GOOGLE_AUDIENCE_MISMATCH', 'Google token audience mismatch');
    }

    const email = payload.email.toLowerCase();
    let userRes = await query<DbUserRow>('SELECT * FROM users WHERE email = $1', [email]);
    let user = userRes.rows[0];
    if (!user) {
      const randomPassHash = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10);
      const inserted = await query<DbUserRow>(
        `INSERT INTO users (email, password_hash, full_name, role_title, role, enabled, email_verified, account_status, plan_tier)
         VALUES ($1, $2, $3, 'Trader', 'USER', TRUE, TRUE, 'ACTIVE', 'FREE')
         RETURNING *`,
        [email, randomPassHash, payload.name || email.split('@')[0]]
      );
      user = inserted.rows[0];
      await query('INSERT INTO user_settings (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [user.id]);
      await ensureDefaultWatchlist(user.id);
    }
    if (!user.enabled) {
      throw new HttpError(403, 'ACCOUNT_DISABLED', 'Account is disabled');
    }
    res.json(await issueSessionTokens(user));
  })
);

authRouter.post(
  '/refresh',
  asyncHandler(async (req, res) => {
    const refreshToken = String(req.body?.refreshToken || '').trim();
    if (!refreshToken) throw new HttpError(400, 'VALIDATION_ERROR', 'Missing refreshToken');

    const hash = sha256(refreshToken);
    const tokRes = await query<{ id: string; user_id: string; expires_at: Date; revoked: boolean }>(
      'SELECT id, user_id, expires_at, revoked FROM refresh_tokens WHERE token_hash = $1',
      [hash]
    );
    const rec = tokRes.rows[0];
    if (!rec || rec.revoked || new Date() > new Date(rec.expires_at)) {
      throw new HttpError(401, 'REFRESH_INVALID', 'Refresh token invalid or expired');
    }
    await query('UPDATE refresh_tokens SET revoked = TRUE WHERE id = $1', [rec.id]);
    const userRes = await query<DbUserRow>('SELECT * FROM users WHERE id = $1', [rec.user_id]);
    const user = userRes.rows[0];
    if (!user || !user.enabled) {
      throw new HttpError(401, 'UNAUTHORIZED', 'Account unavailable');
    }
    res.json(await issueSessionTokens(user));
  })
);

authRouter.post(
  '/logout',
  asyncHandler(async (req, res) => {
    const refreshToken = String(req.body?.refreshToken || '').trim();
    if (refreshToken) {
      await query('UPDATE refresh_tokens SET revoked = TRUE WHERE token_hash = $1', [
        sha256(refreshToken),
      ]);
    }
    res.status(204).send();
  })
);

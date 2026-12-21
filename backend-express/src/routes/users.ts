import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { query } from '../db/pool.js';
import { config } from '../config.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler, HttpError } from '../middleware/errorHandler.js';
import { formatUserDto } from './auth.js';

export const usersRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
});

function detectImageMime(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

usersRouter.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const r = await query('SELECT * FROM users WHERE id = $1', [req.user!.userId]);
    if (r.rows.length === 0) throw new HttpError(404, 'USER_NOT_FOUND', 'User not found');
    res.json(formatUserDto(r.rows[0] as never));
  })
);

usersRouter.patch(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const fullName = typeof req.body?.fullName === 'string' ? req.body.fullName.trim() : undefined;
    const roleTitle = typeof req.body?.roleTitle === 'string' ? req.body.roleTitle.trim() : undefined;
    const r = await query(
      `UPDATE users
       SET full_name = COALESCE($1, full_name),
           role_title = COALESCE($2, role_title),
           updated_at = NOW()
       WHERE id = $3 RETURNING *`,
      [fullName ?? null, roleTitle ?? null, req.user!.userId]
    );
    if (r.rows.length === 0) throw new HttpError(404, 'USER_NOT_FOUND', 'User not found');
    res.json(formatUserDto(r.rows[0] as never));
  })
);

async function loadMergedSettings(userId: string) {
  await query('INSERT INTO user_settings (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [userId]);
  const r = await query<{
    email: string;
    full_name: string;
    role_title: string;
    theme: string;
    default_timeframe: string;
    timezone: string;
    notify_in_app: boolean;
    notify_email: boolean;
    notify_webhook: boolean;
    notify_sound: boolean;
    alert_sound_volume: number;
    webhook_url: string;
    webhook_secret: string;
    live_tick_simulation: boolean;
    chart_visual_json: Record<string, unknown>;
  }>(
    `SELECT u.email, u.full_name, u.role_title, s.*
     FROM users u
     JOIN user_settings s ON s.user_id = u.id
     WHERE u.id = $1`,
    [userId]
  );
  const row = r.rows[0];
  if (!row) throw new HttpError(404, 'USER_NOT_FOUND', 'User not found');

  const extras = (row.chart_visual_json || {}) as Record<string, unknown>;
  return {
    fullName: row.full_name,
    email: row.email,
    roleTitle: row.role_title,
    theme: row.theme === 'light' ? 'light' : 'dark',
    baseCurrency: typeof extras.baseCurrency === 'string' ? extras.baseCurrency : 'USD',
    defaultTimeframe: row.default_timeframe,
    timezone: row.timezone,
    confirmOrderTicket: typeof extras.confirmOrderTicket === 'boolean' ? extras.confirmOrderTicket : true,
    twoFactorEnabled: typeof extras.twoFactorEnabled === 'boolean' ? extras.twoFactorEnabled : false,
    sessionTimeoutMins: typeof extras.sessionTimeoutMins === 'number' ? extras.sessionTimeoutMins : 60,
    notifyInApp: row.notify_in_app,
    notifyEmail: row.notify_email,
    notifyWebhook: row.notify_webhook,
    notifySound: row.notify_sound,
    notifySoundVolume: row.alert_sound_volume,
    alertSoundVolume: row.alert_sound_volume,
    notifyEconomicHigh: typeof extras.notifyEconomicHigh === 'boolean' ? extras.notifyEconomicHigh : true,
    language: typeof extras.language === 'string' ? extras.language : 'English (US)',
    webhookUrl: row.webhook_url,
    webhookSecret: row.webhook_secret,
    liveTickSimulation: row.live_tick_simulation,
    connectedAccounts: [],
    ...extras,
  };
}

usersRouter.get(
  '/me/settings',
  requireAuth,
  asyncHandler(async (req, res) => {
    res.json(await loadMergedSettings(req.user!.userId));
  })
);

usersRouter.put(
  '/me/settings',
  requireAuth,
  asyncHandler(async (req, res) => {
    const b = (req.body || {}) as Record<string, unknown>;
    const userId = req.user!.userId;

    if (typeof b.fullName === 'string' || typeof b.roleTitle === 'string') {
      await query(
        `UPDATE users
         SET full_name = COALESCE($1, full_name),
             role_title = COALESCE($2, role_title),
             updated_at = NOW()
         WHERE id = $3`,
        [
          typeof b.fullName === 'string' ? b.fullName.trim() : null,
          typeof b.roleTitle === 'string' ? b.roleTitle.trim() : null,
          userId,
        ]
      );
    }

    const rawVol =
      typeof b.notifySoundVolume === 'number'
        ? b.notifySoundVolume
        : typeof b.alertSoundVolume === 'number'
          ? b.alertSoundVolume
          : null;
    const volume =
      rawVol !== null && Number.isFinite(rawVol)
        ? Math.max(0, Math.min(100, Math.round(rawVol)))
        : null;

    const extraPatch: Record<string, unknown> = {};
    if (typeof b.baseCurrency === 'string') extraPatch.baseCurrency = b.baseCurrency;
    if (typeof b.confirmOrderTicket === 'boolean') extraPatch.confirmOrderTicket = b.confirmOrderTicket;
    if (typeof b.twoFactorEnabled === 'boolean') extraPatch.twoFactorEnabled = b.twoFactorEnabled;
    if (typeof b.sessionTimeoutMins === 'number' && Number.isFinite(b.sessionTimeoutMins)) {
      extraPatch.sessionTimeoutMins = Math.max(5, Math.min(1440, Math.round(b.sessionTimeoutMins)));
    }
    if (typeof b.notifyEconomicHigh === 'boolean') extraPatch.notifyEconomicHigh = b.notifyEconomicHigh;
    if (typeof b.language === 'string') extraPatch.language = b.language;

    await query(
      `INSERT INTO user_settings (user_id) VALUES ($1) ON CONFLICT DO NOTHING`,
      [userId]
    );
    await query(
      `UPDATE user_settings
       SET theme = COALESCE($1, theme),
           default_timeframe = COALESCE($2, default_timeframe),
           timezone = COALESCE($3, timezone),
           notify_in_app = COALESCE($4, notify_in_app),
           notify_email = COALESCE($5, notify_email),
           notify_webhook = COALESCE($6, notify_webhook),
           notify_sound = COALESCE($7, notify_sound),
           alert_sound_volume = COALESCE($8, alert_sound_volume),
           webhook_url = COALESCE($9, webhook_url),
           live_tick_simulation = COALESCE($10, live_tick_simulation),
           chart_visual_json = chart_visual_json || $11::jsonb,
           updated_at = NOW()
       WHERE user_id = $12`,
      [
        typeof b.theme === 'string' ? b.theme : null,
        typeof b.defaultTimeframe === 'string' ? b.defaultTimeframe : null,
        typeof b.timezone === 'string' ? b.timezone : null,
        typeof b.notifyInApp === 'boolean' ? b.notifyInApp : null,
        typeof b.notifyEmail === 'boolean' ? b.notifyEmail : null,
        typeof b.notifyWebhook === 'boolean' ? b.notifyWebhook : null,
        typeof b.notifySound === 'boolean' ? b.notifySound : null,
        volume,
        typeof b.webhookUrl === 'string' ? b.webhookUrl : null,
        typeof b.liveTickSimulation === 'boolean' ? b.liveTickSimulation : null,
        JSON.stringify(extraPatch),
        userId,
      ]
    );

    res.json(await loadMergedSettings(userId));
  })
);

usersRouter.post(
  '/me/webhook/rotate-secret',
  requireAuth,
  asyncHandler(async (req, res) => {
    const secret = `whsec_${crypto.randomBytes(24).toString('hex')}`;
    await query(
      `INSERT INTO user_settings (user_id, webhook_secret)
       VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET webhook_secret = EXCLUDED.webhook_secret, updated_at = NOW()`,
      [req.user!.userId, secret]
    );
    res.json({ webhookSecret: secret });
  })
);

usersRouter.post(
  '/me/avatar',
  requireAuth,
  upload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file?.buffer) {
      throw new HttpError(400, 'MISSING_FILE', 'Avatar file is required');
    }
    const mime = detectImageMime(req.file.buffer);
    if (!mime) {
      throw new HttpError(400, 'INVALID_IMAGE', 'Avatar must be PNG, JPEG, or WebP');
    }
    const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
    const filename = `${req.user!.userId}.${ext}`;

    // Store avatar directly in PostgreSQL BYTEA so ephemeral cloud containers (Render/Railway) never lose uploads
    const updated = await query(
      `UPDATE users
       SET avatar_path = $1, avatar_mime = $2, avatar_data = $3, avatar_version = avatar_version + 1, updated_at = NOW()
       WHERE id = $4 RETURNING *`,
      [filename, mime, req.file.buffer, req.user!.userId]
    );
    res.json(formatUserDto(updated.rows[0] as never));
  })
);

usersRouter.delete(
  '/me/avatar',
  requireAuth,
  asyncHandler(async (req, res) => {
    const r = await query<{ avatar_path: string | null }>(
      'SELECT avatar_path FROM users WHERE id = $1',
      [req.user!.userId]
    );
    const oldPath = r.rows[0]?.avatar_path;
    if (oldPath) {
      await fs.unlink(path.join(path.resolve(config.avatarStoragePath), oldPath)).catch(() => {});
    }
    await query(
      `UPDATE users SET avatar_path = NULL, avatar_mime = NULL, avatar_data = NULL, avatar_version = avatar_version + 1, updated_at = NOW()
       WHERE id = $1`,
      [req.user!.userId]
    );
    res.status(204).send();
  })
);

usersRouter.get(
  '/:id/avatar',
  requireAuth,
  asyncHandler(async (req, res) => {
    const r = await query<{
      avatar_path: string | null;
      avatar_mime: string | null;
      avatar_data: Buffer | null;
    }>('SELECT avatar_path, avatar_mime, avatar_data FROM users WHERE id = $1', [
      String(req.params.id),
    ]);
    const row = r.rows[0];
    if (!row) {
      res.status(404).end();
      return;
    }
    if (row.avatar_data && row.avatar_data.length > 0) {
      res.setHeader('Content-Type', row.avatar_mime || 'image/png');
      res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
      res.send(row.avatar_data);
      return;
    }
    if (!row.avatar_path) {
      res.status(404).end();
      return;
    }
    const fullPath = path.join(path.resolve(config.avatarStoragePath), row.avatar_path);
    try {
      const data = await fs.readFile(fullPath);
      res.setHeader('Content-Type', row.avatar_mime || 'image/png');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.send(data);
    } catch {
      res.status(404).end();
    }
  })
);

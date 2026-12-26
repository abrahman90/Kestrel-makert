import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { assertValidJwtSecret, config } from '../config.js';
import { HttpError } from './errorHandler.js';

export interface AuthPrincipal {
  userId: string;
  email: string;
  role: string;
  planTier: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthPrincipal;
    }
  }
}

export function signAccessToken(principal: AuthPrincipal): string {
  assertValidJwtSecret();
  return jwt.sign(
    {
      sub: principal.userId,
      email: principal.email,
      role: principal.role,
      planTier: principal.planTier,
    },
    config.jwtSecret,
    { expiresIn: config.jwtAccessTtlSec }
  );
}

export function verifyAccessToken(token: string): AuthPrincipal {
  assertValidJwtSecret();
  const decoded = jwt.verify(token, config.jwtSecret) as jwt.JwtPayload;
  if (!decoded || typeof decoded.sub !== 'string') {
    throw new HttpError(401, 'UNAUTHORIZED', 'Invalid access token');
  }
  return {
    userId: decoded.sub,
    email: String(decoded.email || ''),
    role: String(decoded.role || 'USER'),
    planTier: String(decoded.planTier || 'FREE'),
  };
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    next(new HttpError(401, 'UNAUTHORIZED', 'Missing Bearer token'));
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  try {
    req.user = verifyAccessToken(token);
    next();
  } catch {
    next(new HttpError(401, 'UNAUTHORIZED', 'Access token is invalid or expired'));
  }
}

export function requireAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) {
    next(new HttpError(401, 'UNAUTHORIZED', 'Authentication required'));
    return;
  }
  const role = req.user.role.toUpperCase();
  if (role !== 'ADMIN' && role !== 'ROLE_ADMIN') {
    next(new HttpError(403, 'FORBIDDEN', 'Administrator access required'));
    return;
  }
  next();
}

import { NextFunction, Request, Response } from 'express';
import { globalRateLimiter } from '../cache/memoryStore.js';
import { HttpError } from './errorHandler.js';

export function rateLimit(opts: {
  keyPrefix: string;
  maxRequests: number;
  windowMs: number;
  keyByUser?: boolean;
}) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const identity =
      opts.keyByUser && req.user?.userId
        ? `u:${req.user.userId}`
        : `ip:${req.ip || req.socket.remoteAddress || 'unknown'}`;
    const result = globalRateLimiter.check(
      `${opts.keyPrefix}:${identity}`,
      opts.maxRequests,
      opts.windowMs
    );
    if (!result.allowed) {
      next(new HttpError(429, 'RATE_LIMIT_EXCEEDED', 'Too many requests, please try again shortly'));
      return;
    }
    next();
  };
}

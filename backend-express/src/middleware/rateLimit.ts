import { NextFunction, Request, Response } from 'express';
import { globalRateLimiter } from '../cache/memoryStore.js';
import { HttpError } from './errorHandler.js';

export function rateLimit(opts: {
  keyPrefix: string;
  maxRequests: number;
  windowMs: number;
  keyByUser?: boolean;
}) {
  return (req: Request, res: Response, next: NextFunction) => {
    const identity =
      opts.keyByUser && req.user?.userId
        ? `u:${req.user.userId}`
        : `ip:${req.ip || req.socket.remoteAddress || 'unknown'}`;
    const result = globalRateLimiter.check(
      `${opts.keyPrefix}:${identity}`,
      opts.maxRequests,
      opts.windowMs
    );
    if (typeof res.setHeader === 'function') {
      res.setHeader('X-RateLimit-Limit', String(opts.maxRequests));
      res.setHeader('X-RateLimit-Remaining', String(result.remaining));
    }
    if (!result.allowed) {
      if (typeof res.setHeader === 'function') {
        res.setHeader('Retry-After', String(Math.max(1, Math.ceil(opts.windowMs / 1000))));
      }
      next(new HttpError(429, 'RATE_LIMIT_EXCEEDED', 'Too many requests, please try again shortly'));
      return;
    }
    next();
  };
}

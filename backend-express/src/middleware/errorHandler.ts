import { NextFunction, Request, Response } from 'express';

export class HttpError extends Error {
  status: number;
  code: string;
  details?: string[];
  currentVersion?: number;

  constructor(
    status: number,
    code: string,
    message: string,
    opts?: { details?: string[]; currentVersion?: number }
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = opts?.details;
    this.currentVersion = opts?.currentVersion;
  }
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof HttpError) {
    res.status(err.status).json({
      timestamp: new Date().toISOString(),
      status: err.status,
      code: err.code,
      message: err.message,
      ...(err.details ? { details: err.details } : {}),
      ...(err.currentVersion !== undefined ? { currentVersion: err.currentVersion } : {}),
    });
    return;
  }

  const message = err instanceof Error ? err.message : 'Internal server error';
  console.error('[error]', err);
  res.status(500).json({
    timestamp: new Date().toISOString(),
    status: 500,
    code: 'INTERNAL_ERROR',
    message,
  });
}

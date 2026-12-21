import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { ingestChartMetricsBatch } from '../services/chartAnalyticsService.js';

export const telemetryRouter = Router();

// POST /api/v1/analytics/chart-metrics
telemetryRouter.post(
  '/analytics/chart-metrics',
  requireAuth,
  rateLimit({ keyPrefix: 'telemetry', maxRequests: 60, windowMs: 60_000, keyByUser: true }),
  asyncHandler(async (req, res) => {
    const result = await ingestChartMetricsBatch(req.body);
    res.status(202).json({ accepted: true, count: result.accepted });
  })
);

import { Router } from 'express';
import { z } from 'zod';
import {
  PROJECTIONS_DISCLAIMER,
  UnknownSymbolError,
} from '../pipelines/projections/service.js';
import type { ProjectionsService } from '../types/container.js';

const symbolSchema = z
  .string()
  .trim()
  .min(1)
  .max(12)
  .regex(/^[A-Za-z0-9.^_-]+$/, 'Invalid ticker symbol format');

/**
 * Express router mounted at `/api/projections` serving short-term trajectories,
 * 3M/6M/12M Monte Carlo projection bands, and analyst consensus per ticker.
 */
export function createProjectionsRouter(
  projectionsService: ProjectionsService,
): Router {
  const router = Router();

  router.get('/:symbol', async (req, res) => {
    const parsed = symbolSchema.safeParse(req.params.symbol);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid ticker symbol',
        disclaimer: PROJECTIONS_DISCLAIMER,
      });
      return;
    }

    const symbol = parsed.data.toUpperCase();
    try {
      const projections = await projectionsService.getProjections(symbol);
      res.json({
        ...projections,
        disclaimer: PROJECTIONS_DISCLAIMER,
      });
    } catch (error) {
      if (error instanceof UnknownSymbolError) {
        res.status(404).json({
          error: error.message,
          disclaimer: PROJECTIONS_DISCLAIMER,
        });
        return;
      }
      const statusCode =
        typeof (error as { statusCode?: unknown })?.statusCode === 'number'
          ? (error as { statusCode: number }).statusCode
          : 500;
      const message =
        statusCode < 500 && error instanceof Error
          ? error.message
          : 'Failed to generate ticker projections';
      res.status(statusCode).json({
        error: message,
        disclaimer: PROJECTIONS_DISCLAIMER,
      });
    }
  });

  return router;
}

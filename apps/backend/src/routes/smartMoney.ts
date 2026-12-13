import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { z } from 'zod';
import { SEC_13F_LAG_NOTICE, normalizeTickerSymbol } from '@meridian/shared';
import type { SmartMoneyService } from '../types/container.js';

const symbolParamSchema = z
  .string()
  .trim()
  .min(1)
  .max(20)
  .regex(/^[A-Za-z0-9.^_-]+$/);

const booleanQueryFlag = z
  .enum(['true', 'false', '1', '0'])
  .optional()
  .transform((val) =>
    val === undefined ? undefined : val === 'true' || val === '1',
  );

const insidersQuerySchema = z.object({
  symbol: symbolParamSchema.optional(),
  notableOnly: booleanQueryFlag,
  clusterOnly: booleanQueryFlag,
  limit: z.coerce.number().int().min(1).max(250).optional().default(50),
});

const sec8kQuerySchema = z.object({
  symbol: symbolParamSchema.optional(),
  severity: z.enum(['CRITICAL', 'HIGH', 'MEDIUM']).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional().default(50),
});

const alertsQuerySchema = z.object({
  symbol: symbolParamSchema.optional(),
});

export function createSmartMoneyRouter(
  smartMoneyService: SmartMoneyService,
): Router {
  const router = Router();

  const asyncHandler =
    (fn: (req: Request, res: Response, next: NextFunction) => Promise<void>) =>
    (req: Request, res: Response, next: NextFunction) => {
      fn(req, res, next).catch(next);
    };

  // GET /api/smart-money/tickers/:symbol
  router.get(
    '/tickers/:symbol',
    asyncHandler(async (req, res) => {
      const parsed = symbolParamSchema.safeParse(
        decodeURIComponent(req.params.symbol),
      );
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid ticker symbol',
          details: z.flattenError(parsed.error),
        });
        return;
      }

      const symbol = normalizeTickerSymbol(parsed.data);
      const payload = await smartMoneyService.getTickerSmartMoney(symbol);
      res.json({
        ...payload,
        lagNotice: payload.lagNotice || SEC_13F_LAG_NOTICE,
      });
    }),
  );

  // GET /api/smart-money/8k
  router.get(
    '/8k',
    asyncHandler(async (req, res) => {
      const parsed = sec8kQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid SEC 8-K query parameters',
          details: z.flattenError(parsed.error),
        });
        return;
      }

      const events = await smartMoneyService.getRecent8kEvents({
        symbol: parsed.data.symbol
          ? normalizeTickerSymbol(parsed.data.symbol)
          : undefined,
        severity: parsed.data.severity,
        limit: parsed.data.limit,
      });

      const nowIso = new Date().toISOString();
      res.json({
        events,
        provenance: events.length > 0 ? 'live' : 'unavailable',
        asOf: events[0]?.acceptedAt ?? events[0]?.filingDate ?? nowIso,
        updatedAt: nowIso,
      });
    }),
  );

  // GET /api/smart-money/funds (retired in Phase 4 -> 410 Gone)
  router.get('/funds', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(410).json({
      error: 'endpoint_retired',
      code: 'ENDPOINT_RETIRED',
      message:
        '13F institutional fund treemaps have been retired; SEC 8-K and Form 4 filings remain available on Stock Detail.',
    });
  });

  // GET /api/smart-money/funds/:fundId (retired in Phase 4 -> 410 Gone)
  router.get('/funds/:fundId', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(410).json({
      error: 'endpoint_retired',
      code: 'ENDPOINT_RETIRED',
      message:
        '13F institutional fund treemaps have been retired; SEC 8-K and Form 4 filings remain available on Stock Detail.',
    });
  });

  // GET /api/smart-money/insiders
  router.get(
    '/insiders',
    asyncHandler(async (req, res) => {
      const parsed = insidersQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid insiders query parameters',
          details: z.flattenError(parsed.error),
        });
        return;
      }

      const trades = await smartMoneyService.getRecentInsiders({
        symbol: parsed.data.symbol
          ? normalizeTickerSymbol(parsed.data.symbol)
          : undefined,
        notableOnly: parsed.data.notableOnly,
        clusterOnly: parsed.data.clusterOnly,
        limit: parsed.data.limit,
      });

      const nowIso = new Date().toISOString();
      res.json({
        trades,
        provenance: trades.length > 0 ? 'live' : 'unavailable',
        asOf: trades[0]?.filingDate ?? nowIso,
        updatedAt: nowIso,
      });
    }),
  );

  // GET /api/smart-money/alerts
  router.get(
    '/alerts',
    asyncHandler(async (req, res) => {
      const parsed = alertsQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid alerts query parameters',
          details: z.flattenError(parsed.error),
        });
        return;
      }

      const symbol = parsed.data.symbol
        ? normalizeTickerSymbol(parsed.data.symbol)
        : undefined;

      const alerts = await smartMoneyService.getNotableAlerts(symbol);
      res.json({ alerts, lagNotice: SEC_13F_LAG_NOTICE });
    }),
  );

  return router;
}

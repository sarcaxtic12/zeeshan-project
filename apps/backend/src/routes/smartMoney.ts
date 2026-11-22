import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { z } from 'zod';
import { normalizeTickerSymbol } from '@meridian/shared';
import { SEC_13F_LAG_NOTICE } from '../adapters/sec/edgar.js';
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
          details: parsed.error.flatten(),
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
          details: parsed.error.flatten(),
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

  // GET /api/smart-money/funds
  router.get(
    '/funds',
    asyncHandler(async (_req, res) => {
      const funds = await smartMoneyService.getFunds();
      const nowIso = new Date().toISOString();
      res.json({
        funds: funds.map((f) => ({
          ...f,
          lagNotice: f.lagNotice || SEC_13F_LAG_NOTICE,
        })),
        lagNotice: SEC_13F_LAG_NOTICE,
        provenance: funds.length > 0 ? 'cached' : 'unavailable',
        asOf: nowIso,
        updatedAt: nowIso,
      });
    }),
  );

  // GET /api/smart-money/funds/:fundId
  router.get(
    '/funds/:fundId',
    asyncHandler(async (req, res) => {
      const fundId = String(req.params.fundId ?? '').trim();
      if (!fundId || fundId.length > 64) {
        res.status(400).json({ error: 'Invalid fundId' });
        return;
      }

      const fund = await smartMoneyService.getFundProfile(fundId);
      if (!fund) {
        res.status(404).json({ error: `Fund '${fundId}' not found` });
        return;
      }

      res.json({
        ...fund,
        lagNotice: fund.lagNotice || SEC_13F_LAG_NOTICE,
      });
    }),
  );

  // GET /api/smart-money/insiders
  router.get(
    '/insiders',
    asyncHandler(async (req, res) => {
      const parsed = insidersQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid insiders query parameters',
          details: parsed.error.flatten(),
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
          details: parsed.error.flatten(),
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

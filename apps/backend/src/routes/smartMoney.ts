import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { SEC_13F_LAG_NOTICE } from '../adapters/sec/edgar.js';
import { detectNotableAlerts } from '../pipelines/smart-money/notable.js';
import type { ExtendedSmartMoneyService } from '../pipelines/smart-money/service.js';
import type { SmartMoneyService } from '../types/container.js';

const symbolParamSchema = z
  .string()
  .trim()
  .min(1)
  .max(12)
  .regex(/^[A-Za-z0-9.^_-]+$/);

const insidersQuerySchema = z.object({
  symbol: z
    .string()
    .trim()
    .min(1)
    .max(12)
    .regex(/^[A-Za-z0-9.^_-]+$/)
    .optional(),
  notableOnly: z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((val) =>
      val === undefined ? undefined : val === 'true' || val === '1',
    ),
  limit: z.coerce.number().int().min(1).max(250).optional().default(50),
});

const congressQuerySchema = z.object({
  symbol: z
    .string()
    .trim()
    .min(1)
    .max(12)
    .regex(/^[A-Za-z0-9.^_-]+$/)
    .optional(),
  chamber: z
    .string()
    .trim()
    .optional()
    .transform((val, ctx) => {
      if (val === undefined || val === '') {
        return undefined;
      }
      const lower = val.toLowerCase();
      if (lower === 'house') {
        return 'House' as const;
      }
      if (lower === 'senate') {
        return 'Senate' as const;
      }
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'chamber must be House or Senate',
      });
      return z.NEVER;
    }),
  politician: z.string().trim().min(1).max(80).optional(),
  limit: z.coerce.number().int().min(1).max(250).optional().default(50),
});

const alertsQuerySchema = z.object({
  symbol: z
    .string()
    .trim()
    .min(1)
    .max(12)
    .regex(/^[A-Za-z0-9.^_-]+$/)
    .optional(),
});

function hasGetNotableAlerts(
  service: SmartMoneyService,
): service is ExtendedSmartMoneyService {
  return (
    'getNotableAlerts' in service &&
    typeof (service as Partial<ExtendedSmartMoneyService>).getNotableAlerts ===
      'function'
  );
}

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
      const parsed = symbolParamSchema.safeParse(req.params.symbol);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid ticker symbol',
          details: parsed.error.flatten(),
        });
        return;
      }

      const symbol = parsed.data.toUpperCase();
      const payload = await smartMoneyService.getTickerSmartMoney(symbol);
      res.json({
        ...payload,
        lagNotice: payload.lagNotice || SEC_13F_LAG_NOTICE,
      });
    }),
  );

  // GET /api/smart-money/funds
  router.get(
    '/funds',
    asyncHandler(async (_req, res) => {
      const funds = await smartMoneyService.getFunds();
      res.json({
        funds: funds.map((f) => ({
          ...f,
          lagNotice: f.lagNotice || SEC_13F_LAG_NOTICE,
        })),
        lagNotice: SEC_13F_LAG_NOTICE,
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
        symbol: parsed.data.symbol?.toUpperCase(),
        notableOnly: parsed.data.notableOnly,
        limit: parsed.data.limit,
      });

      res.json({ trades });
    }),
  );

  // GET /api/smart-money/congress
  router.get(
    '/congress',
    asyncHandler(async (req, res) => {
      const parsed = congressQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid congress query parameters',
          details: parsed.error.flatten(),
        });
        return;
      }

      const trades = await smartMoneyService.getRecentCongress({
        symbol: parsed.data.symbol?.toUpperCase(),
        chamber: parsed.data.chamber,
        politician: parsed.data.politician,
        limit: parsed.data.limit,
      });

      res.json({ trades });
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

      const symbol = parsed.data.symbol?.toUpperCase();
      if (hasGetNotableAlerts(smartMoneyService)) {
        const alerts = await smartMoneyService.getNotableAlerts(symbol);
        res.json({
          alerts,
          lagNotice: SEC_13F_LAG_NOTICE,
        });
        return;
      }

      if (symbol) {
        const tickerData = await smartMoneyService.getTickerSmartMoney(symbol);
        res.json({
          alerts: tickerData.notableAlerts,
          lagNotice: SEC_13F_LAG_NOTICE,
        });
        return;
      }

      const [insiders, congress] = await Promise.all([
        smartMoneyService.getRecentInsiders({ limit: 250 }),
        smartMoneyService.getRecentCongress({ limit: 250 }),
      ]);
      res.json({
        alerts: detectNotableAlerts({ insiders, congress }),
        lagNotice: SEC_13F_LAG_NOTICE,
      });
    }),
  );

  return router;
}

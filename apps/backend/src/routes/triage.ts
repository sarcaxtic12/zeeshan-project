import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { z } from 'zod';
import {
  normalizeTickerSymbol,
  type CatalystType,
  type CriticalSeverity,
} from '@meridian/shared';
import type { TriageService } from '../types/container.js';
import { DEFAULT_USER_ID } from '../storage/sqlite.js';
import { requireAdminOrDirectLanOwner } from './auth.js';

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res, next).catch(next);
  };
}

const severityEnum = z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'NOISE']);
const catalystEnum = z.enum([
  'executive_conduct',
  'sec_8k_material',
  'earnings_shock',
  'regulatory_legal',
  'supply_chain',
  'ma_deal',
  'macro_shock',
  'price_anomaly',
  'product_launch',
  'insider_activity',
  'general_news',
]);

const feedbackBodySchema = z.object({
  action: z.enum(['useful', 'false_alarm', 'mute_6h']),
});

export interface TriageRouterDeps {
  triage?: TriageService;
}

export function createTriageRouter(deps: TriageRouterDeps): Router {
  const router = Router();

  // GET /api/triage/feed
  router.get(
    '/feed',
    asyncHandler(async (req, res) => {
      if (!deps.triage) {
        const nowIso = new Date().toISOString();
        res.json({
          items: [],
          provenance: 'unavailable',
          asOf: nowIso,
          updatedAt: nowIso,
        });
        return;
      }

      const rawSeverity =
        typeof req.query.severity === 'string'
          ? req.query.severity.trim().toUpperCase()
          : undefined;
      let severity: CriticalSeverity | CriticalSeverity[] | undefined;
      if (rawSeverity && rawSeverity !== 'ALL') {
        const parts = rawSeverity
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const valid: CriticalSeverity[] = [];
        for (const p of parts) {
          const parsed = severityEnum.safeParse(p);
          if (!parsed.success) {
            res.status(400).json({ error: `Invalid severity filter: ${p}` });
            return;
          }
          valid.push(parsed.data);
        }
        severity = valid.length === 1 ? valid[0] : valid;
      }

      const rawCatalyst =
        typeof req.query.catalystType === 'string'
          ? req.query.catalystType.trim()
          : undefined;
      let catalystType: CatalystType | undefined;
      if (rawCatalyst && rawCatalyst !== 'ALL') {
        const parsed = catalystEnum.safeParse(rawCatalyst);
        if (!parsed.success) {
          res
            .status(400)
            .json({ error: `Invalid catalystType filter: ${rawCatalyst}` });
          return;
        }
        catalystType = parsed.data;
      }

      const rawSymbol =
        typeof req.query.symbol === 'string' && req.query.symbol.trim()
          ? normalizeTickerSymbol(req.query.symbol)
          : undefined;
      const watchlistOnly =
        req.query.watchlistOnly === 'true' || req.query.watchlistOnly === '1';
      const rawLimit =
        typeof req.query.limit === 'string' ? Number(req.query.limit) : 40;
      const limit = Number.isFinite(rawLimit)
        ? Math.max(1, Math.min(200, Math.round(rawLimit)))
        : 40;

      const userId = req.user?.id ?? DEFAULT_USER_ID;
      const feed = await deps.triage.getFeed({
        severity,
        catalystType,
        symbol: rawSymbol,
        watchlistOnly,
        limit,
        userId,
      });

      res.json(feed);
    }),
  );

  // POST /api/triage/:id/feedback
  router.post(
    '/:id/feedback',
    requireAdminOrDirectLanOwner,
    asyncHandler(async (req, res) => {
      if (!deps.triage) {
        res.status(503).json({ error: 'Triage service unavailable' });
        return;
      }

      const id = req.params.id?.trim();
      if (!id) {
        res.status(400).json({ error: 'Triage record id is required' });
        return;
      }

      const parsed = feedbackBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid feedback action. Expected useful | false_alarm | mute_6h.',
          details: z.flattenError(parsed.error),
        });
        return;
      }

      const outcome = await deps.triage.submitFeedback(id, parsed.data.action);
      if (!outcome.record) {
        res.status(404).json({ error: `Triage record ${id} not found` });
        return;
      }

      res.json({
        ok: true,
        record: outcome.record,
        mutedUntil: outcome.mutedUntil,
        addedBlocklistPattern: outcome.addedBlocklistPattern,
      });
    }),
  );

  // POST /api/triage/test-discord (retired)
  router.post('/test-discord', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(410).json({
      error: 'endpoint_retired',
      message: 'Discord integration has been removed from Meridian.',
    });
  });

  return router;
}

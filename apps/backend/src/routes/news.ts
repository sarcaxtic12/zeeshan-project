import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { z } from 'zod';
import { normalizeTickerSymbol } from '@meridian/shared';
import type { NewsService } from '../types/container.js';
import type { NewsServiceExtended } from '../pipelines/news/service.js';
import { clusterArticles } from '../pipelines/news/dedup.js';

const sentimentEnum = z.enum(['bullish', 'neutral', 'bearish']);
const impactTagEnum = z.enum([
  'Earnings',
  'Product',
  'Legal',
  'M&A',
  'Macro',
  'Smart Money',
  'Guidance',
  'Executive',
  'Supply Chain',
  'Regulatory',
  'Anomaly',
]);

function normalizeSinceQuery(raw?: string): string | undefined {
  if (!raw || raw.trim().length === 0) return undefined;
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) {
    const ms = Number(trimmed);
    const dt = new Date(ms < 1e12 ? ms * 1000 : ms);
    return Number.isNaN(dt.getTime()) ? undefined : dt.toISOString();
  }
  const dt = new Date(trimmed);
  return Number.isNaN(dt.getTime()) ? undefined : dt.toISOString();
}

const optionalInt = (min: number, max: number) =>
  z.preprocess(
    (val) => {
      if (val === undefined || val === null || val === '') return undefined;
      return Number(val);
    },
    z.number().int().min(min).max(max).optional(),
  );

const newsFeedQuerySchema = z.object({
  ticker: z.string().trim().min(1).max(20).optional(),
  source: z.string().trim().min(1).max(64).optional(),
  sentiment: sentimentEnum.optional(),
  impactTag: impactTagEnum.optional(),
  since: z.string().trim().optional(),
  limit: optionalInt(1, 100),
  offset: optionalInt(0, 5000),
});

const countsQuerySchema = z.object({
  since: z.string().trim().optional(),
  ticker: z.string().trim().min(1).max(20).optional(),
});

function getSingleQueryParam(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return undefined;
}

export function createNewsRouter(
  newsService: NewsService | NewsServiceExtended,
): Router {
  const router = Router();

  // GET /api/news -> { clusters, total, provenance, asOf, updatedAt }
  router.get(
    '/news',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = newsFeedQuerySchema.safeParse({
          ticker:
            getSingleQueryParam(req.query.ticker) ??
            getSingleQueryParam(req.query.symbol),
          source: getSingleQueryParam(req.query.source),
          sentiment: getSingleQueryParam(req.query.sentiment),
          impactTag: getSingleQueryParam(req.query.impactTag),
          since: getSingleQueryParam(req.query.since),
          limit: getSingleQueryParam(req.query.limit),
          offset: getSingleQueryParam(req.query.offset),
        });

        if (!parsed.success) {
          res.status(400).json({
            error: 'Invalid news query parameters',
            details: parsed.error.flatten().fieldErrors,
          });
          return;
        }

        const sinceIso = normalizeSinceQuery(parsed.data.since);
        if (parsed.data.since && !sinceIso) {
          res.status(400).json({
            error: 'Invalid since timestamp parameter',
          });
          return;
        }

        const result = await newsService.getGlobalFeed({
          ticker: parsed.data.ticker
            ? normalizeTickerSymbol(parsed.data.ticker)
            : undefined,
          source: parsed.data.source,
          sentiment: parsed.data.sentiment,
          impactTag: parsed.data.impactTag,
          sinceIso,
          limit: parsed.data.limit ?? 25,
          offset: parsed.data.offset ?? 0,
        });

        const provenance =
          'provenance' in result && result.provenance
            ? result.provenance
            : result.clusters.length > 0
              ? 'live'
              : 'unavailable';
        const asOf =
          'asOf' in result && result.asOf ? result.asOf : result.updatedAt;

        res.json({
          ...result,
          provenance,
          asOf,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // GET /api/news/counts -> { newCount } (registered before /news/:id)
  router.get(
    '/news/counts',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = countsQuerySchema.safeParse({
          since: getSingleQueryParam(req.query.since),
          ticker:
            getSingleQueryParam(req.query.ticker) ??
            getSingleQueryParam(req.query.symbol),
        });

        if (!parsed.success) {
          res.status(400).json({
            error: 'Invalid news counts parameters',
            details: parsed.error.flatten().fieldErrors,
          });
          return;
        }

        const sinceIso = normalizeSinceQuery(parsed.data.since);
        if (parsed.data.since && !sinceIso) {
          res.status(400).json({
            error: 'Invalid since timestamp parameter',
          });
          return;
        }

        const ticker = parsed.data.ticker
          ? normalizeTickerSymbol(parsed.data.ticker)
          : undefined;

        let newCount = 0;
        if (
          'getNewCount' in newsService &&
          typeof newsService.getNewCount === 'function'
        ) {
          newCount = await newsService.getNewCount(sinceIso, ticker);
        } else {
          const feed = await newsService.getGlobalFeed({
            ticker,
            sinceIso,
            limit: 100,
            offset: 0,
          });
          newCount = feed.total;
        }

        res.json({ newCount });
      } catch (err) {
        next(err);
      }
    },
  );

  const handleSentimentRequest = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const symbol = normalizeTickerSymbol(
        decodeURIComponent(req.params.symbol ?? ''),
      );
      if (!symbol || symbol.length > 20) {
        res.status(400).json({ error: 'Invalid ticker symbol' });
        return;
      }

      const sentiment = await newsService.getSentiment(symbol);
      res.json(sentiment);
    } catch (err) {
      if (
        err &&
        typeof err === 'object' &&
        'statusCode' in err &&
        (err as { statusCode?: number }).statusCode === 404
      ) {
        res.status(404).json({
          error: err instanceof Error ? err.message : 'Ticker not found',
        });
        return;
      }
      next(err);
    }
  };

  // Mount BOTH /api/news/sentiment/:symbol (V2 frontend) and /api/sentiment/:symbol
  router.get('/news/sentiment/:symbol', handleSentimentRequest);
  router.get('/sentiment/:symbol', handleSentimentRequest);

  // GET /api/news/:id -> { article, cluster }
  router.get(
    '/news/:id',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const id = req.params.id?.trim();
        if (!id) {
          res.status(400).json({ error: 'Article id is required' });
          return;
        }

        let found: {
          article: Awaited<ReturnType<NewsService['getInvestorNews']>>[number];
          cluster: Awaited<
            ReturnType<NewsService['getGlobalFeed']>
          >['clusters'][number];
        } | null = null;

        if (
          'getArticleById' in newsService &&
          typeof newsService.getArticleById === 'function'
        ) {
          found = await newsService.getArticleById(id);
        } else {
          const feed = await newsService.getGlobalFeed({
            limit: 100,
            offset: 0,
          });
          for (const cluster of feed.clusters) {
            const match = cluster.articles.find((a) => a.id === id);
            if (match) {
              found = { article: match, cluster };
              break;
            }
          }
          if (!found) {
            const flat = feed.clusters.flatMap((c) => c.articles);
            for (const cluster of clusterArticles(flat)) {
              const match = cluster.articles.find((a) => a.id === id);
              if (match) {
                found = { article: match, cluster };
                break;
              }
            }
          }
        }

        if (!found) {
          res.status(404).json({ error: 'News article not found' });
          return;
        }

        res.json(found);
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}

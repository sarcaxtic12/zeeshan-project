import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { z } from 'zod';
import {
  getTickerProfile,
  normalizeTickerSymbol,
  type ChartRange,
  type CurrencyCode,
} from '@meridian/shared';
import { HttpError } from '../pipelines/market/service.js';
import { DEFAULT_USER_ID } from '../storage/sqlite.js';
import type { MarketService } from '../types/container.js';

const ChartRangeSchema = z.enum([
  '1D',
  '5D',
  '1M',
  '6M',
  'YTD',
  '1Y',
  '5Y',
  'MAX',
]);

const CurrencySchema = z.enum(['USD', 'CAD']);

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res, next).catch(next);
  };
}

export function createMarketRouter(marketService: MarketService): Router {
  const router = Router();

  router.get('/status', (_req, res) => {
    res.json(marketService.getMarketStatus());
  });

  router.get(
    '/fx',
    asyncHandler(async (_req, res) => {
      const fx = await marketService.getFxRate();
      res.json(fx);
    }),
  );

  router.get(
    '/tickers',
    asyncHandler(async (req, res) => {
      const parsedCurrency = CurrencySchema.safeParse(
        typeof req.query.currency === 'string'
          ? req.query.currency.toUpperCase()
          : 'USD',
      );
      const currency: CurrencyCode = parsedCurrency.success
        ? parsedCurrency.data
        : 'USD';

      const sectorFilter =
        typeof req.query.sector === 'string'
          ? req.query.sector.trim().toLowerCase()
          : undefined;
      const searchFilter =
        typeof req.query.search === 'string'
          ? req.query.search.trim().toLowerCase()
          : undefined;

      const data = await marketService.getAllQuotes(currency);
      let quotes = data.quotes;

      if (sectorFilter) {
        quotes = quotes.filter((q) => {
          const prof = getTickerProfile(q.symbol);
          return prof?.sector.toLowerCase() === sectorFilter;
        });
      }

      if (searchFilter) {
        quotes = quotes.filter((q) => {
          const prof = getTickerProfile(q.symbol);
          return (
            q.symbol.toLowerCase().includes(searchFilter) ||
            (q.name?.toLowerCase().includes(searchFilter) ?? false) ||
            (prof?.aliases.some((a) =>
              a.toLowerCase().includes(searchFilter),
            ) ??
              false)
          );
        });
      }

      res.json({
        quotes,
        fx: data.fx,
        marketStatus: data.marketStatus,
        provenance: data.provenance,
        asOf: data.asOf,
        updatedAt: data.asOf,
      });
    }),
  );

  router.get(
    '/tickers/:symbol',
    asyncHandler(async (req, res) => {
      const symbol = normalizeTickerSymbol(
        decodeURIComponent(req.params.symbol),
      );
      const detail = await marketService.getTickerDetail(
        symbol,
        req.user?.id ?? DEFAULT_USER_ID,
      );
      if (!detail) {
        throw new HttpError(404, `Ticker ${symbol} not found`);
      }
      res.json(detail);
    }),
  );

  router.get(
    '/tickers/:symbol/history',
    asyncHandler(async (req, res) => {
      const symbol = normalizeTickerSymbol(
        decodeURIComponent(req.params.symbol),
      );
      const rawRange =
        typeof req.query.range === 'string'
          ? req.query.range.toUpperCase()
          : '1Y';
      const parsedRange = ChartRangeSchema.safeParse(rawRange);
      if (!parsedRange.success) {
        throw new HttpError(400, `Invalid chart range: ${rawRange}`);
      }
      const range: ChartRange = parsedRange.data;
      const history = await marketService.getHistory(symbol, range);
      res.json(history);
    }),
  );

  router.get(
    '/compare',
    asyncHandler(async (req, res) => {
      const rawSymbols =
        typeof req.query.symbols === 'string'
          ? req.query.symbols
          : 'NVDA,^GSPC';
      const symbols = rawSymbols
        .split(',')
        .map((s) => normalizeTickerSymbol(decodeURIComponent(s).trim()))
        .filter(Boolean);

      const rawRange =
        typeof req.query.range === 'string'
          ? req.query.range.toUpperCase()
          : '1Y';
      const parsedRange = ChartRangeSchema.safeParse(rawRange);
      const range: ChartRange = parsedRange.success ? parsedRange.data : '1Y';

      const comparison = await marketService.compareTickers(symbols, range);
      res.json(comparison);
    }),
  );

  router.get(
    '/overview',
    asyncHandler(async (req, res) => {
      const overview = await marketService.getMarketOverview(
        req.user?.id ?? DEFAULT_USER_ID,
      );
      res.json(overview);
    }),
  );

  router.get(
    '/earnings',
    asyncHandler(async (_req, res) => {
      const items = await marketService.getEarningsCalendar();
      const nowIso = new Date().toISOString();
      res.json({
        items,
        provenance: items.length > 0 ? 'live' : 'unavailable',
        asOf: nowIso,
        updatedAt: nowIso,
      });
    }),
  );

  return router;
}

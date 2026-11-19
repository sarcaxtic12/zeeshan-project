import { Router, type NextFunction, type Request, type Response } from 'express';
import { ALL_SYMBOLS, FUNDS } from '@meridian/shared';
import type { AppServices } from '../types/container.js';

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res, next).catch(next);
  };
}

export function createSearchRouter(
  services: Pick<AppServices, 'storage' | 'smartMoney'>,
): Router {
  const router = Router();

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      const q = rawQuery.toLowerCase();

      const [storedTickers, storedFunds, congressTrades] = await Promise.all([
        services.storage.getTickers(),
        services.smartMoney.getFunds(),
        services.smartMoney.getRecentCongress({ limit: 300 }),
      ]);

      const tickerPool = storedTickers.length > 0 ? storedTickers : ALL_SYMBOLS;
      const fundPool = storedFunds.length > 0 ? storedFunds : FUNDS;

      const tickers = (
        q.length === 0
          ? tickerPool.slice(0, 12)
          : tickerPool
              .filter(
                (t) =>
                  t.symbol.toLowerCase().includes(q) ||
                  t.name.toLowerCase().includes(q) ||
                  t.sector.toLowerCase().includes(q) ||
                  t.aliases.some((a) => a.toLowerCase().includes(q)),
              )
              .sort((a, b) => {
                const aExact = a.symbol.toLowerCase() === q ? 0 : 1;
                const bExact = b.symbol.toLowerCase() === q ? 0 : 1;
                if (aExact !== bExact) return aExact - bExact;
                const aStarts = a.symbol.toLowerCase().startsWith(q) ? 0 : 1;
                const bStarts = b.symbol.toLowerCase().startsWith(q) ? 0 : 1;
                if (aStarts !== bStarts) return aStarts - bStarts;
                return b.marketCapBillions - a.marketCapBillions;
              })
      ).slice(0, 15);

      const funds = (
        q.length === 0
          ? fundPool.slice(0, 6)
          : fundPool.filter(
              (f) =>
                f.name.toLowerCase().includes(q) ||
                f.manager.toLowerCase().includes(q) ||
                f.strategy.toLowerCase().includes(q),
            )
      ).slice(0, 10);

      const politicianMap = new Map<
        string,
        {
          name: string;
          chamber: 'House' | 'Senate';
          party: 'D' | 'R' | 'I';
          state?: string;
          recentSymbols: Set<string>;
          tradeCount: number;
        }
      >();

      for (const trade of congressTrades) {
        if (
          q.length > 0 &&
          !trade.politician.toLowerCase().includes(q) &&
          !trade.symbol.toLowerCase().includes(q)
        ) {
          continue;
        }
        const key = trade.politician.toLowerCase();
        let entry = politicianMap.get(key);
        if (!entry) {
          entry = {
            name: trade.politician,
            chamber: trade.chamber,
            party: trade.party,
            state: trade.state,
            recentSymbols: new Set(),
            tradeCount: 0,
          };
          politicianMap.set(key, entry);
        }
        entry.recentSymbols.add(trade.symbol);
        entry.tradeCount += 1;
      }

      const politicians = Array.from(politicianMap.values())
        .map((p) => ({
          name: p.name,
          chamber: p.chamber,
          party: p.party,
          ...(p.state ? { state: p.state } : {}),
          recentSymbols: Array.from(p.recentSymbols).slice(0, 5),
          tradeCount: p.tradeCount,
        }))
        .slice(0, 10);

      res.json({
        query: rawQuery,
        tickers,
        funds,
        politicians,
      });
    }),
  );

  return router;
}

import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import {
  ALL_SYMBOLS,
  ENTITY_GRAPH,
  FUNDS,
  MACRO_SYMBOLS,
  isTop12Symbol,
  type CompanyProfile,
} from '@meridian/shared';
import type { AppServices } from '../types/container.js';
import { DEFAULT_USER_ID } from '../storage/sqlite.js';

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
      const rawQuery =
        typeof req.query.q === 'string' ? req.query.q.trim() : '';
      const q = rawQuery.toLowerCase();
      const userId = req.user?.id ?? DEFAULT_USER_ID;

      const [storedTickers, storedFunds, watchTopics] = await Promise.all([
        services.storage.getTickers(),
        services.smartMoney.getFunds(),
        services.storage.getCustomWatchTopics(userId),
      ]);

      // Merge stored tickers (including custom US/TSX/ETF tickers) with metadata directory
      const tickerMap = new Map<string, CompanyProfile>();
      for (const t of ALL_SYMBOLS) {
        tickerMap.set(t.symbol.toUpperCase(), t);
      }
      for (const t of storedTickers) {
        tickerMap.set(t.symbol.toUpperCase(), t);
      }
      const tickerPool = Array.from(tickerMap.values());
      const fundPool = storedFunds.length > 0 ? storedFunds : FUNDS;

      // Match executives via Entity Graph (e.g. "Jensen Huang" -> NVDA)
      const matchedExecutives = (
        q.length === 0
          ? ENTITY_GRAPH.executives.slice(0, 6)
          : ENTITY_GRAPH.executives.filter(
              (exec) =>
                exec.name.toLowerCase().includes(q) ||
                exec.role.toLowerCase().includes(q) ||
                exec.aliases.some((a) => a.toLowerCase().includes(q)) ||
                exec.tickers.some((sym) => sym.toLowerCase().includes(q)),
            )
      ).slice(0, 10);

      // Also match supply chain & product entities to boost linked tickers
      const entityLinkedTickers = new Set<string>();
      for (const exec of matchedExecutives) {
        for (const sym of exec.tickers) {
          entityLinkedTickers.add(sym.toUpperCase());
        }
      }
      if (q.length >= 2) {
        for (const node of ENTITY_GRAPH.supplyChain) {
          if (
            node.entity.toLowerCase().includes(q) ||
            node.aliases.some((a) => a.toLowerCase().includes(q))
          ) {
            for (const sym of node.tickers) {
              entityLinkedTickers.add(sym.toUpperCase());
            }
          }
        }
        for (const prod of ENTITY_GRAPH.products) {
          if (
            prod.name.toLowerCase().includes(q) ||
            prod.aliases.some((a) => a.toLowerCase().includes(q))
          ) {
            for (const sym of prod.tickers) {
              entityLinkedTickers.add(sym.toUpperCase());
            }
          }
        }
      }

      const tickers = (
        q.length === 0
          ? tickerPool
              .sort((a, b) => {
                const aTop = isTop12Symbol(a.symbol) ? 0 : 1;
                const bTop = isTop12Symbol(b.symbol) ? 0 : 1;
                if (aTop !== bTop) return aTop - bTop;
                return (b.marketCapBillions ?? -1) - (a.marketCapBillions ?? -1);
              })
              .slice(0, 12)
          : tickerPool
              .filter(
                (t) =>
                  t.symbol.toLowerCase().includes(q) ||
                  t.name.toLowerCase().includes(q) ||
                  t.sector.toLowerCase().includes(q) ||
                  t.aliases.some((a) => a.toLowerCase().includes(q)) ||
                  entityLinkedTickers.has(t.symbol.toUpperCase()),
              )
              .sort((a, b) => {
                const aExact = a.symbol.toLowerCase() === q ? 0 : 1;
                const bExact = b.symbol.toLowerCase() === q ? 0 : 1;
                if (aExact !== bExact) return aExact - bExact;
                const aStarts = a.symbol.toLowerCase().startsWith(q) ? 0 : 1;
                const bStarts = b.symbol.toLowerCase().startsWith(q) ? 0 : 1;
                if (aStarts !== bStarts) return aStarts - bStarts;
                const aTop = isTop12Symbol(a.symbol) ? 0 : 1;
                const bTop = isTop12Symbol(b.symbol) ? 0 : 1;
                if (aTop !== bTop) return aTop - bTop;
                return (b.marketCapBillions ?? -1) - (a.marketCapBillions ?? -1);
              })
      )
        .slice(0, 15)
        .map((t) => ({
          ...t,
          isTop12: isTop12Symbol(t.symbol),
        }));

      const macro = (
        q.length === 0
          ? MACRO_SYMBOLS.slice(0, 6)
          : MACRO_SYMBOLS.filter(
              (m) =>
                m.symbol.toLowerCase().includes(q) ||
                m.label.toLowerCase().includes(q) ||
                m.shortLabel.toLowerCase().includes(q) ||
                m.category.toLowerCase().includes(q),
            )
      ).slice(0, 10);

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

      const executives = matchedExecutives.map((exec) => ({
        name: exec.name,
        role: exec.role,
        tickers: exec.tickers,
      }));

      const topics = (
        q.length === 0
          ? watchTopics.slice(0, 6)
          : watchTopics.filter(
              (t) =>
                t.query.toLowerCase().includes(q) ||
                t.linkedTickers.some((sym) => sym.toLowerCase().includes(q)),
            )
      ).slice(0, 10);

      res.json({
        query: rawQuery,
        tickers,
        macro,
        funds,
        executives,
        topics,
      });
    }),
  );

  return router;
}

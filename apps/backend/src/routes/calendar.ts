import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { normalizeTickerSymbol } from '@meridian/shared';
import type { CalendarService } from '../types/container.js';

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res, next).catch(next);
  };
}

export function createCalendarRouter(calendarService: CalendarService): Router {
  const router = Router();

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const rawDays =
        typeof req.query.daysAhead === 'string'
          ? Number(req.query.daysAhead)
          : 60;
      const daysAhead = Number.isFinite(rawDays)
        ? Math.max(1, Math.min(365, Math.round(rawDays)))
        : 60;

      const rawLimit =
        typeof req.query.limit === 'string' ? Number(req.query.limit) : 80;
      const limit = Number.isFinite(rawLimit)
        ? Math.max(1, Math.min(200, Math.round(rawLimit)))
        : 80;

      const symbol =
        typeof req.query.symbol === 'string' && req.query.symbol.trim()
          ? normalizeTickerSymbol(req.query.symbol)
          : undefined;

      const response = await calendarService.getUpcomingCalendar({
        daysAhead,
        symbol,
        limit,
      });
      res.json(response);
    }),
  );

  return router;
}

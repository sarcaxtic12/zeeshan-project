import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import type { MarketService } from '../types/container.js';

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res, next).catch(next);
  };
}

export function createMacroRouter(marketService: MarketService): Router {
  const router = Router();

  router.get(
    '/',
    asyncHandler(async (_req, res) => {
      const pulse = await marketService.getMacroPulse();
      res.json(pulse);
    }),
  );

  return router;
}

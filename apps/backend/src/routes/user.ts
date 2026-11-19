import crypto from 'node:crypto';
import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { HttpError } from '../pipelines/market/service.js';
import { verifyAuthToken } from '../services/userService.js';
import type { UserService } from '../types/container.js';

const RegisterSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128),
  displayName: z.string().min(1).max(80).optional(),
});

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1).max(128),
});

const SettingsPatchSchema = z.object({
  theme: z.enum(['system', 'dark', 'light']).optional(),
  primaryCurrency: z.enum(['USD', 'CAD']).optional(),
  defaultChartRange: z
    .enum(['1D', '5D', '1M', '6M', 'YTD', '1Y', '5Y', 'MAX'])
    .optional(),
  showMovingAverages: z.boolean().optional(),
  showDrawdowns: z.boolean().optional(),
  pushNotificationsEnabled: z.boolean().optional(),
  reducedMotionOverride: z.boolean().optional(),
});

const WatchlistItemSchema = z.object({
  symbol: z.string().min(1).max(16),
  sortOrder: z.number().int().min(0).optional(),
  addedAt: z.string().optional(),
  notes: z.string().max(500).optional(),
});

const WatchlistPutSchema = z.object({
  items: z.array(WatchlistItemSchema).max(200),
});

const CreateAlertSchema = z.object({
  symbol: z.string().min(1).max(16),
  type: z.enum([
    'price_above',
    'price_below',
    'pct_move',
    'breaking_news',
    'insider_trade',
    'congress_trade',
    'sentiment_flip',
  ]),
  threshold: z.number().finite().nullable().optional(),
  enabled: z.boolean().optional(),
  channels: z
    .array(z.enum(['in_app', 'web_push', 'fcm']))
    .min(1)
    .optional(),
});

const PushSubscribeSchema = z.object({
  kind: z.enum(['web_push', 'fcm']),
  subscription: z.unknown(),
});

function resolveUserId(req: Request, config: AppConfig): string {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const verified = verifyAuthToken(token, config.auth.jwtSecret);
    if (verified) {
      return verified.userId;
    }
    throw new HttpError(401, 'Invalid or expired authorization token.');
  }

  const clientIdHeader = req.headers['x-client-id'];
  if (typeof clientIdHeader === 'string' && clientIdHeader.trim().length > 0) {
    return clientIdHeader.trim().slice(0, 128);
  }

  return `guest-${crypto.randomUUID()}`;
}

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res, next).catch(next);
  };
}

export function createUserRouter(
  userService: UserService,
  config: AppConfig,
): Router {
  const router = Router();

  router.get(
    '/me',
    asyncHandler(async (req, res) => {
      const userId = resolveUserId(req, config);
      const user = await userService.getProfile(userId);
      res.json({ user });
    }),
  );

  router.post(
    '/register',
    asyncHandler(async (req, res) => {
      const parsed = RegisterSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(400, 'Invalid registration payload.');
      }
      const { email, password, displayName } = parsed.data;
      const result = await userService.register(
        email,
        password,
        displayName ?? email.split('@')[0],
      );
      res.status(201).json(result);
    }),
  );

  router.post(
    '/login',
    asyncHandler(async (req, res) => {
      const parsed = LoginSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(400, 'Invalid login payload.');
      }
      const result = await userService.login(
        parsed.data.email,
        parsed.data.password,
      );
      res.json(result);
    }),
  );

  router.get(
    '/settings',
    asyncHandler(async (req, res) => {
      const userId = resolveUserId(req, config);
      const settings = await userService.getSettings(userId);
      res.json({ settings });
    }),
  );

  router.put(
    '/settings',
    asyncHandler(async (req, res) => {
      const parsed = SettingsPatchSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(400, 'Invalid settings payload.');
      }
      const userId = resolveUserId(req, config);
      const settings = await userService.updateSettings(userId, parsed.data);
      res.json({ settings });
    }),
  );

  router.get(
    '/watchlist',
    asyncHandler(async (req, res) => {
      const userId = resolveUserId(req, config);
      const items = await userService.getWatchlist(userId);
      res.json({ items });
    }),
  );

  router.put(
    '/watchlist',
    asyncHandler(async (req, res) => {
      const parsed = WatchlistPutSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(400, 'Invalid watchlist payload.');
      }
      const userId = resolveUserId(req, config);
      const items = await userService.updateWatchlist(
        userId,
        parsed.data.items.map((item, idx) => ({
          symbol: item.symbol,
          sortOrder: item.sortOrder ?? idx,
          addedAt: item.addedAt ?? new Date().toISOString(),
          ...(item.notes ? { notes: item.notes } : {}),
        })),
      );
      res.json({ items });
    }),
  );

  router.get(
    '/alerts',
    asyncHandler(async (req, res) => {
      const userId = resolveUserId(req, config);
      const alerts = await userService.getAlerts(userId);
      res.json(alerts);
    }),
  );

  router.post(
    '/alerts',
    asyncHandler(async (req, res) => {
      const parsed = CreateAlertSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(400, 'Invalid alert rule payload.');
      }
      const userId = resolveUserId(req, config);
      const rule = await userService.createAlertRule(userId, {
        symbol: parsed.data.symbol,
        type: parsed.data.type,
        threshold: parsed.data.threshold ?? null,
        enabled: parsed.data.enabled ?? true,
        channels: parsed.data.channels ?? ['in_app'],
      });
      res.status(201).json({ rule });
    }),
  );

  router.delete(
    '/alerts/:id',
    asyncHandler(async (req, res) => {
      const userId = resolveUserId(req, config);
      await userService.deleteAlertRule(userId, req.params.id);
      res.json({ ok: true });
    }),
  );

  router.post(
    '/alerts/:id/read',
    asyncHandler(async (req, res) => {
      const userId = resolveUserId(req, config);
      await userService.markAlertRead(userId, req.params.id);
      res.json({ ok: true });
    }),
  );

  router.post(
    '/push/subscribe',
    asyncHandler(async (req, res) => {
      const parsed = PushSubscribeSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(400, 'Invalid push subscription payload.');
      }
      const userId = resolveUserId(req, config);
      await userService.registerPushSubscription(userId, {
        kind: parsed.data.kind,
        subscription: parsed.data.subscription,
      });
      res.json({ ok: true });
    }),
  );

  router.get('/push/vapid-key', (_req, res) => {
    res.json({
      publicKey: config.push.vapidPublicKey ?? null,
      configured: Boolean(
        config.push.vapidPublicKey && config.push.vapidPrivateKey,
      ),
    });
  });

  return router;
}

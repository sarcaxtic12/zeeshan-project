import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import {
  HOMEPAGE_SECTION_IDS,
  normalizeHomepageLayout,
  normalizeTickerSymbol,
  type ActivityEventType,
  type AppSettings,
  type HomepageLayoutConfig,
  type UnlockStatus,
  type WatchlistItem,
} from '@meridian/shared';
import type { AppConfig } from '../config.js';
import { DEFAULT_USER_ID } from '../storage/sqlite.js';
import type { OwnerStateService, StorageAdapter } from '../types/container.js';
import {
  classifyRequestOrigin,
  getRateLimitClientKey,
  getRequestClientIp,
  parseCookies,
  timingSafeSecretEquals,
} from '../utils/security.js';
import { validateSafeRegexPattern } from '../utils/safeRegex.js';
import { requireAdminOrDirectLanOwner } from './auth.js';

function resolveUserId(req: Request): string {
  return req.user?.id ?? DEFAULT_USER_ID;
}

export const UNLOCK_COOKIE_NAME = 'meridian_unlock';

function computeCookieDigest(token: string): string {
  return crypto
    .createHmac('sha256', token)
    .update('meridian-v2-single-owner-unlock')
    .digest('hex');
}

function readHeaderValue(
  req: IncomingMessage | Request,
  name: string,
): string {
  const raw = req.headers[name.toLowerCase()];
  if (typeof raw === 'string') return raw.trim();
  if (Array.isArray(raw) && typeof raw[0] === 'string') return raw[0].trim();
  return '';
}

function recordActivitySafe(
  storage: StorageAdapter | undefined,
  req: Request,
  eventType: ActivityEventType,
  statusCode: number,
  metadata?: Record<string, unknown>,
): void {
  if (!storage) return;
  void storage
    .recordActivityLog({
      eventType,
      userId: req.user?.id ?? null,
      username: req.user?.username ?? null,
      ip: getRequestClientIp(req),
      route: `${req.method} ${req.originalUrl || req.path}`,
      statusCode,
      metadata,
    })
    .catch(() => {
      // Never block request handling on audit logging errors
    });
}

export function isRequestUnlocked(
  req: IncomingMessage | Request,
  config: AppConfig,
): boolean {
  const secret = config.serverAccessToken?.trim();
  if (!secret) {
    return true;
  }

  // Direct home LAN and direct local loopback bypass the remote Funnel passphrase gate
  const origin = classifyRequestOrigin(req);
  if (origin.accessContext === 'lan') {
    return true;
  }

  const headerToken =
    readHeaderValue(req, 'x-meridian-token') ||
    readHeaderValue(req, 'authorization').replace(/^Bearer\s+/i, '').trim();
  if (headerToken && timingSafeSecretEquals(headerToken, secret)) {
    return true;
  }

  const cookies = parseCookies(req.headers.cookie);
  const cookieVal = cookies[UNLOCK_COOKIE_NAME];
  if (cookieVal) {
    const expected = computeCookieDigest(secret);
    if (timingSafeSecretEquals(cookieVal, expected)) {
      return true;
    }
  }

  return false;
}

export function createAccessGateMiddleware(
  config: AppConfig,
  storage?: StorageAdapter,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const secret = config.serverAccessToken?.trim();
    if (!secret) {
      next();
      return;
    }

    // Health probe and unlock endpoints stay accessible so clients can detect and unlock the gate
    const rawPath = req.path || '';
    const reqPath =
      rawPath.length > 1 ? rawPath.replace(/\/+$/, '') || '/' : rawPath;
    if (
      reqPath === '/health' ||
      reqPath === '/release' ||
      reqPath === '/unlock' ||
      reqPath === '/unlock/status' ||
      reqPath === '/unlock/logout'
    ) {
      next();
      return;
    }

    if (isRequestUnlocked(req, config)) {
      next();
      return;
    }

    const origin = classifyRequestOrigin(req);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    recordActivitySafe(storage, req, 'access_blocked', 401, {
      reason: 'LOCKED',
      accessContext: origin.accessContext,
    });

    res.status(401).json({
      error: 'Meridian server access passphrase required.',
      code: 'LOCKED',
      gateEnabled: true,
      unlocked: false,
    });
  };
}

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res, next).catch(next);
  };
}

const homepageSectionIdSchema = z.enum(HOMEPAGE_SECTION_IDS);

const homepageLayoutPatchSchema = z.object({
  sectionOrder: z.array(homepageSectionIdSchema).max(20).optional(),
  visible: z
    .object({
      markets: z.boolean().optional(),
      news: z.boolean().optional(),
      portfolio: z.boolean().optional(),
      bubbleMap: z.boolean().optional(),
      events: z.boolean().optional(),
      movers: z.boolean().optional(),
      equities: z.boolean().optional(),
    })
    .optional(),
  limits: z
    .object({
      marketsCount: z.number().int().min(3).max(10).optional(),
      newsCount: z.number().int().min(1).max(6).optional(),
      bubbleCount: z.number().int().min(1).max(10).optional(),
      eventsCount: z.number().int().min(2).max(8).optional(),
      moversCount: z.number().int().min(2).max(6).optional(),
      equitiesDefaultFilter: z.enum(['focused', 'watchlist', 'all']).optional(),
    })
    .optional(),
});

const hexColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/)
  .transform((v) => v.toUpperCase());

const customThemeSchema = z.object({
  canvas: hexColorSchema,
  surface: hexColorSchema,
  accent: hexColorSchema,
});

const settingsPatchSchema = z.object({
  theme: z
    .enum([
      'daylight',
      'sand',
      'twilight',
      'midnight',
      'emerald',
      'obsidian',
      'oled',
      'system',
      'custom',
    ])
    .optional(),
  customTheme: customThemeSchema.nullable().optional(),
  glassQuality: z.enum(['auto', 'ultra', 'balanced', 'reduced']).optional(),
  contrastLevel: z.enum(['standard', 'high']).optional(),
  colorblindPalette: z.enum(['default', 'blue_orange']).optional(),
  density: z.enum(['compact', 'comfortable', 'spacious']).optional(),
  reducedMotionOverride: z.boolean().optional(),
  alwaysBlackSystemBars: z.boolean().optional(),
  overviewBubbleCount: z.number().int().min(1).max(10).optional(),
  overviewBubbleSymbols: z
    .array(
      z
        .string()
        .trim()
        .min(1)
        .max(20)
        .regex(/^[A-Za-z0-9.^_-]+$/),
    )
    .max(10)
    .optional(),
  homepageLayout: homepageLayoutPatchSchema.optional(),
  primaryCurrency: z.enum(['USD', 'CAD']).optional(),
  defaultChartRange: z
    .enum(['1D', '5D', '1M', '6M', 'YTD', '1Y', '5Y', 'MAX'])
    .optional(),
  showMovingAverages: z.boolean().optional(),
  showDrawdowns: z.boolean().optional(),
  showCatalystMarkers: z.boolean().optional(),
  discordAlertProfile: z
    .enum(['critical_only', 'high_signal', 'broad_pulse', 'custom'])
    .optional(),
  discordCategories: z
    .object({
      executive: z.boolean().optional(),
      sec_8k: z.boolean().optional(),
      anomaly: z.boolean().optional(),
      supply_chain: z.boolean().optional(),
      macro: z.boolean().optional(),
      insiders: z.boolean().optional(),
      earnings: z.boolean().optional(),
    })
    .optional(),
  quietHoursEnabled: z.boolean().optional(),
  quietHoursStartEt: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .optional(),
  quietHoursEndEt: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .optional(),
  quietHoursAllowCritical: z.boolean().optional(),
  anomalyPctThreshold: z.number().min(0.5).max(50).optional(),
  anomalyRelVolThreshold: z.number().min(1.0).max(50).optional(),
});

const watchlistItemSchema = z.object({
  symbol: z
    .string()
    .trim()
    .min(1)
    .max(20)
    .regex(/^[A-Za-z0-9.^_-]+$/),
  sortOrder: z.number().int().min(0).optional(),
  notes: z.string().max(400).nullable().optional(),
  isCustom: z.boolean().optional(),
  alertSensitivity: z.enum(['siren', 'normal', 'silent']).optional(),
  addedAt: z.string().optional(),
});

const watchlistReplaceSchema = z.union([
  z.array(watchlistItemSchema).max(200),
  z.object({
    items: z.array(watchlistItemSchema).max(200),
  }),
]);

const addCustomTickerSchema = z.object({
  symbol: z
    .string()
    .trim()
    .min(1)
    .max(20)
    .regex(/^[A-Za-z0-9.^_-]+$/),
  notes: z.string().max(400).nullable().optional(),
  alertSensitivity: z.enum(['siren', 'normal', 'silent']).optional(),
});

const portfolioUpsertSchema = z.object({
  shares: z.number().positive(),
  avgCost: z.number().min(0),
  costCurrency: z.enum(['USD', 'CAD']).optional().default('USD'),
  notes: z.string().max(400).nullable().optional(),
});

const watchTopicCreateSchema = z.object({
  query: z.string().trim().min(2).max(160),
  linkedTickers: z.array(z.string().trim().min(1).max(20)).max(20).optional(),
  severityBoost: z.number().int().min(0).max(50).optional(),
  enabled: z.boolean().optional(),
});

const noiseBlocklistCreateSchema = z.object({
  kind: z.enum(['domain', 'title_regex', 'source']),
  pattern: z.string().trim().min(2).max(240),
  reason: z.string().max(240).nullable().optional(),
});

const alertRuleCreateSchema = z.object({
  symbol: z
    .string()
    .trim()
    .min(1)
    .max(20)
    .regex(/^[A-Za-z0-9.^_-]+$/),
  type: z.enum([
    'price_above',
    'price_below',
    'pct_move',
    'critical_news',
    'sec_8k',
    'insider_cluster',
    'price_anomaly',
  ]),
  threshold: z.number().nullable().optional(),
  enabled: z.boolean().optional().default(true),
  notifyDiscord: z.boolean().optional().default(true),
});

export interface OwnerRouterDeps {
  config: AppConfig;
  ownerState: OwnerStateService;
  storage?: StorageAdapter;
}

export function createOwnerRouter(deps: OwnerRouterDeps): Router {
  const router = Router();
  const { config, ownerState, storage } = deps;

  const unlockRateLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: 10,
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false, trustProxy: false },
    keyGenerator: (req) => getRateLimitClientKey(req),
    handler: (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Pragma', 'no-cache');
      recordActivitySafe(storage, req, 'unlock_rejected', 429, {
        reason: 'RATE_LIMITED',
      });
      res.status(429).json({
        error:
          'Too many failed unlock attempts. Please wait 15 minutes before trying again.',
        code: 'RATE_LIMITED',
      });
    },
  });

  // Optional Remote Passphrase Access Gate (automatically bypassed on direct LAN / loopback)
  router.get('/unlock/status', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    const gateEnabled = Boolean(config.serverAccessToken?.trim());
    const origin = classifyRequestOrigin(req);
    const bypassedOnLan = gateEnabled && origin.accessContext === 'lan';
    const status: UnlockStatus = {
      gateEnabled,
      unlocked: !gateEnabled || isRequestUnlocked(req, config),
      bypassedOnLan,
      accessContext: origin.accessContext,
    };
    res.json(status);
  });

  router.post('/unlock', unlockRateLimiter, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    const origin = classifyRequestOrigin(req);
    const secret = config.serverAccessToken?.trim();
    if (!secret) {
      res.json({
        gateEnabled: false,
        unlocked: true,
        bypassedOnLan: false,
        accessContext: origin.accessContext,
      } satisfies UnlockStatus);
      return;
    }

    const token =
      typeof req.body?.token === 'string'
        ? req.body.token.trim()
        : typeof req.body?.passphrase === 'string'
          ? req.body.passphrase.trim()
          : '';

    if (!token || !timingSafeSecretEquals(token, secret)) {
      recordActivitySafe(storage, req, 'unlock_rejected', 401, {
        accessContext: origin.accessContext,
      });
      res.status(401).json({
        error: 'Invalid access passphrase.',
        code: 'INVALID_ACCESS_TOKEN',
        gateEnabled: true,
        unlocked: false,
      });
      return;
    }

    const digest = computeCookieDigest(secret);
    const maxAgeSec = 30 * 24 * 60 * 60;
    const isSecure = Boolean(req.secure);
    res.setHeader(
      'Set-Cookie',
      `${UNLOCK_COOKIE_NAME}=${encodeURIComponent(digest)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${isSecure ? '; Secure' : ''}`,
    );
    recordActivitySafe(storage, req, 'unlock_success', 200, {
      accessContext: origin.accessContext,
    });
    res.json({
      gateEnabled: true,
      unlocked: true,
      bypassedOnLan: origin.accessContext === 'lan',
      accessContext: origin.accessContext,
    } satisfies UnlockStatus);
  });

  router.post('/unlock/logout', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader(
      'Set-Cookie',
      `${UNLOCK_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${req.secure ? '; Secure' : ''}`,
    );
    const gateEnabled = Boolean(config.serverAccessToken?.trim());
    const origin = classifyRequestOrigin(req);
    const bypassedOnLan = gateEnabled && origin.accessContext === 'lan';
    res.json({
      gateEnabled,
      unlocked: !gateEnabled || bypassedOnLan,
      bypassedOnLan,
      accessContext: origin.accessContext,
    } satisfies UnlockStatus);
  });

  // Settings (Per-User / Default Owner)
  router.get(
    '/settings',
    asyncHandler(async (req, res) => {
      const settings = await ownerState.getSettings(resolveUserId(req));
      res.json(settings);
    }),
  );

  router.put(
    '/settings',
    asyncHandler(async (req, res) => {
      const parsed = settingsPatchSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid settings payload',
          details: parsed.error.flatten(),
        });
        return;
      }

      const userId = resolveUserId(req);
      const current = await ownerState.getSettings(userId);
      const currentLayout = normalizeHomepageLayout(current.homepageLayout);
      const { homepageLayout: patchLayout, ...restPatchData } = parsed.data;
      const patchBubbleFromTop = restPatchData.overviewBubbleCount;
      const patchBubbleFromLayout = patchLayout?.limits?.bubbleCount;

      let resolvedBubbleCount: number | undefined;
      if (
        patchBubbleFromLayout !== undefined &&
        patchBubbleFromTop !== undefined
      ) {
        const currentBubbleCount =
          current.overviewBubbleCount ?? currentLayout.limits.bubbleCount;
        resolvedBubbleCount =
          patchBubbleFromLayout !== currentBubbleCount
            ? patchBubbleFromLayout
            : patchBubbleFromTop;
      } else if (patchBubbleFromLayout !== undefined) {
        resolvedBubbleCount = patchBubbleFromLayout;
      } else if (patchBubbleFromTop !== undefined) {
        resolvedBubbleCount = patchBubbleFromTop;
      }

      let mergedHomepageLayout: HomepageLayoutConfig | undefined;
      if (patchLayout !== undefined || resolvedBubbleCount !== undefined) {
        const mergedVisible = { ...currentLayout.visible };
        if (patchLayout?.visible) {
          for (const id of HOMEPAGE_SECTION_IDS) {
            const nextVal = patchLayout.visible[id];
            if (typeof nextVal === 'boolean') {
              mergedVisible[id] = nextVal;
            }
          }
        }
        const mergedLimits = {
          ...currentLayout.limits,
          ...(patchLayout?.limits
            ? Object.fromEntries(
                Object.entries(patchLayout.limits).filter(
                  ([, val]) => val !== undefined,
                ),
              )
            : {}),
          ...(resolvedBubbleCount !== undefined
            ? { bubbleCount: resolvedBubbleCount }
            : {}),
        };
        mergedHomepageLayout = normalizeHomepageLayout({
          sectionOrder: patchLayout?.sectionOrder ?? currentLayout.sectionOrder,
          visible: mergedVisible,
          limits: mergedLimits,
        });
      }

      const patch: Partial<AppSettings> = {
        ...restPatchData,
        ...(resolvedBubbleCount !== undefined
          ? { overviewBubbleCount: resolvedBubbleCount }
          : {}),
        ...(mergedHomepageLayout !== undefined
          ? { homepageLayout: mergedHomepageLayout }
          : {}),
        discordCategories: restPatchData.discordCategories
          ? {
              ...current.discordCategories,
              ...restPatchData.discordCategories,
            }
          : undefined,
      };
      const updated = await ownerState.updateSettings(patch, userId);
      recordActivitySafe(storage, req, 'settings_mutation', 200, {
        fields: Object.keys(parsed.data),
      });
      res.json(updated);
    }),
  );

  // Watchlist
  router.get(
    '/watchlist',
    asyncHandler(async (req, res) => {
      const items = await ownerState.getWatchlist(resolveUserId(req));
      res.json({ items });
    }),
  );

  router.put(
    '/watchlist',
    asyncHandler(async (req, res) => {
      const parsed = watchlistReplaceSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid watchlist payload',
          details: parsed.error.flatten(),
        });
        return;
      }

      const rawItems = Array.isArray(parsed.data)
        ? parsed.data
        : parsed.data.items;
      const nowIso = new Date().toISOString();
      const normalized: WatchlistItem[] = rawItems.map((item, idx) => ({
        symbol: normalizeTickerSymbol(item.symbol),
        sortOrder: item.sortOrder ?? idx,
        notes: item.notes ?? null,
        isCustom: item.isCustom ?? false,
        alertSensitivity: item.alertSensitivity ?? 'normal',
        addedAt: item.addedAt ?? nowIso,
      }));

      const items = await ownerState.updateWatchlist(
        normalized,
        resolveUserId(req),
      );
      recordActivitySafe(storage, req, 'watchlist_mutation', 200, {
        action: 'replace',
        count: items.length,
      });
      res.json({ items });
    }),
  );

  router.post(
    '/watchlist/add-custom',
    asyncHandler(async (req, res) => {
      const parsed = addCustomTickerSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid custom ticker payload',
          details: parsed.error.flatten(),
        });
        return;
      }

      const userId = resolveUserId(req);
      const added = await ownerState.addWatchlistTicker(
        {
          symbol: parsed.data.symbol,
          notes: parsed.data.notes ?? null,
          alertSensitivity: parsed.data.alertSensitivity ?? 'normal',
          isCustom: true,
        },
        userId,
      );
      const items = await ownerState.getWatchlist(userId);
      recordActivitySafe(storage, req, 'watchlist_mutation', 201, {
        action: 'add',
        symbol: added.item.symbol,
      });
      res.status(201).json({
        item: added.item,
        profile: added.profile,
        quote: added.quote,
        items,
      });
    }),
  );

  router.delete(
    '/watchlist/:symbol',
    asyncHandler(async (req, res) => {
      const symbol = normalizeTickerSymbol(decodeURIComponent(req.params.symbol));
      if (!symbol) {
        res.status(400).json({ error: 'Invalid ticker symbol' });
        return;
      }
      const items = await ownerState.removeWatchlistTicker(
        symbol,
        resolveUserId(req),
      );
      recordActivitySafe(storage, req, 'watchlist_mutation', 200, {
        action: 'remove',
        symbol,
      });
      res.json({ items });
    }),
  );

  // Portfolio Tracker (Dual USD/CAD)
  router.get(
    '/portfolio',
    asyncHandler(async (req, res) => {
      const summary = await ownerState.getPortfolio(resolveUserId(req));
      res.json(summary);
    }),
  );

  router.put(
    '/portfolio/:symbol',
    asyncHandler(async (req, res) => {
      const symbol = normalizeTickerSymbol(decodeURIComponent(req.params.symbol));
      if (!symbol || !/^[A-Z0-9.^_-]{1,20}$/.test(symbol)) {
        res.status(400).json({ error: 'Invalid ticker symbol' });
        return;
      }

      const parsed = portfolioUpsertSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid portfolio position payload',
          details: parsed.error.flatten(),
        });
        return;
      }

      const summary = await ownerState.upsertPortfolioPosition(
        {
          symbol,
          shares: parsed.data.shares,
          avgCost: parsed.data.avgCost,
          costCurrency: parsed.data.costCurrency,
          notes: parsed.data.notes ?? null,
        },
        resolveUserId(req),
      );

      const position =
        summary.positions.find((p) => p.position.symbol === symbol)?.position ??
        null;
      recordActivitySafe(storage, req, 'portfolio_mutation', 200, {
        action: 'upsert',
        symbol,
        shares: parsed.data.shares,
      });
      res.json({ position, summary });
    }),
  );

  router.delete(
    '/portfolio/:symbol',
    asyncHandler(async (req, res) => {
      const symbol = normalizeTickerSymbol(decodeURIComponent(req.params.symbol));
      if (!symbol) {
        res.status(400).json({ error: 'Invalid ticker symbol' });
        return;
      }
      const summary = await ownerState.deletePortfolioPosition(
        symbol,
        resolveUserId(req),
      );
      recordActivitySafe(storage, req, 'portfolio_mutation', 200, {
        action: 'delete',
        symbol,
      });
      res.json({ ok: true, summary });
    }),
  );

  // Custom Watch Topics (Keywords / Entities)
  router.get(
    '/topics',
    asyncHandler(async (req, res) => {
      const topics = await ownerState.getCustomWatchTopics(resolveUserId(req));
      res.json({ topics });
    }),
  );

  router.post(
    '/topics',
    asyncHandler(async (req, res) => {
      const parsed = watchTopicCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid watch topic payload',
          details: parsed.error.flatten(),
        });
        return;
      }

      const topic = await ownerState.addCustomWatchTopic(
        {
          query: parsed.data.query,
          linkedTickers: parsed.data.linkedTickers ?? [],
          severityBoost: parsed.data.severityBoost ?? 15,
          enabled: parsed.data.enabled ?? true,
        },
        resolveUserId(req),
      );
      res.status(201).json(topic);
    }),
  );

  router.delete(
    '/topics/:id',
    asyncHandler(async (req, res) => {
      const id = req.params.id?.trim();
      if (!id) {
        res.status(400).json({ error: 'Invalid topic id' });
        return;
      }
      await ownerState.deleteCustomWatchTopic(id, resolveUserId(req));
      res.status(204).end();
    }),
  );

  // Noise Blocklist (Self-Improving Clickbait / False-Alarm Shield)
  router.get(
    '/noise-blocklist',
    asyncHandler(async (_req, res) => {
      const entries = await ownerState.getNoiseBlocklist();
      res.json({ entries });
    }),
  );

  router.post(
    '/noise-blocklist',
    requireAdminOrDirectLanOwner,
    asyncHandler(async (req, res) => {
      const parsed = noiseBlocklistCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid noise blocklist payload',
          details: parsed.error.flatten(),
        });
        return;
      }

      if (parsed.data.kind === 'title_regex') {
        const validation = validateSafeRegexPattern(parsed.data.pattern);
        if (!validation.ok) {
          res.status(400).json({
            error: validation.error,
            code: 'UNSAFE_REGEX_PATTERN',
          });
          return;
        }
      }

      const entry = await ownerState.addNoiseBlocklistEntry({
        kind: parsed.data.kind,
        pattern: parsed.data.pattern,
        reason: parsed.data.reason ?? null,
      });
      res.status(201).json(entry);
    }),
  );

  router.delete(
    '/noise-blocklist/:id',
    requireAdminOrDirectLanOwner,
    asyncHandler(async (req, res) => {
      const id = req.params.id?.trim();
      if (!id) {
        res.status(400).json({ error: 'Invalid blocklist entry id' });
        return;
      }
      await ownerState.deleteNoiseBlocklistEntry(id);
      res.status(204).end();
    }),
  );

  // Alerts (Rules + Alert History)
  router.get(
    '/alerts',
    asyncHandler(async (req, res) => {
      const data = await ownerState.getAlerts(resolveUserId(req));
      res.json(data);
    }),
  );

  router.post(
    '/alerts',
    asyncHandler(async (req, res) => {
      const parsed = alertRuleCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid alert rule payload',
          details: parsed.error.flatten(),
        });
        return;
      }

      const rule = await ownerState.createAlertRule(
        {
          symbol: normalizeTickerSymbol(parsed.data.symbol),
          type: parsed.data.type,
          threshold: parsed.data.threshold ?? null,
          enabled: parsed.data.enabled,
          notifyDiscord: parsed.data.notifyDiscord,
        },
        resolveUserId(req),
      );
      recordActivitySafe(storage, req, 'alert_mutation', 201, {
        action: 'create_rule',
        symbol: rule.symbol,
        type: rule.type,
      });
      res.status(201).json(rule);
    }),
  );

  router.delete(
    '/alerts/:id',
    asyncHandler(async (req, res) => {
      const id = req.params.id?.trim();
      if (!id) {
        res.status(400).json({ error: 'Invalid alert rule id' });
        return;
      }
      await ownerState.deleteAlertRule(id, resolveUserId(req));
      recordActivitySafe(storage, req, 'alert_mutation', 204, {
        action: 'delete_rule',
        ruleId: id,
      });
      res.status(204).end();
    }),
  );

  router.post(
    '/alerts/:id/read',
    asyncHandler(async (req, res) => {
      const id = req.params.id?.trim();
      if (!id) {
        res.status(400).json({ error: 'Invalid alert event id' });
        return;
      }
      await ownerState.markAlertRead(id, resolveUserId(req));
      recordActivitySafe(storage, req, 'alert_mutation', 200, {
        action: 'mark_read',
        eventId: id,
      });
      res.json({ ok: true });
    }),
  );

  return router;
}

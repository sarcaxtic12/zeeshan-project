import crypto from 'node:crypto';
import webpush from 'web-push';
import {
  getTickerProfile,
  type AlertEvent,
  type AlertRule,
  type AuthUser,
  type UserSettings,
  type WatchlistItem,
} from '@meridian/shared';
import type { AppConfig } from '../config.js';
import { HttpError } from '../pipelines/market/service.js';
import type {
  CacheAdapter,
  MarketService,
  PushSubscriptionRecord,
  RealtimeHub,
  StorageAdapter,
  UserService,
} from '../types/container.js';

const DEFAULT_SETTINGS: UserSettings = {
  theme: 'dark',
  primaryCurrency: 'USD',
  defaultChartRange: '1Y',
  showMovingAverages: true,
  showDrawdowns: false,
  pushNotificationsEnabled: false,
};

const ALERT_COOLDOWN_MS = 15 * 60_000;
const JWT_TTL_SECONDS = 30 * 24 * 3600;

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

interface JwtPayload {
  sub: string;
  email?: string | null;
  iat: number;
  exp: number;
}

export function signAuthToken(
  user: AuthUser,
  secret: string,
  ttlSeconds = JWT_TTL_SECONDS,
): string {
  const header = Buffer.from(
    JSON.stringify({ alg: 'HS256', typ: 'JWT' }),
  ).toString('base64url');
  const nowSec = Math.floor(Date.now() / 1000);
  const payloadObj: JwtPayload = {
    sub: user.id,
    email: user.email ?? null,
    iat: nowSec,
    exp: nowSec + ttlSeconds,
  };
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const signingInput = `${header}.${payload}`;
  const signature = crypto
    .createHmac('sha256', secret)
    .update(signingInput)
    .digest('base64url');
  return `${signingInput}.${signature}`;
}

export function verifyAuthToken(
  token: string,
  secret: string,
): { userId: string } | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, sig] = parts;
  if (!header || !payload || !sig) return null;

  const signingInput = `${header}.${payload}`;
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(signingInput)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (
    sigBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(sigBuf, expectedBuf)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8'),
    ) as JwtPayload;
    if (
      typeof parsed.sub !== 'string' ||
      parsed.sub.length === 0 ||
      typeof parsed.exp !== 'number' ||
      parsed.exp < Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return { userId: parsed.sub };
  } catch {
    return null;
  }
}

export interface PushDispatcher {
  sendWebPush(
    sub: PushSubscriptionRecord,
    event: AlertEvent,
  ): Promise<void>;
  sendFcm(sub: PushSubscriptionRecord, event: AlertEvent): Promise<void>;
}

function createDefaultPushDispatcher(config: AppConfig): PushDispatcher {
  let vapidConfigured = false;
  if (config.push.vapidPublicKey && config.push.vapidPrivateKey) {
    try {
      webpush.setVapidDetails(
        config.push.vapidSubject,
        config.push.vapidPublicKey,
        config.push.vapidPrivateKey,
      );
      vapidConfigured = true;
    } catch {
      vapidConfigured = false;
    }
  }

  return {
    async sendWebPush(
      sub: PushSubscriptionRecord,
      event: AlertEvent,
    ): Promise<void> {
      if (!vapidConfigured) return;
      try {
        const parsedSub = JSON.parse(
          sub.payloadJson,
        ) as webpush.PushSubscription;
        await webpush.sendNotification(
          parsedSub,
          JSON.stringify({
            title: event.title,
            body: event.message,
            symbol: event.symbol,
            alertId: event.id,
            url: `/stock/${encodeURIComponent(event.symbol)}`,
          }),
        );
      } catch {
        // Ignore expired or unreachable push endpoints
      }
    },

    async sendFcm(
      sub: PushSubscriptionRecord,
      event: AlertEvent,
    ): Promise<void> {
      const serverKey = config.push.fcmServerKey;
      if (!serverKey) return;
      try {
        await fetch('https://fcm.googleapis.com/fcm/send', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `key=${serverKey}`,
          },
          body: JSON.stringify({
            to: sub.endpointOrToken,
            notification: {
              title: event.title,
              body: event.message,
            },
            data: {
              symbol: event.symbol,
              alertId: event.id,
              type: event.type,
            },
          }),
          signal: AbortSignal.timeout(4000),
        });
      } catch {
        // Non-fatal push error
      }
    },
  };
}

export function createUserService(deps: {
  storage: StorageAdapter;
  cache: CacheAdapter;
  realtime: RealtimeHub;
  market: MarketService;
  config: AppConfig;
  pushDispatcher?: PushDispatcher;
}): UserService {
  const dispatcher =
    deps.pushDispatcher ?? createDefaultPushDispatcher(deps.config);

  async function ensureUser(userId: string): Promise<AuthUser> {
    const existing = await deps.storage.getUserById(userId);
    if (existing) {
      const { passwordHash: _omit, ...user } = existing;
      return user;
    }
    return deps.storage.getOrCreateGuestUser(userId);
  }

  async function getProfile(userId: string): Promise<AuthUser> {
    return ensureUser(userId);
  }

  async function register(
    email: string,
    password: string,
    displayName: string,
  ): Promise<{ user: AuthUser; token: string }> {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !normalizedEmail.includes('@')) {
      throw new HttpError(400, 'A valid email address is required.');
    }
    if (password.length < 8) {
      throw new HttpError(400, 'Password must be at least 8 characters.');
    }

    const existing = await deps.storage.getUserByEmail(normalizedEmail);
    if (existing) {
      throw new HttpError(409, 'An account with this email already exists.');
    }

    const user = await deps.storage.createUser({
      id: crypto.randomUUID(),
      email: normalizedEmail,
      displayName: displayName.trim() || normalizedEmail.split('@')[0],
      passwordHash: hashPassword(password),
    });

    const token = signAuthToken(user, deps.config.auth.jwtSecret);
    return { user, token };
  }

  async function login(
    email: string,
    password: string,
  ): Promise<{ user: AuthUser; token: string }> {
    const normalizedEmail = email.trim().toLowerCase();
    const record = await deps.storage.getUserByEmail(normalizedEmail);
    if (!record || !record.passwordHash) {
      throw new HttpError(401, 'Invalid email or password.');
    }
    if (!verifyPassword(password, record.passwordHash)) {
      throw new HttpError(401, 'Invalid email or password.');
    }

    const { passwordHash: _omit, ...user } = record;
    const token = signAuthToken(user, deps.config.auth.jwtSecret);
    return { user, token };
  }

  async function getSettings(userId: string): Promise<UserSettings> {
    await ensureUser(userId);
    const stored = await deps.storage.getUserSettings(userId);
    return stored ? { ...DEFAULT_SETTINGS, ...stored } : { ...DEFAULT_SETTINGS };
  }

  async function updateSettings(
    userId: string,
    patch: Partial<UserSettings>,
  ): Promise<UserSettings> {
    const current = await getSettings(userId);
    const updated: UserSettings = {
      ...current,
      ...patch,
    };
    await deps.storage.upsertUserSettings(userId, updated);
    return updated;
  }

  async function getWatchlist(userId: string): Promise<WatchlistItem[]> {
    await ensureUser(userId);
    return deps.storage.getWatchlist(userId);
  }

  async function updateWatchlist(
    userId: string,
    items: WatchlistItem[],
  ): Promise<WatchlistItem[]> {
    await ensureUser(userId);
    const seen = new Set<string>();
    const normalized: WatchlistItem[] = [];

    for (const item of items) {
      const upper = item.symbol.trim().toUpperCase();
      if (!upper || seen.has(upper)) continue;
      if (!getTickerProfile(upper)) continue;
      seen.add(upper);
      normalized.push({
        symbol: upper,
        sortOrder: normalized.length,
        addedAt: item.addedAt || new Date().toISOString(),
        ...(item.notes ? { notes: item.notes } : {}),
      });
    }

    await deps.storage.replaceWatchlist(userId, normalized);
    return normalized;
  }

  async function getAlerts(
    userId: string,
  ): Promise<{ rules: AlertRule[]; events: AlertEvent[] }> {
    await ensureUser(userId);
    const [rules, events] = await Promise.all([
      deps.storage.getAlertRules(userId),
      deps.storage.getAlertEvents(userId, 100),
    ]);
    return { rules, events };
  }

  async function createAlertRule(
    userId: string,
    input: Omit<AlertRule, 'id' | 'userId' | 'createdAt'>,
  ): Promise<AlertRule> {
    await ensureUser(userId);
    const upperSymbol = input.symbol.trim().toUpperCase();
    if (!getTickerProfile(upperSymbol)) {
      throw new HttpError(400, `Unknown ticker symbol: ${input.symbol}`);
    }

    const rule: AlertRule = {
      id: crypto.randomUUID(),
      userId,
      symbol: upperSymbol,
      type: input.type,
      threshold: input.threshold ?? null,
      enabled: input.enabled ?? true,
      channels:
        input.channels && input.channels.length > 0
          ? input.channels
          : ['in_app'],
      createdAt: new Date().toISOString(),
      lastTriggeredAt: null,
    };

    await deps.storage.upsertAlertRule(rule);
    return rule;
  }

  async function deleteAlertRule(
    userId: string,
    ruleId: string,
  ): Promise<void> {
    await ensureUser(userId);
    await deps.storage.deleteAlertRule(userId, ruleId);
  }

  async function markAlertRead(
    userId: string,
    eventId: string,
  ): Promise<void> {
    await ensureUser(userId);
    await deps.storage.markAlertRead(userId, eventId);
  }

  async function registerPushSubscription(
    userId: string,
    payload: { kind: 'web_push' | 'fcm'; subscription: unknown },
  ): Promise<void> {
    await ensureUser(userId);

    let endpointOrToken = '';
    if (payload.kind === 'web_push') {
      const subObj = payload.subscription as { endpoint?: string } | null;
      endpointOrToken = subObj?.endpoint?.trim() ?? '';
    } else {
      if (typeof payload.subscription === 'string') {
        endpointOrToken = payload.subscription.trim();
      } else {
        const subObj = payload.subscription as { token?: string } | null;
        endpointOrToken = subObj?.token?.trim() ?? '';
      }
    }

    if (!endpointOrToken) {
      throw new HttpError(400, 'Invalid push subscription endpoint or token.');
    }

    const record: PushSubscriptionRecord = {
      id: crypto.randomUUID(),
      userId,
      kind: payload.kind,
      endpointOrToken,
      payloadJson: JSON.stringify(payload.subscription),
      createdAt: new Date().toISOString(),
    };

    await deps.storage.savePushSubscription(record);
  }

  async function dispatchPushNotifications(
    rule: AlertRule,
    event: AlertEvent,
  ): Promise<void> {
    const wantsWebPush = rule.channels.includes('web_push');
    const wantsFcm = rule.channels.includes('fcm');
    if (!wantsWebPush && !wantsFcm) return;

    const subs = await deps.storage.getPushSubscriptions(rule.userId);
    for (const sub of subs) {
      if (sub.kind === 'web_push' && wantsWebPush) {
        await dispatcher.sendWebPush(sub, event);
      } else if (sub.kind === 'fcm' && wantsFcm) {
        await dispatcher.sendFcm(sub, event);
      }
    }
  }

  async function evaluateRule(
    rule: AlertRule,
    nowMs: number,
  ): Promise<AlertEvent | null> {
    const quote = await deps.market.getQuote(rule.symbol);

    switch (rule.type) {
      case 'price_above': {
        if (!quote || rule.threshold == null) return null;
        if (quote.priceUsd >= rule.threshold) {
          return {
            id: crypto.randomUUID(),
            ruleId: rule.id,
            userId: rule.userId,
            symbol: rule.symbol,
            type: rule.type,
            title: `${rule.symbol} crossed above $${rule.threshold.toFixed(2)}`,
            message: `${rule.symbol} is trading at $${quote.priceUsd.toFixed(2)} USD ($${quote.priceCad.toFixed(2)} CAD).`,
            triggeredAt: new Date(nowMs).toISOString(),
            read: false,
            metadata: { priceUsd: quote.priceUsd, threshold: rule.threshold },
          };
        }
        return null;
      }

      case 'price_below': {
        if (!quote || rule.threshold == null) return null;
        if (quote.priceUsd <= rule.threshold) {
          return {
            id: crypto.randomUUID(),
            ruleId: rule.id,
            userId: rule.userId,
            symbol: rule.symbol,
            type: rule.type,
            title: `${rule.symbol} dropped below $${rule.threshold.toFixed(2)}`,
            message: `${rule.symbol} is trading at $${quote.priceUsd.toFixed(2)} USD ($${quote.priceCad.toFixed(2)} CAD).`,
            triggeredAt: new Date(nowMs).toISOString(),
            read: false,
            metadata: { priceUsd: quote.priceUsd, threshold: rule.threshold },
          };
        }
        return null;
      }

      case 'pct_move': {
        if (!quote) return null;
        const thresholdPct = Math.abs(rule.threshold ?? 5);
        if (Math.abs(quote.changePct) >= thresholdPct) {
          const dir = quote.changePct >= 0 ? '+' : '';
          return {
            id: crypto.randomUUID(),
            ruleId: rule.id,
            userId: rule.userId,
            symbol: rule.symbol,
            type: rule.type,
            title: `${rule.symbol} moved ${dir}${quote.changePct.toFixed(2)}%`,
            message: `${rule.symbol} price reached $${quote.priceUsd.toFixed(2)} USD (${dir}${quote.changePct.toFixed(2)}% on the day).`,
            triggeredAt: new Date(nowMs).toISOString(),
            read: false,
            metadata: { changePct: quote.changePct, thresholdPct },
          };
        }
        return null;
      }

      case 'breaking_news': {
        const sinceIso = rule.lastTriggeredAt ?? rule.createdAt;
        const { articles } = await deps.storage.getNewsArticles({
          symbol: rule.symbol,
          sinceIso,
          limit: 3,
        });
        const latest = articles[0];
        if (!latest) return null;
        const seenKey = `alert:seen:${rule.id}:${latest.id}`;
        if (await deps.cache.get<boolean>(seenKey)) return null;
        await deps.cache.set(seenKey, true, 86_400);
        return {
          id: crypto.randomUUID(),
          ruleId: rule.id,
          userId: rule.userId,
          symbol: rule.symbol,
          type: rule.type,
          title: `Breaking ${rule.symbol} news (${latest.source})`,
          message: latest.title,
          triggeredAt: new Date(nowMs).toISOString(),
          read: false,
          metadata: { articleId: latest.id, sentiment: latest.sentiment },
        };
      }

      case 'insider_trade': {
        const trades = await deps.storage.getInsiderTrades({
          symbol: rule.symbol,
          limit: 5,
        });
        const minVal = rule.threshold ?? 250_000;
        const sinceDate = (rule.lastTriggeredAt ?? rule.createdAt).slice(0, 10);
        const match = trades.find(
          (t) =>
            (t.isNotable || t.totalValueUsd >= minVal) &&
            t.filingDate >= sinceDate,
        );
        if (!match) return null;
        const seenKey = `alert:seen:${rule.id}:${match.id}`;
        if (await deps.cache.get<boolean>(seenKey)) return null;
        await deps.cache.set(seenKey, true, 7 * 86_400);
        return {
          id: crypto.randomUUID(),
          ruleId: rule.id,
          userId: rule.userId,
          symbol: rule.symbol,
          type: rule.type,
          title: `Notable ${rule.symbol} Form 4 insider ${match.transactionType}`,
          message: `${match.insiderName} (${match.role}) ${match.transactionType.toLowerCase()} ${match.shares.toLocaleString()} shares ($${Math.round(match.totalValueUsd).toLocaleString()}).`,
          triggeredAt: new Date(nowMs).toISOString(),
          read: false,
          metadata: { tradeId: match.id },
        };
      }

      case 'congress_trade': {
        const trades = await deps.storage.getCongressTrades({
          symbol: rule.symbol,
          limit: 5,
        });
        const sinceDate = (rule.lastTriggeredAt ?? rule.createdAt).slice(0, 10);
        const match = trades.find((t) => t.disclosureDate >= sinceDate);
        if (!match) return null;
        const seenKey = `alert:seen:${rule.id}:${match.id}`;
        if (await deps.cache.get<boolean>(seenKey)) return null;
        await deps.cache.set(seenKey, true, 7 * 86_400);
        return {
          id: crypto.randomUUID(),
          ruleId: rule.id,
          userId: rule.userId,
          symbol: rule.symbol,
          type: rule.type,
          title: `Congressional STOCK Act filing: ${rule.symbol}`,
          message: `${match.politician} (${match.chamber}-${match.party}) disclosed ${match.transactionType.toLowerCase()} (${match.amountRange}).`,
          triggeredAt: new Date(nowMs).toISOString(),
          read: false,
          metadata: { tradeId: match.id },
        };
      }

      case 'sentiment_flip': {
        const snap = await deps.storage.getSentimentSnapshot(rule.symbol);
        if (!snap) return null;
        const cacheKey = `alert:sentiment:${rule.id}:${rule.symbol}`;
        const prev = await deps.cache.get<string>(cacheKey);
        await deps.cache.set(cacheKey, snap.overallLabel, 7 * 86_400);
        if (!prev || prev === snap.overallLabel) {
          return null;
        }
        return {
          id: crypto.randomUUID(),
          ruleId: rule.id,
          userId: rule.userId,
          symbol: rule.symbol,
          type: rule.type,
          title: `${rule.symbol} sentiment flipped to ${snap.overallLabel}`,
          message: `${rule.symbol} aggregate sentiment shifted from ${prev} to ${snap.overallLabel} (score ${snap.overallScore.toFixed(2)}).`,
          triggeredAt: new Date(nowMs).toISOString(),
          read: false,
          metadata: {
            previous: prev,
            current: snap.overallLabel,
            score: snap.overallScore,
          },
        };
      }

      default:
        return null;
    }
  }

  async function evaluateAlerts(): Promise<AlertEvent[]> {
    const rules = await deps.storage.getAlertRules();
    const nowMs = Date.now();
    const triggeredEvents: AlertEvent[] = [];

    for (const rule of rules) {
      if (!rule.enabled) continue;
      if (rule.lastTriggeredAt) {
        const lastMs = Date.parse(rule.lastTriggeredAt);
        if (Number.isFinite(lastMs) && nowMs - lastMs < ALERT_COOLDOWN_MS) {
          continue;
        }
      }

      const event = await evaluateRule(rule, nowMs);
      if (!event) continue;

      await deps.storage.saveAlertEvent(event);
      await deps.storage.upsertAlertRule({
        ...rule,
        lastTriggeredAt: event.triggeredAt,
      });

      deps.realtime.sendToUser(rule.userId, {
        type: 'alert_triggered',
        timestamp: event.triggeredAt,
        alert: event,
      });

      await dispatchPushNotifications(rule, event);
      triggeredEvents.push(event);
    }

    return triggeredEvents;
  }

  return {
    getProfile,
    register,
    login,
    getSettings,
    updateSettings,
    getWatchlist,
    updateWatchlist,
    getAlerts,
    createAlertRule,
    deleteAlertRule,
    markAlertRead,
    registerPushSubscription,
    evaluateAlerts,
  };
}

import crypto from 'node:crypto';
import {
  TOP_12_BELLWETHERS,
  computePortfolioSummary,
  getTickerProfile,
  isTop12Symbol,
  normalizeTickerSymbol,
  type AlertEvent,
  type AlertRule,
  type AppSettings,
  type CompanyProfile,
  type CurrencyCode,
  type CustomWatchTopic,
  type NoiseBlocklistEntry,
  type NoiseBlocklistKind,
  type PortfolioPosition,
  type PortfolioSummary,
  type Quote,
  type StateSyncDomain,
  type WatchlistAlertSensitivity,
  type WatchlistItem,
} from '@meridian/shared';
import type {
  MarketService,
  OwnerStateService,
  RealtimeHub,
  StorageAdapter,
} from '../types/container.js';

export interface CreateOwnerStateServiceDeps {
  storage: StorageAdapter;
  realtime: RealtimeHub;
  getMarketService?: () => MarketService | undefined;
}

export function createOwnerStateService(
  deps: CreateOwnerStateServiceDeps,
): OwnerStateService {
  function broadcastSync(domain: StateSyncDomain): void {
    deps.realtime.broadcast({
      type: 'state_sync',
      timestamp: new Date().toISOString(),
      domain,
    });
  }

  async function getSettings(): Promise<AppSettings> {
    return deps.storage.getAppSettings();
  }

  async function updateSettings(
    patch: Partial<AppSettings>,
  ): Promise<AppSettings> {
    const updated = await deps.storage.updateAppSettings(patch);
    broadcastSync('settings');
    return updated;
  }

  async function getWatchlist(): Promise<WatchlistItem[]> {
    return deps.storage.getWatchlist();
  }

  async function updateWatchlist(
    items: readonly WatchlistItem[],
  ): Promise<WatchlistItem[]> {
    const updated = await deps.storage.replaceWatchlist(items);
    broadcastSync('watchlist');
    return updated;
  }

  async function addWatchlistTicker(input: {
    symbol: string;
    notes?: string | null;
    alertSensitivity?: WatchlistAlertSensitivity;
    isCustom?: boolean;
  }): Promise<{
    item: WatchlistItem;
    profile: CompanyProfile;
    quote: Quote | null;
  }> {
    const canonical = normalizeTickerSymbol(input.symbol);
    if (!canonical || !/^[A-Z0-9.^=-]{1,16}$/.test(canonical)) {
      throw new Error(`Invalid ticker symbol: ${input.symbol}`);
    }

    const marketService = deps.getMarketService?.();
    let profile: CompanyProfile | null =
      getTickerProfile(canonical) ??
      (await deps.storage.getTicker(canonical));
    let quote: Quote | null = await deps.storage.getQuote(canonical);

    if (marketService && (!profile || !isTop12Symbol(canonical))) {
      const onboarded = await marketService.onboardCustomSymbol(canonical);
      profile = onboarded.profile;
      quote = onboarded.quote ?? quote;
    }

    if (!profile) {
      profile = {
        symbol: canonical,
        name: canonical,
        sector: canonical.endsWith('.TO') ? 'Canadian Equity / ETF' : 'Custom',
        industry: 'Tracked Custom Security',
        cik: '',
        description: `Custom tracked security ${canonical}.`,
        aliases: [canonical],
        baselinePrice: 0,
        marketCapBillions: 0,
        peRatio: null,
        dividendYield: 0,
        fiftyTwoWeekLow: 0,
        fiftyTwoWeekHigh: 0,
        nextEarningsDate: null,
        currency: canonical.endsWith('.TO') ? 'CAD' : 'USD',
        isCustom: !isTop12Symbol(canonical),
        isTop12: isTop12Symbol(canonical),
      };
      await deps.storage.upsertTickers([profile]);
    }

    const currentList = await deps.storage.getWatchlist();
    const existing = currentList.find((w) => w.symbol === canonical);
    const sortOrder = existing ? existing.sortOrder : currentList.length;

    const item = await deps.storage.upsertWatchlistItem({
      symbol: canonical,
      sortOrder,
      notes: input.notes ?? existing?.notes ?? null,
      isCustom:
        input.isCustom !== undefined
          ? input.isCustom
          : !isTop12Symbol(canonical),
      alertSensitivity:
        input.alertSensitivity ?? existing?.alertSensitivity ?? 'normal',
      addedAt: existing?.addedAt ?? new Date().toISOString(),
    });

    broadcastSync('watchlist');
    return { item, profile, quote };
  }

  async function removeWatchlistTicker(
    symbol: string,
  ): Promise<WatchlistItem[]> {
    await deps.storage.removeWatchlistItem(symbol);
    const list = await deps.storage.getWatchlist();
    broadcastSync('watchlist');
    return list;
  }

  async function getActiveTrackedSymbols(): Promise<string[]> {
    const [watchlist, portfolio] = await Promise.all([
      deps.storage.getWatchlist(),
      deps.storage.getPortfolioPositions(),
    ]);
    const tracked = new Set<string>(TOP_12_BELLWETHERS);
    for (const item of watchlist) {
      tracked.add(normalizeTickerSymbol(item.symbol));
    }
    for (const pos of portfolio) {
      if (pos.shares > 0) {
        tracked.add(normalizeTickerSymbol(pos.symbol));
      }
    }
    return Array.from(tracked);
  }

  async function getPortfolio(): Promise<PortfolioSummary> {
    const [positions, quotes, fx] = await Promise.all([
      deps.storage.getPortfolioPositions(),
      deps.storage.getAllQuotes(),
      deps.storage.getLatestFxRate(),
    ]);

    const fxRate = fx && Number.isFinite(fx.rate) && fx.rate > 0 ? fx.rate : 1.3842;
    const quotesMap = new Map<string, Quote>();
    for (const q of quotes) {
      quotesMap.set(normalizeTickerSymbol(q.symbol), q);
    }

    // Lazily fetch quote for any portfolio symbol not yet in storage
    const marketService = deps.getMarketService?.();
    if (marketService) {
      for (const pos of positions) {
        const sym = normalizeTickerSymbol(pos.symbol);
        if (!quotesMap.has(sym)) {
          const fresh = await marketService.getQuote(sym).catch(() => null);
          if (fresh) {
            quotesMap.set(sym, fresh);
          }
        }
      }
    }

    return computePortfolioSummary(
      positions,
      quotesMap,
      fxRate,
      new Date().toISOString(),
    );
  }

  async function upsertPortfolioPosition(input: {
    symbol: string;
    shares: number;
    avgCost: number;
    costCurrency?: CurrencyCode;
    notes?: string | null;
  }): Promise<PortfolioSummary> {
    const canonical = normalizeTickerSymbol(input.symbol);
    if (!canonical) {
      throw new Error('Portfolio symbol is required');
    }
    if (!Number.isFinite(input.shares) || input.shares < 0) {
      throw new Error('Shares must be a non-negative number');
    }
    if (!Number.isFinite(input.avgCost) || input.avgCost < 0) {
      throw new Error('Average cost must be a non-negative number');
    }

    if (input.shares === 0) {
      await deps.storage.deletePortfolioPosition(canonical);
      broadcastSync('portfolio');
      return getPortfolio();
    }

    // Ensure custom symbol is onboarded into companies/quotes
    const existingProfile =
      getTickerProfile(canonical) ?? (await deps.storage.getTicker(canonical));
    const marketService = deps.getMarketService?.();
    if (!existingProfile && marketService) {
      await marketService.onboardCustomSymbol(canonical).catch(() => null);
    }

    const existingPositions = await deps.storage.getPortfolioPositions();
    const existing = existingPositions.find((p) => p.symbol === canonical);

    const position: PortfolioPosition = {
      id: existing?.id ?? `pos-${canonical.toLowerCase()}-${Date.now()}`,
      symbol: canonical,
      shares: input.shares,
      avgCost: input.avgCost,
      costCurrency:
        input.costCurrency ??
        existing?.costCurrency ??
        (canonical.endsWith('.TO') ? 'CAD' : 'USD'),
      notes: input.notes !== undefined ? input.notes : (existing?.notes ?? null),
      updatedAt: new Date().toISOString(),
    };

    await deps.storage.upsertPortfolioPosition(position);
    broadcastSync('portfolio');
    return getPortfolio();
  }

  async function deletePortfolioPosition(
    symbol: string,
  ): Promise<PortfolioSummary> {
    await deps.storage.deletePortfolioPosition(symbol);
    broadcastSync('portfolio');
    return getPortfolio();
  }

  async function getCustomWatchTopics(): Promise<CustomWatchTopic[]> {
    return deps.storage.getCustomWatchTopics();
  }

  async function addCustomWatchTopic(input: {
    query: string;
    linkedTickers?: string[];
    severityBoost?: number;
    enabled?: boolean;
  }): Promise<CustomWatchTopic> {
    const query = input.query.trim();
    if (!query) {
      throw new Error('Watch topic query is required');
    }
    const topic: CustomWatchTopic = {
      id: `topic-${crypto.randomUUID().slice(0, 8)}`,
      query,
      linkedTickers: (input.linkedTickers ?? []).map((t) =>
        normalizeTickerSymbol(t),
      ),
      severityBoost:
        input.severityBoost !== undefined &&
        Number.isFinite(input.severityBoost)
          ? Math.max(0, Math.min(50, Math.round(input.severityBoost)))
          : 20,
      enabled: input.enabled ?? true,
      createdAt: new Date().toISOString(),
    };
    const saved = await deps.storage.upsertCustomWatchTopic(topic);
    broadcastSync('topics');
    return saved;
  }

  async function deleteCustomWatchTopic(id: string): Promise<void> {
    await deps.storage.deleteCustomWatchTopic(id);
    broadcastSync('topics');
  }

  async function getNoiseBlocklist(): Promise<NoiseBlocklistEntry[]> {
    return deps.storage.getNoiseBlocklist();
  }

  async function addNoiseBlocklistEntry(input: {
    kind: NoiseBlocklistKind;
    pattern: string;
    reason?: string | null;
  }): Promise<NoiseBlocklistEntry> {
    const pattern = input.pattern.trim();
    if (!pattern) {
      throw new Error('Noise blocklist pattern is required');
    }
    const entry: NoiseBlocklistEntry = {
      id: `nb-${crypto.randomUUID().slice(0, 8)}`,
      kind: input.kind,
      pattern,
      reason: input.reason ?? 'Added by owner',
      hitCount: 0,
      createdAt: new Date().toISOString(),
    };
    const saved = await deps.storage.upsertNoiseBlocklistEntry(entry);
    broadcastSync('noise_blocklist');
    return saved;
  }

  async function deleteNoiseBlocklistEntry(id: string): Promise<void> {
    await deps.storage.deleteNoiseBlocklistEntry(id);
    broadcastSync('noise_blocklist');
  }

  async function getAlerts(): Promise<{
    rules: AlertRule[];
    events: AlertEvent[];
  }> {
    const [rules, events] = await Promise.all([
      deps.storage.getAlertRules(),
      deps.storage.getAlertEvents(100),
    ]);
    return { rules, events };
  }

  async function createAlertRule(
    input: Omit<AlertRule, 'id' | 'createdAt'>,
  ): Promise<AlertRule> {
    const rule: AlertRule = {
      id: `rule-${crypto.randomUUID().slice(0, 8)}`,
      symbol: normalizeTickerSymbol(input.symbol),
      type: input.type,
      threshold: input.threshold ?? null,
      enabled: input.enabled ?? true,
      notifyDiscord: input.notifyDiscord ?? true,
      createdAt: new Date().toISOString(),
      lastTriggeredAt: null,
    };
    return deps.storage.upsertAlertRule(rule);
  }

  async function deleteAlertRule(ruleId: string): Promise<void> {
    await deps.storage.deleteAlertRule(ruleId);
  }

  async function markAlertRead(eventId: string): Promise<void> {
    await deps.storage.markAlertRead(eventId);
  }

  async function evaluateAlerts(): Promise<AlertEvent[]> {
    const [rules, quotes] = await Promise.all([
      deps.storage.getAlertRules(),
      deps.storage.getAllQuotes(),
    ]);
    if (rules.length === 0 || quotes.length === 0) {
      return [];
    }

    const quoteMap = new Map<string, Quote>(
      quotes.map((q) => [normalizeTickerSymbol(q.symbol), q]),
    );
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const triggered: AlertEvent[] = [];

    for (const rule of rules) {
      if (!rule.enabled) continue;
      if (rule.lastTriggeredAt) {
        const lastMs = Date.parse(rule.lastTriggeredAt);
        // Cooldown of 60 minutes per price rule
        if (Number.isFinite(lastMs) && nowMs - lastMs < 60 * 60_000) {
          continue;
        }
      }

      const q = quoteMap.get(normalizeTickerSymbol(rule.symbol));
      if (!q || q.provenance === 'unavailable') continue;

      let matched = false;
      let title = '';
      let body = '';

      if (
        rule.type === 'price_above' &&
        rule.threshold != null &&
        q.priceUsd >= rule.threshold
      ) {
        matched = true;
        title = `${q.symbol} crossed above $${rule.threshold.toFixed(2)}`;
        body = `${q.symbol} is trading at $${q.priceUsd.toFixed(2)} USD (C$${q.priceCad.toFixed(2)} CAD), above your $${rule.threshold.toFixed(2)} threshold.`;
      } else if (
        rule.type === 'price_below' &&
        rule.threshold != null &&
        q.priceUsd <= rule.threshold
      ) {
        matched = true;
        title = `${q.symbol} dropped below $${rule.threshold.toFixed(2)}`;
        body = `${q.symbol} is trading at $${q.priceUsd.toFixed(2)} USD (C$${q.priceCad.toFixed(2)} CAD), below your $${rule.threshold.toFixed(2)} threshold.`;
      } else if (
        rule.type === 'pct_move' &&
        rule.threshold != null &&
        Math.abs(q.changePct) >= Math.abs(rule.threshold)
      ) {
        matched = true;
        const sign = q.changePct >= 0 ? '+' : '';
        title = `${q.symbol} moved ${sign}${q.changePct.toFixed(2)}% today`;
        body = `${q.symbol} daily move (${sign}${q.changePct.toFixed(2)}%) breached your ±${Math.abs(rule.threshold).toFixed(2)}% alert threshold at $${q.priceUsd.toFixed(2)} USD.`;
      }

      if (matched) {
        const event: AlertEvent = {
          id: `evt-${crypto.randomUUID().slice(0, 10)}`,
          ruleId: rule.id,
          triageId: null,
          symbol: q.symbol,
          severity: 'HIGH',
          title,
          body,
          discordMessageId: null,
          discordChannelId: null,
          isRead: false,
          triggeredAt: nowIso,
        };
        await deps.storage.saveAlertEvent(event);
        await deps.storage.upsertAlertRule({
          ...rule,
          lastTriggeredAt: nowIso,
        });
        deps.realtime.broadcast({
          type: 'alert',
          timestamp: nowIso,
          data: event,
        });
        triggered.push(event);
      }
    }

    return triggered;
  }

  return {
    getSettings,
    updateSettings,
    getWatchlist,
    updateWatchlist,
    addWatchlistTicker,
    removeWatchlistTicker,
    getActiveTrackedSymbols,
    getPortfolio,
    upsertPortfolioPosition,
    deletePortfolioPosition,
    getCustomWatchTopics,
    addCustomWatchTopic,
    deleteCustomWatchTopic,
    getNoiseBlocklist,
    addNoiseBlocklistEntry,
    deleteNoiseBlocklistEntry,
    getAlerts,
    createAlertRule,
    deleteAlertRule,
    markAlertRead,
    evaluateAlerts,
  };
}

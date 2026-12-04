import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Calendar,
  RefreshCw,
  Search,
  Sparkles,
  Star,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  MACRO_CALENDAR_EVENTS,
  MACRO_SYMBOLS,
  TICKERS,
  TOP_12_BELLWETHERS,
  TOP_12_PROFILES,
  convertUsdToCad,
  getTickerProfile,
  type CalendarEvent,
  type CalendarResponse,
  type DataProvenance,
  type MacroPulseResponse,
  type MacroQuote,
  type MarketOverview,
  type NewsTriageRecord,
  type PortfolioSummary,
  type Quote,
  type TriageFeedResponse,
} from '@meridian/shared';
import {
  BubbleMarketMap,
  GlassBadge,
  GlassButton,
  GlassOrb,
  GlassSegmentedPill,
  GlassVessel,
  type BubbleMarketItem,
  type BubbleMarketMode,
} from '../components/glass';
import { DualPrice } from '../components/common/DualPrice';
import { Sparkline } from '../components/common/Sparkline';
import { MarketOverviewSkeleton } from '../components/layout/Skeletons';
import { OverviewLiveNewsCard } from '../components/overview/OverviewLiveNewsCard';
import { OverviewMarketsStrip } from '../components/overview/OverviewMarketsStrip';
import { OverviewPortfolioCard } from '../components/overview/OverviewPortfolioCard';
import {
  onRealtimeStateSync,
  onRealtimeTriage,
  useLiveQuotes,
} from '../hooks/useLiveQuotes';
import { useTheme } from '../hooks/useTheme';
import { useWatchlist } from '../hooks/useWatchlist';
import {
  AppPillButton,
  EmptyState,
  InlineError,
  showSnackbar,
} from '../design-system';
import { apiGet } from '../lib/api';
import {
  formatCurrency,
  formatDateShort,
  formatMarketCap,
  formatRelativeSeconds,
  formatSignedPercent,
} from '../lib/format';

type UniverseFilter = 'focused' | 'watchlist' | 'all';

function computeDaysUntil(dateStr: string): number {
  const target = Date.parse(`${dateStr}T13:30:00Z`);
  if (!Number.isFinite(target)) return 0;
  const diffDays = Math.ceil((target - Date.now()) / 86_400_000);
  return Math.max(0, diffDays);
}

export const MarketOverviewPage: React.FC = () => {
  const navigate = useNavigate();
  const { primaryCurrency, settings, updateSettings } = useTheme();
  const {
    quotesBySymbol,
    fx,
    macroQuotes,
    liveTriageItems,
    flashBySymbol,
    secondsSinceUpdate,
    isStale,
    refreshNow,
  } = useLiveQuotes();
  const { items: watchlistItems, isWatched, toggleWatchlist } = useWatchlist();

  const [overview, setOverview] = useState<MarketOverview | null>(null);
  const [macroPulse, setMacroPulse] = useState<MacroPulseResponse | null>(null);
  const [triageItems, setTriageItems] = useState<NewsTriageRecord[]>([]);
  const [triageProvenance, setTriageProvenance] =
    useState<DataProvenance>('live');
  const [portfolio, setPortfolio] = useState<PortfolioSummary | null>(null);
  const [calendarEvents, setCalendarEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const tableScrollRef = useRef<HTMLDivElement>(null);

  const [bubbleMode, setBubbleMode] = useState<BubbleMarketMode>('all');
  const [universeFilter, setUniverseFilter] =
    useState<UniverseFilter>('focused');
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function loadCommandCenter() {
      setLoading(true);
      setLoadError(null);
      const [overviewRes, macroRes, triageRes, portfolioRes, calendarRes] =
        await Promise.allSettled([
          apiGet<MarketOverview>('/api/market/overview', {
            signal: controller.signal,
          }),
          apiGet<MacroPulseResponse>('/api/macro', {
            signal: controller.signal,
          }),
          apiGet<TriageFeedResponse | { items: NewsTriageRecord[] }>(
            '/api/triage/feed?limit=6',
            { signal: controller.signal },
          ),
          apiGet<PortfolioSummary>('/api/portfolio', {
            signal: controller.signal,
          }),
          apiGet<CalendarResponse | { events: CalendarEvent[] }>(
            '/api/calendar',
            { signal: controller.signal },
          ),
        ]);

      if (!active) return;

      if (overviewRes.status === 'fulfilled' && overviewRes.value) {
        setOverview(overviewRes.value);
      } else if (overviewRes.status === 'rejected') {
        setLoadError('Could not refresh market data. Showing any saved prices below.');
      }
      if (macroRes.status === 'fulfilled' && macroRes.value) {
        setMacroPulse(macroRes.value);
      }
      if (triageRes.status === 'fulfilled' && triageRes.value) {
        const list = Array.isArray(triageRes.value.items)
          ? triageRes.value.items
          : [];
        setTriageItems(list);
        if ('provenance' in triageRes.value && triageRes.value.provenance) {
          setTriageProvenance(triageRes.value.provenance);
        }
      }
      if (portfolioRes.status === 'fulfilled' && portfolioRes.value) {
        setPortfolio(portfolioRes.value);
      }
      if (calendarRes.status === 'fulfilled' && calendarRes.value) {
        const events = Array.isArray(calendarRes.value.events)
          ? calendarRes.value.events
          : [];
        setCalendarEvents(events);
      }
      setLoading(false);
    }

    void loadCommandCenter();
    return () => {
      active = false;
      controller.abort();
    };
  }, [reloadNonce]);

  // Subscribe to live WebSocket triage_pending -> triage_complete & Discord state_sync
  useEffect(() => {
    const upsertRecord = (record: NewsTriageRecord) => {
      setTriageItems((prev) => {
        const idx = prev.findIndex(
          (item) =>
            item.id === record.id ||
            (Boolean(record.articleId) && item.articleId === record.articleId),
        );
        if (idx === -1) return [record, ...prev].slice(0, 12);
        const copy = [...prev];
        copy[idx] = record;
        return copy;
      });
    };

    const unsubTriage = onRealtimeTriage(({ record }) => {
      upsertRecord(record);
    });
    const unsubSync = onRealtimeStateSync((domain) => {
      if (domain === 'portfolio') {
        void apiGet<PortfolioSummary>('/api/portfolio', { skipCache: true })
          .then((res) => {
            if (res) setPortfolio(res);
          })
          .catch(() => {});
      } else if (domain === 'calendar') {
        void apiGet<CalendarResponse | { events: CalendarEvent[] }>(
          '/api/calendar',
          { skipCache: true },
        )
          .then((res) => {
            if (Array.isArray(res?.events)) setCalendarEvents(res.events);
          })
          .catch(() => {});
      }
    });

    return () => {
      unsubTriage();
      unsubSync();
    };
  }, []);

  // Merge any liveTriageItems already buffered in useLiveQuotes()
  useEffect(() => {
    if (liveTriageItems.length === 0) return;
    setTriageItems((prev) => {
      const next = [...prev];
      for (const record of liveTriageItems) {
        const idx = next.findIndex(
          (item) =>
            item.id === record.id ||
            (Boolean(record.articleId) && item.articleId === record.articleId),
        );
        if (idx === -1) {
          next.unshift(record);
        } else {
          next[idx] = record;
        }
      }
      return next.slice(0, 12);
    });
  }, [liveTriageItems]);

  const effectiveFxRate =
    macroPulse?.fx?.rate ?? overview?.fx?.rate ?? fx.rate ?? 1.38;
  const overviewProvenance: DataProvenance =
    overview?.provenance ?? (isStale ? 'cached' : 'live');

  // Macro Pulse Strip items (combining /api/macro, overview.macro, and live WS macroQuotes)
  const macroStripItems = useMemo<MacroQuote[]>(() => {
    const bySymbol = new Map<string, MacroQuote>();
    for (const m of overview?.macro ?? []) {
      bySymbol.set(m.symbol.toUpperCase(), m);
    }
    for (const m of macroPulse?.quotes ?? []) {
      bySymbol.set(m.symbol.toUpperCase(), m);
    }
    for (const m of macroQuotes) {
      bySymbol.set(m.symbol.toUpperCase(), m);
    }

    return MACRO_SYMBOLS.map((def) => {
      const found = bySymbol.get(def.symbol.toUpperCase());
      if (found) return found;
      const wsQuote = quotesBySymbol[def.symbol.toUpperCase()];
      if (wsQuote && Number.isFinite(wsQuote.priceUsd) && wsQuote.priceUsd > 0) {
        return {
          symbol: def.symbol,
          label: def.label,
          shortLabel: def.shortLabel,
          category: def.category,
          price: wsQuote.priceUsd,
          change: wsQuote.changeUsd,
          changePct: wsQuote.changePct,
          unit: def.unit,
          provenance: wsQuote.provenance ?? (wsQuote.isStale ? 'cached' : 'live'),
          asOf: wsQuote.asOf ?? wsQuote.updatedAt,
          updatedAt: wsQuote.updatedAt,
        };
      }
      return {
        symbol: def.symbol,
        label: def.label,
        shortLabel: def.shortLabel,
        category: def.category,
        price: 0,
        change: 0,
        changePct: 0,
        unit: def.unit,
        provenance: 'unavailable',
        asOf: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
    });
  }, [macroPulse, overview, macroQuotes, quotesBySymbol]);

  const portfolioSymbolsSet = useMemo(() => {
    return new Set(
      (portfolio?.positions ?? []).map((p) =>
        p.position.symbol.toUpperCase(),
      ),
    );
  }, [portfolio]);

  const watchlistSymbolsSet = useMemo(() => {
    return new Set(watchlistItems.map((w) => w.symbol.toUpperCase()));
  }, [watchlistItems]);

  const top12Set = useMemo(
    () => new Set<string>(TOP_12_BELLWETHERS),
    [],
  );

  // Build Focused Universe + Custom Watchlist/Portfolio rows ( strictly real prices only; 0 when unavailable )
  const universeRows = useMemo(() => {
    const symbolOrder = new Set<string>([
      ...TOP_12_BELLWETHERS,
      ...watchlistItems.map((w) => w.symbol.toUpperCase()),
      ...Array.from(portfolioSymbolsSet),
    ]);

    if (universeFilter === 'all') {
      for (const t of TICKERS) {
        symbolOrder.add(t.symbol.toUpperCase());
      }
    }

    const overviewQuoteMap = new Map<string, Quote>();
    for (const q of overview?.trackedQuotes ?? []) {
      overviewQuoteMap.set(q.symbol.toUpperCase(), q);
    }
    for (const q of overview?.gainers ?? []) {
      overviewQuoteMap.set(q.symbol.toUpperCase(), q);
    }
    for (const q of overview?.losers ?? []) {
      overviewQuoteMap.set(q.symbol.toUpperCase(), q);
    }

    return Array.from(symbolOrder).map((sym) => {
      const profile = getTickerProfile(sym);
      const live = quotesBySymbol[sym] ?? overviewQuoteMap.get(sym);
      const hasLivePrice =
        live !== undefined &&
        Number.isFinite(live.priceUsd) &&
        live.priceUsd > 0;
      const priceUsd = hasLivePrice ? live.priceUsd : 0;
      const priceCad = hasLivePrice
        ? live.priceCad || convertUsdToCad(priceUsd, effectiveFxRate)
        : 0;
      const provenance: DataProvenance = hasLivePrice
        ? live.provenance ?? (live.isStale ? 'cached' : 'live')
        : 'unavailable';

      return {
        symbol: sym,
        name: profile?.name ?? live?.name ?? sym,
        sector: profile?.sector ?? 'Custom / ETF',
        marketCapBillions:
          live?.marketCapBillions ?? profile?.marketCapBillions ?? 25,
        priceUsd,
        priceCad,
        changePct: hasLivePrice ? live.changePct : 0,
        changeUsd: hasLivePrice ? live.changeUsd : 0,
        volume: hasLivePrice ? live.volume : 0,
        sparkline: live?.sparkline ?? [],
        isWatchlist: watchlistSymbolsSet.has(sym),
        isPortfolio: portfolioSymbolsSet.has(sym),
        isTop12: top12Set.has(sym),
        provenance,
        isStale: Boolean(live?.isStale) || isStale,
      };
    });
  }, [
    watchlistItems,
    portfolioSymbolsSet,
    universeFilter,
    overview,
    quotesBySymbol,
    effectiveFxRate,
    watchlistSymbolsSet,
    top12Set,
    isStale,
  ]);

  const bubbleMarketItems = useMemo<BubbleMarketItem[]>(() => {
    return universeRows.map((row) => ({
      symbol: row.symbol,
      name: row.name,
      sector: row.sector,
      marketCapBillions: row.marketCapBillions,
      priceUsd: row.priceUsd,
      priceCad: row.priceCad,
      changePct: row.changePct,
      volume: row.volume,
      isWatchlist: row.isWatchlist,
      isPortfolio: row.isPortfolio,
      provenance: row.provenance,
    }));
  }, [universeRows]);

  const filteredTableRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return universeRows.filter((row) => {
      if (
        universeFilter === 'watchlist' &&
        !row.isWatchlist &&
        !row.isPortfolio
      ) {
        return false;
      }
      if (!q) return true;
      return (
        row.symbol.toLowerCase().includes(q) ||
        row.name.toLowerCase().includes(q) ||
        row.sector.toLowerCase().includes(q)
      );
    });
  }, [universeRows, universeFilter, searchQuery]);

  const shouldVirtualizeTable = filteredTableRows.length > 30;
  const tableVirtualizer = useVirtualizer({
    count: shouldVirtualizeTable ? filteredTableRows.length : 0,
    getScrollElement: () => tableScrollRef.current,
    estimateSize: () => 68,
    overscan: 6,
    initialRect: { width: 800, height: 600 },
  });

  // Upcoming Earnings & Macro Countdown Orbs
  const upcomingCountdowns = useMemo<CalendarEvent[]>(() => {
    if (calendarEvents.length > 0) {
      return [...calendarEvents]
        .map((ev) => ({
          ...ev,
          daysUntil: ev.daysUntil ?? computeDaysUntil(ev.eventDate),
        }))
        .filter((ev) => (ev.daysUntil ?? 0) >= 0)
        .sort((a, b) => a.eventDate.localeCompare(b.eventDate))
        .slice(0, 8);
    }

    const earningsFromTop12: CalendarEvent[] = TOP_12_PROFILES.filter((p) =>
      Boolean(p.nextEarningsDate),
    ).map((p) => ({
      id: `earn-${p.symbol}`,
      kind: 'earnings',
      symbol: p.symbol,
      title: `${p.symbol} Earnings`,
      eventDate: p.nextEarningsDate!,
      eventTimeEt: 'AMC',
      importance: 'HIGH',
      source: 'yahoo',
      daysUntil: computeDaysUntil(p.nextEarningsDate!),
      updatedAt: new Date().toISOString(),
    }));

    const macroEvents = MACRO_CALENDAR_EVENTS.map((ev) => ({
      ...ev,
      daysUntil: ev.daysUntil ?? computeDaysUntil(ev.eventDate),
    }));

    return [...earningsFromTop12, ...macroEvents]
      .filter((ev) => (ev.daysUntil ?? 0) >= 0)
      .sort((a, b) => a.eventDate.localeCompare(b.eventDate))
      .slice(0, 8);
  }, [calendarEvents]);

  // Top Movers from tracked universe
  const topGainers = useMemo(() => {
    if (overview?.gainers?.length) return overview.gainers.slice(0, 4);
    return [...universeRows]
      .filter((r) => r.provenance !== 'unavailable')
      .sort((a, b) => b.changePct - a.changePct)
      .slice(0, 4);
  }, [overview, universeRows]);

  const topLosers = useMemo(() => {
    if (overview?.losers?.length) return overview.losers.slice(0, 4);
    return [...universeRows]
      .filter((r) => r.provenance !== 'unavailable')
      .sort((a, b) => a.changePct - b.changePct)
      .slice(0, 4);
  }, [overview, universeRows]);

  if (loading && Object.keys(quotesBySymbol).length === 0 && !overview) {
    return <MarketOverviewSkeleton />;
  }

  const overviewBubbleCount = settings.overviewBubbleCount ?? 8;
  const overviewBubbleSymbols = settings.overviewBubbleSymbols ?? [];

  return (
    <div className="space-y-6">
      {loadError && (
        <InlineError
          message={loadError}
          onRetry={() => setReloadNonce((n) => n + 1)}
        />
      )}

      {/* Market Overview Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-semibold tracking-tight text-primary sm:text-2xl">
              Overview
            </h1>
            <GlassBadge variant="provenance" value={overviewProvenance} />
          </div>
          <p className="mt-0.5 text-xs text-secondary">
            Live markets, breaking news, and your portfolio in USD &amp; CAD
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <span className="tabular-nums font-mono text-xs text-muted">
            {secondsSinceUpdate !== null
              ? `Synced ${secondsSinceUpdate}s ago`
              : overview?.asOf
                ? `As of ${formatRelativeSeconds(overview.asOf)}`
                : 'Live updates'}
          </span>
          <GlassButton
            size="sm"
            variant="subtle"
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={() => void refreshNow()}
          >
            Sync
          </GlassButton>
        </div>
      </div>

      {/* 1. Clickable Top Markets Strip */}
      <OverviewMarketsStrip
        items={macroStripItems}
        fxRate={effectiveFxRate}
        fxSource={fx.source}
        provenance={macroPulse?.provenance ?? overviewProvenance}
        onSelectSymbol={(sym) => navigate(`/stock/${encodeURIComponent(sym)}`)}
      />

      {/* 2. Top Grid: Live News (max 2) + High-Level Portfolio Summary */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <OverviewLiveNewsCard
          className="xl:col-span-7"
          items={triageItems}
          provenance={triageProvenance}
          onViewAllNews={() => navigate('/news')}
          onSelectTicker={(sym) =>
            navigate(`/stock/${encodeURIComponent(sym)}`)
          }
        />

        <OverviewPortfolioCard
          className="xl:col-span-5"
          portfolio={portfolio}
          primaryCurrency={primaryCurrency}
          onOpenPortfolio={() => navigate('/portfolio')}
        />
      </div>

      {/* 3. Interactive Market Map (Customizable 1-10 Bubbles) */}
      <section aria-label="Interactive Market Cap Bubble Map">
        <BubbleMarketMap
          items={bubbleMarketItems}
          mode={bubbleMode}
          onModeChange={setBubbleMode}
          maxBubbles={overviewBubbleCount}
          onMaxBubblesChange={(count) => {
            const clamped = Math.min(10, Math.max(1, Math.round(count)));
            updateSettings({
              overviewBubbleCount: clamped,
              overviewBubbleSymbols: overviewBubbleSymbols.slice(0, clamped),
            });
          }}
          pinnedSymbols={overviewBubbleSymbols}
          onPinnedSymbolsChange={(symbols) =>
            updateSettings({ overviewBubbleSymbols: symbols })
          }
          primaryCurrency={primaryCurrency}
          fxRate={effectiveFxRate}
          watchlistSymbols={Array.from(watchlistSymbolsSet)}
          onSelect={(item) =>
            navigate(`/stock/${encodeURIComponent(item.symbol)}`)
          }
          title="Market Map"
          subtitle="Size reflects market cap • Tap any stock for live chart & news"
        />
      </section>

      {/* 4. Upcoming Events */}
      <section aria-label="Earnings and Macro Event Countdown Calendar">
        <GlassVessel
          padding="md"
          header={
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Calendar
                  className="h-4 w-4 text-accent"
                  aria-hidden="true"
                />
                <h2 className="text-sm font-semibold text-primary">
                  Upcoming Events
                </h2>
              </div>
              <span className="text-xs text-secondary">
                FOMC • CPI • Jobs • BoC • Earnings
              </span>
            </div>
          }
        >
          <div
            data-testid="calendar-countdown-orbs"
            className="flex items-center gap-4 overflow-x-auto pb-2 pt-1"
          >
            {upcomingCountdowns.map((ev) => {
              const days = ev.daysUntil ?? computeDaysUntil(ev.eventDate);
              const progressPct = Math.max(8, Math.min(100, 100 - days * 3));
              const tone =
                ev.importance === 'CRITICAL'
                  ? 'warn'
                  : ev.kind === 'earnings'
                    ? 'accent'
                    : 'neutral';
              return (
                <div
                  key={ev.id}
                  className="flex min-w-[116px] shrink-0 flex-col items-center text-center"
                >
                  <GlassOrb
                    size="lg"
                    tone={tone}
                    progress={progressPct}
                    pulseBead={days <= 2 ? 'warn' : undefined}
                    onClick={
                      ev.symbol
                        ? () =>
                            navigate(`/stock/${encodeURIComponent(ev.symbol!)}`)
                        : undefined
                    }
                    label={days === 0 ? 'TODAY' : `${days}d`}
                    sublabel={ev.symbol ?? ev.kind.toUpperCase()}
                  />
                  <div className="mt-2 max-w-[124px] truncate text-xs font-semibold text-primary">
                    {ev.title}
                  </div>
                  <div className="font-mono text-xs text-secondary">
                    {formatDateShort(ev.eventDate)}
                    {ev.eventTimeEt ? ` · ${ev.eventTimeEt}` : ''}
                  </div>
                </div>
              );
            })}
          </div>
        </GlassVessel>
      </section>

      {/* 5. Session Movers & Focused Universe Reading Well Table */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Top Gainers & Losers Capsules (4 cols) */}
        <div className="space-y-4 lg:col-span-4">
          <GlassVessel
            padding="sm"
            header={
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-secondary">
                  Session Leaders
                </span>
                <TrendingUp className="h-4 w-4 text-gain-text" />
              </div>
            }
          >
            <div className="space-y-2">
              {topGainers.map((g) => (
                <button
                  key={g.symbol}
                  type="button"
                  onClick={() =>
                    navigate(`/stock/${encodeURIComponent(g.symbol)}`)
                  }
                  className="lg-surface lg-surface-subtle flex w-full items-center justify-between rounded-full px-3.5 py-2 text-left transition-colors hover:border-strong"
                >
                  <div>
                    <span className="font-mono text-sm font-bold text-primary">
                      {g.symbol}
                    </span>
                    <span className="ml-2 font-mono text-xs text-secondary">
                      {formatCurrency(
                        primaryCurrency === 'CAD' ? g.priceCad : g.priceUsd,
                        primaryCurrency,
                      )}
                    </span>
                  </div>
                  <GlassBadge size="xs" tone="gain">
                    {formatSignedPercent(g.changePct, { withArrow: true })}
                  </GlassBadge>
                </button>
              ))}
            </div>
          </GlassVessel>

          <GlassVessel
            padding="sm"
            header={
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-secondary">
                  Session Laggards
                </span>
                <TrendingDown className="h-4 w-4 text-loss-text" />
              </div>
            }
          >
            <div className="space-y-2">
              {topLosers.map((l) => (
                <button
                  key={l.symbol}
                  type="button"
                  onClick={() =>
                    navigate(`/stock/${encodeURIComponent(l.symbol)}`)
                  }
                  className="lg-surface lg-surface-subtle flex w-full items-center justify-between rounded-full px-3.5 py-2 text-left transition-colors hover:border-strong"
                >
                  <div>
                    <span className="font-mono text-sm font-bold text-primary">
                      {l.symbol}
                    </span>
                    <span className="ml-2 font-mono text-xs text-secondary">
                      {formatCurrency(
                        primaryCurrency === 'CAD' ? l.priceCad : l.priceUsd,
                        primaryCurrency,
                      )}
                    </span>
                  </div>
                  <GlassBadge size="xs" tone="loss">
                    {formatSignedPercent(l.changePct, { withArrow: true })}
                  </GlassBadge>
                </button>
              ))}
            </div>
          </GlassVessel>
        </div>

        {/* Tracked Equities Calm Reading Well Table (8 cols) */}
        <GlassVessel
          className="lg:col-span-8"
          readingWell
          header={
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-accent" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-primary">
                  Tracked Equities ({filteredTableRows.length})
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <GlassSegmentedPill
                  size="sm"
                  ariaLabel="Stock list filter"
                  options={[
                    { value: 'focused', label: 'Featured Stocks' },
                    { value: 'watchlist', label: 'Watchlist' },
                    { value: 'all', label: 'All Stocks (100+)' },
                  ]}
                  value={universeFilter}
                  onChange={setUniverseFilter}
                />

                <div className="relative">
                  <Search
                    className="pointer-events-none absolute start-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter company or sector…"
                    aria-label="Filter tracked equities"
                    className="h-9 w-48 rounded-full border border-[var(--border-outline)] bg-[var(--surface-input)] ps-8 pe-3 text-base md:text-xs text-primary placeholder:text-muted focus:border-accent focus:outline-none"
                  />
                </div>
              </div>
            </div>
          }
        >
          {filteredTableRows.length === 0 ? (
            <EmptyState
              title="No matching stocks found"
              description="Try clearing your search or switching to Featured Stocks."
              actionLabel={searchQuery ? 'Clear Search' : 'Show Featured'}
              onAction={() => {
                if (searchQuery) setSearchQuery('');
                else setUniverseFilter('focused');
              }}
            />
          ) : (
            <div
              ref={tableScrollRef}
              className="max-h-[420px] divide-y divide-[var(--border-subtle)] overflow-y-auto"
            >
              {shouldVirtualizeTable ? (
                <div
                  style={{
                    height: `${tableVirtualizer.getTotalSize()}px`,
                    position: 'relative',
                    width: '100%',
                  }}
                >
                  {tableVirtualizer.getVirtualItems().map((vRow) => {
                    const row = filteredTableRows[vRow.index];
                    const watched = isWatched(row.symbol);
                    const flash = flashBySymbol[row.symbol.toUpperCase()] ?? null;
                    return (
                      <div
                        key={row.symbol}
                        style={{
                          position: 'absolute',
                          top: 0,
                          left: 0,
                          width: '100%',
                          transform: `translateY(${vRow.start}px)`,
                        }}
                        className={`flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-2.5 py-2.5 transition-colors hover:bg-[var(--surface-hover)] ${
                          flash === 'up'
                            ? 'tick-up'
                            : flash === 'down'
                              ? 'tick-down'
                              : ''
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <AppPillButton
                            shape="circle"
                            size="sm"
                            variant="ghost"
                            active={watched}
                            activeTone="warn"
                            onClick={() => {
                              const wasWatched = watched;
                              toggleWatchlist(row.symbol);
                              if (wasWatched) {
                                showSnackbar({
                                  message: `Removed ${row.symbol} from your watchlist.`,
                                  actionLabel: 'Undo',
                                  onAction: () => toggleWatchlist(row.symbol),
                                });
                              }
                            }}
                            aria-label={
                              watched
                                ? `Remove ${row.symbol} from watchlist`
                                : `Add ${row.symbol} to watchlist`
                            }
                            className="shrink-0 text-muted hover:text-warn"
                          >
                            <Star
                              className={`h-4 w-4 ${
                                watched ? 'fill-warn text-warn' : ''
                              }`}
                            />
                          </AppPillButton>

                          <button
                            type="button"
                            onClick={() =>
                              navigate(`/stock/${encodeURIComponent(row.symbol)}`)
                            }
                            className="min-w-0 text-start"
                          >
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-sm font-bold text-primary">
                                {row.symbol}
                              </span>
                              <span className="rounded bg-[var(--surface-low)] px-1.5 py-0.5 text-xs text-secondary">
                                {row.sector}
                              </span>
                              {row.isPortfolio && (
                                <GlassBadge size="xs" tone="accent">
                                  Owned
                                </GlassBadge>
                              )}
                            </div>
                            <div className="max-w-[220px] truncate text-xs text-secondary">
                              {row.name}
                            </div>
                          </button>
                        </div>

                        <div className="flex items-center gap-4">
                          {row.sparkline.length > 1 && (
                            <div className="hidden sm:block">
                              <Sparkline
                                data={row.sparkline}
                                width={64}
                                height={22}
                                positive={row.changePct >= 0}
                              />
                            </div>
                          )}

                          <div className="hidden text-end font-mono text-xs text-secondary md:block">
                            {formatMarketCap(row.marketCapBillions)}
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              navigate(`/stock/${encodeURIComponent(row.symbol)}`)
                            }
                            className="text-end"
                          >
                            {row.provenance === 'unavailable' ? (
                              <GlassBadge
                                size="xs"
                                variant="provenance"
                                value="unavailable"
                              />
                            ) : (
                              <DualPrice
                                priceUsd={row.priceUsd}
                                fxRate={effectiveFxRate}
                                primaryCurrency={primaryCurrency}
                                changePct={row.changePct}
                                changeUsd={row.changeUsd}
                                size="sm"
                                layout="stacked"
                                flashDirection={flash}
                                isStale={row.isStale}
                              />
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                filteredTableRows.map((row) => {
                  const watched = isWatched(row.symbol);
                  const flash = flashBySymbol[row.symbol.toUpperCase()] ?? null;
                  return (
                    <div
                      key={row.symbol}
                      className={`flex flex-wrap items-center justify-between gap-3 px-2.5 py-2.5 transition-colors hover:bg-[var(--surface-hover)] ${
                        flash === 'up'
                          ? 'tick-up'
                          : flash === 'down'
                            ? 'tick-down'
                            : ''
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <AppPillButton
                          shape="circle"
                          size="sm"
                          variant="ghost"
                          active={watched}
                          activeTone="warn"
                          onClick={() => {
                            const wasWatched = watched;
                            toggleWatchlist(row.symbol);
                            if (wasWatched) {
                              showSnackbar({
                                message: `Removed ${row.symbol} from your watchlist.`,
                                actionLabel: 'Undo',
                                onAction: () => toggleWatchlist(row.symbol),
                              });
                            }
                          }}
                          aria-label={
                            watched
                              ? `Remove ${row.symbol} from watchlist`
                              : `Add ${row.symbol} to watchlist`
                          }
                          className="shrink-0 text-muted hover:text-warn"
                        >
                          <Star
                            className={`h-4 w-4 ${
                              watched ? 'fill-warn text-warn' : ''
                            }`}
                          />
                        </AppPillButton>

                        <button
                          type="button"
                          onClick={() =>
                            navigate(`/stock/${encodeURIComponent(row.symbol)}`)
                          }
                          className="min-w-0 text-start"
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-sm font-bold text-primary">
                              {row.symbol}
                            </span>
                            <span className="rounded bg-[var(--surface-low)] px-1.5 py-0.5 text-xs text-secondary">
                              {row.sector}
                            </span>
                            {row.isPortfolio && (
                              <GlassBadge size="xs" tone="accent">
                                Owned
                              </GlassBadge>
                            )}
                          </div>
                          <div className="max-w-[220px] truncate text-xs text-secondary">
                            {row.name}
                          </div>
                        </button>
                      </div>

                      <div className="flex items-center gap-4">
                        {row.sparkline.length > 1 && (
                          <div className="hidden sm:block">
                            <Sparkline
                              data={row.sparkline}
                              width={64}
                              height={22}
                              positive={row.changePct >= 0}
                            />
                          </div>
                        )}

                        <div className="hidden text-end font-mono text-xs text-secondary md:block">
                          {formatMarketCap(row.marketCapBillions)}
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            navigate(`/stock/${encodeURIComponent(row.symbol)}`)
                          }
                          className="text-end"
                        >
                          {row.provenance === 'unavailable' ? (
                            <GlassBadge
                              size="xs"
                              variant="provenance"
                              value="unavailable"
                            />
                          ) : (
                            <DualPrice
                              priceUsd={row.priceUsd}
                              fxRate={effectiveFxRate}
                              primaryCurrency={primaryCurrency}
                              changePct={row.changePct}
                              changeUsd={row.changeUsd}
                              size="sm"
                              layout="stacked"
                              flashDirection={flash}
                              isStale={row.isStale}
                            />
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </GlassVessel>
      </div>
    </div>
  );
};

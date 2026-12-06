import React, {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useNavigate } from 'react-router-dom';
import {
  QueryClient,
  QueryClientContext,
  useQuery,
} from '@tanstack/react-query';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Calendar,
  RefreshCw,
  Search,
  SlidersHorizontal,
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
  type HomepageEquitiesFilter,
  type HomepageSectionId,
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
  GlassOrb,
  type BubbleMarketItem,
  type BubbleMarketMode,
} from '../../components/glass';
import { DualPrice } from '../../components/common/DualPrice';
import { Sparkline } from '../../components/common/Sparkline';
import { HomeLiveNewsCard } from '../../components/home/HomeLiveNewsCard';
import { HomeMarketsStrip } from '../../components/home/HomeMarketsStrip';
import { HomePortfolioCard } from '../../components/home/HomePortfolioCard';
import { HomePageSkeleton } from '../../components/layout/Skeletons';
import {
  onRealtimeStateSync,
  onRealtimeTriage,
  useLiveQuotes,
} from '../../hooks/useLiveQuotes';
import { useTheme } from '../../hooks/useTheme';
import { useWatchlist } from '../../hooks/useWatchlist';
import {
  AppCustomizationSheet,
  AppPillButton,
  AppPillSegmentedControl,
  EmptyState,
  FlatDataCard,
  InlineError,
  SurfaceTile,
  cn,
  showSnackbar,
  useDelayedLoading,
  uxDensityStack,
  uxFocusRing,
  uxRadius,
  type CustomizationControlItem,
  type CustomizationSectionItem,
} from '../../design-system';
import { apiGet } from '../../lib/api';
import {
  formatCurrency,
  formatDateShort,
  formatMarketCap,
  formatRelativeSeconds,
  formatSignedPercent,
} from '../../lib/format';

interface UniverseRow {
  symbol: string;
  name: string;
  sector: string;
  marketCapBillions: number;
  priceUsd: number;
  priceCad: number;
  changePct: number;
  changeUsd: number;
  volume: number;
  sparkline: number[];
  isWatchlist: boolean;
  isPortfolio: boolean;
  isTop12: boolean;
  provenance: DataProvenance;
  isStale: boolean;
}

interface SectionDescriptor {
  id: HomepageSectionId;
  label: string;
  description: string;
  pairedColSpanClass: string;
  pairWith?: HomepageSectionId;
  render: (isPaired: boolean) => React.ReactNode;
}

interface HomeCommandCenterData {
  overview: MarketOverview | null;
  macroPulse: MacroPulseResponse | null;
  triageItems: NewsTriageRecord[];
  triageProvenance: DataProvenance;
  portfolio: PortfolioSummary | null;
  calendarEvents: CalendarEvent[];
  loadError: string | null;
}

const HOME_COMMAND_CENTER_QUERY_KEY = ['home', 'command-center'] as const;
const HOME_STALE_TIME_MS = 60_000;
const HOME_GC_TIME_MS = 10 * 60_000;

const EMPTY_HOME_COMMAND_CENTER: HomeCommandCenterData = {
  overview: null,
  macroPulse: null,
  triageItems: [],
  triageProvenance: 'live',
  portfolio: null,
  calendarEvents: [],
  loadError: null,
};

const fallbackHomeQueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: HOME_STALE_TIME_MS,
      gcTime: HOME_GC_TIME_MS,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

async function fetchHomeCommandCenter(
  signal: AbortSignal | undefined,
  force: boolean,
  previous?: HomeCommandCenterData,
): Promise<HomeCommandCenterData> {
  const reqOpts = force ? { signal, skipCache: true } : { signal };
  const [overviewRes, macroRes, triageRes, portfolioRes, calendarRes] =
    await Promise.allSettled([
      apiGet<MarketOverview>('/api/market/overview', reqOpts),
      apiGet<MacroPulseResponse>('/api/macro', reqOpts),
      apiGet<TriageFeedResponse | { items: NewsTriageRecord[] }>(
        '/api/triage/feed?limit=6',
        reqOpts,
      ),
      apiGet<PortfolioSummary>('/api/portfolio', reqOpts),
      apiGet<CalendarResponse | { events: CalendarEvent[] }>(
        '/api/calendar',
        reqOpts,
      ),
    ]);

  let overview = previous?.overview ?? null;
  let loadError: string | null = null;
  if (overviewRes.status === 'fulfilled' && overviewRes.value) {
    overview = overviewRes.value;
  } else if (overviewRes.status === 'rejected') {
    loadError =
      'Could not refresh market data. Showing any saved prices below.';
  }

  const macroPulse =
    macroRes.status === 'fulfilled' && macroRes.value
      ? macroRes.value
      : (previous?.macroPulse ?? null);

  let triageItems = previous?.triageItems ?? [];
  let triageProvenance: DataProvenance = previous?.triageProvenance ?? 'live';
  if (triageRes.status === 'fulfilled' && triageRes.value) {
    triageItems = Array.isArray(triageRes.value.items)
      ? triageRes.value.items
      : [];
    if ('provenance' in triageRes.value && triageRes.value.provenance) {
      triageProvenance = triageRes.value.provenance;
    }
  }

  const portfolio =
    portfolioRes.status === 'fulfilled' && portfolioRes.value
      ? portfolioRes.value
      : (previous?.portfolio ?? null);

  const calendarEvents =
    calendarRes.status === 'fulfilled' && calendarRes.value
      ? Array.isArray(calendarRes.value.events)
        ? calendarRes.value.events
        : []
      : (previous?.calendarEvents ?? []);

  return {
    overview,
    macroPulse,
    triageItems,
    triageProvenance,
    portfolio,
    calendarEvents,
    loadError,
  };
}

function formatEventOrbSublabel(ev: CalendarEvent): string {
  if (ev.symbol) return ev.symbol;
  const normalized = ev.kind.trim().toLowerCase();
  switch (normalized) {
    case 'boc_rate':
    case 'boc':
      return 'BoC';
    case 'fomc':
      return 'FOMC';
    case 'cpi':
      return 'CPI';
    case 'jobs':
      return 'Jobs';
    case 'gdp':
      return 'GDP';
    case 'pce':
      return 'PCE';
    case 'earnings':
      return 'Earn';
    default: {
      const token = normalized.split(/[_\s-]+/)[0] ?? normalized;
      return token.slice(0, 5).toUpperCase();
    }
  }
}

function computeDaysUntil(dateStr: string): number {
  const target = Date.parse(`${dateStr}T13:30:00Z`);
  if (!Number.isFinite(target)) return 0;
  const diffDays = Math.ceil((target - Date.now()) / 86_400_000);
  return Math.max(0, diffDays);
}

export const HomePage: React.FC = () => {
  const navigate = useNavigate();
  const contextQueryClient = useContext(QueryClientContext);
  const activeQueryClient = contextQueryClient ?? fallbackHomeQueryClient;
  const {
    primaryCurrency,
    overviewBubbleSymbols,
    homepageLayout,
    updateHomepageLayout,
    resetHomepageLayout,
    updateSettings,
  } = useTheme();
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

  const forceNextFetchRef = useRef(false);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const tableScrollRef = useRef<HTMLDivElement>(null);

  const [bubbleMode, setBubbleMode] = useState<BubbleMarketMode>('all');
  const [universeFilter, setUniverseFilter] = useState<HomepageEquitiesFilter>(
    () => homepageLayout.limits.equitiesDefaultFilter,
  );
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    setUniverseFilter(homepageLayout.limits.equitiesDefaultFilter);
  }, [homepageLayout.limits.equitiesDefaultFilter]);

  const {
    data: commandCenter,
    isPending: isHomePending,
    refetch: refetchHome,
  } = useQuery<HomeCommandCenterData>(
    {
      queryKey: HOME_COMMAND_CENTER_QUERY_KEY,
      queryFn: ({ signal }) => {
        const force = forceNextFetchRef.current;
        forceNextFetchRef.current = false;
        const previous = activeQueryClient.getQueryData<HomeCommandCenterData>(
          HOME_COMMAND_CENTER_QUERY_KEY,
        );
        return fetchHomeCommandCenter(signal, force, previous);
      },
      staleTime: HOME_STALE_TIME_MS,
      gcTime: HOME_GC_TIME_MS,
      refetchOnWindowFocus: false,
    },
    activeQueryClient,
  );

  const handleForceSync = useCallback(() => {
    forceNextFetchRef.current = true;
    void refreshNow();
    void refetchHome();
  }, [refreshNow, refetchHome]);

  const overview = commandCenter?.overview ?? null;
  const macroPulse = commandCenter?.macroPulse ?? null;
  const triageProvenance: DataProvenance =
    commandCenter?.triageProvenance ?? 'live';
  const portfolio = commandCenter?.portfolio ?? null;
  const calendarEvents = commandCenter?.calendarEvents ?? [];
  const loadError = commandCenter?.loadError ?? null;

  useEffect(() => {
    const upsertRecord = (record: NewsTriageRecord) => {
      activeQueryClient.setQueryData<HomeCommandCenterData>(
        HOME_COMMAND_CENTER_QUERY_KEY,
        (prev) => {
          const base = prev ?? EMPTY_HOME_COMMAND_CENTER;
          const idx = base.triageItems.findIndex(
            (item) =>
              item.id === record.id ||
              (Boolean(record.articleId) &&
                item.articleId === record.articleId),
          );
          const nextItems =
            idx === -1
              ? [record, ...base.triageItems].slice(0, 12)
              : base.triageItems.map((item, i) => (i === idx ? record : item));
          return {
            ...base,
            triageItems: nextItems,
          };
        },
      );
    };

    const unsubTriage = onRealtimeTriage(({ record }) => {
      upsertRecord(record);
    });
    const unsubSync = onRealtimeStateSync((domain) => {
      if (domain === 'portfolio') {
        void apiGet<PortfolioSummary>('/api/portfolio', { skipCache: true })
          .then((res) => {
            if (!res) return;
            activeQueryClient.setQueryData<HomeCommandCenterData>(
              HOME_COMMAND_CENTER_QUERY_KEY,
              (prev) => ({
                ...(prev ?? EMPTY_HOME_COMMAND_CENTER),
                portfolio: res,
              }),
            );
          })
          .catch(() => {});
      } else if (domain === 'calendar') {
        void apiGet<CalendarResponse | { events: CalendarEvent[] }>(
          '/api/calendar',
          { skipCache: true },
        )
          .then((res) => {
            if (!Array.isArray(res?.events)) return;
            activeQueryClient.setQueryData<HomeCommandCenterData>(
              HOME_COMMAND_CENTER_QUERY_KEY,
              (prev) => ({
                ...(prev ?? EMPTY_HOME_COMMAND_CENTER),
                calendarEvents: res.events,
              }),
            );
          })
          .catch(() => {});
      }
    });

    return () => {
      unsubTriage();
      unsubSync();
    };
  }, [activeQueryClient]);

  const triageItems = useMemo<NewsTriageRecord[]>(() => {
    const base = commandCenter?.triageItems ?? [];
    if (liveTriageItems.length === 0) return base;
    const next = [...base];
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
  }, [commandCenter?.triageItems, liveTriageItems]);

  const showSkeleton = useDelayedLoading(isHomePending && !overview);

  const effectiveFxRate =
    macroPulse?.fx?.rate ?? overview?.fx?.rate ?? fx.rate ?? 1.38;
  const overviewProvenance: DataProvenance =
    overview?.provenance ?? (isStale ? 'cached' : 'live');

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

  const universeRows = useMemo<UniverseRow[]>(() => {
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

  const upcomingCountdowns = useMemo<CalendarEvent[]>(() => {
    if (calendarEvents.length > 0) {
      return [...calendarEvents]
        .map((ev) => {
          const eventDate =
            ev.eventDate ||
            ((ev as unknown as { date?: string }).date ?? '');
          return {
            ...ev,
            eventDate,
            daysUntil: ev.daysUntil ?? computeDaysUntil(eventDate),
          };
        })
        .filter((ev) => Boolean(ev.eventDate) && (ev.daysUntil ?? 0) >= 0)
        .sort((a, b) => (a.eventDate ?? '').localeCompare(b.eventDate ?? ''))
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

  const moversLimit = homepageLayout.limits.moversCount;
  const topGainers = useMemo(() => {
    if (overview?.gainers?.length) return overview.gainers.slice(0, moversLimit);
    return [...universeRows]
      .filter((r) => r.provenance !== 'unavailable')
      .sort((a, b) => b.changePct - a.changePct)
      .slice(0, moversLimit);
  }, [overview, universeRows, moversLimit]);

  const topLosers = useMemo(() => {
    if (overview?.losers?.length) return overview.losers.slice(0, moversLimit);
    return [...universeRows]
      .filter((r) => r.provenance !== 'unavailable')
      .sort((a, b) => a.changePct - b.changePct)
      .slice(0, moversLimit);
  }, [overview, universeRows, moversLimit]);

  const handleMoveSection = useCallback(
    (id: string, direction: 'up' | 'down') => {
      updateHomepageLayout((prev) => {
        const order = [...prev.sectionOrder];
        const idx = order.indexOf(id as HomepageSectionId);
        if (idx === -1) return prev;
        const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
        if (targetIdx < 0 || targetIdx >= order.length) return prev;
        [order[idx], order[targetIdx]] = [order[targetIdx], order[idx]];
        return {
          ...prev,
          sectionOrder: order,
        };
      });
    },
    [updateHomepageLayout],
  );

  const renderEquityRow = (
    row: UniverseRow,
    style?: React.CSSProperties,
  ): React.ReactNode => {
    const watched = isWatched(row.symbol);
    const flash = flashBySymbol[row.symbol.toUpperCase()] ?? null;
    return (
      <div
        key={row.symbol}
        style={style}
        className={cn(
          'flex flex-wrap items-center justify-between gap-3 px-2.5 py-2.5 transition-colors hover:bg-[var(--surface-hover)]',
          style && 'border-b border-[var(--border-subtle)]',
          flash === 'up' ? 'tick-up' : flash === 'down' ? 'tick-down' : '',
        )}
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
              className={`h-4 w-4 ${watched ? 'fill-warn text-warn' : ''}`}
            />
          </AppPillButton>

          <button
            type="button"
            onClick={() => navigate(`/stock/${encodeURIComponent(row.symbol)}`)}
            className={cn('min-w-0 text-start', uxFocusRing())}
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-sm font-bold text-primary">
                {row.symbol}
              </span>
              <span
                className={cn(
                  uxRadius('badge'),
                  'bg-[var(--surface-low)] px-1.5 py-0.5 text-xs text-secondary',
                )}
              >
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

          <div className="hidden text-end font-mono text-xs tabular-nums text-secondary md:block">
            {formatMarketCap(row.marketCapBillions)}
          </div>

          <button
            type="button"
            onClick={() => navigate(`/stock/${encodeURIComponent(row.symbol)}`)}
            className={cn('text-end', uxFocusRing())}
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
  };

  const sectionRegistry: Record<HomepageSectionId, SectionDescriptor> = {
    markets: {
      id: 'markets',
      label: 'Markets',
      description: 'Global index, rate, commodity, and crypto benchmarks.',
      pairedColSpanClass: 'xl:col-span-12',
      render: () => (
        <HomeMarketsStrip
          items={macroStripItems.slice(0, homepageLayout.limits.marketsCount)}
          onSelectSymbol={(sym) =>
            navigate(`/stock/${encodeURIComponent(sym)}`)
          }
        />
      ),
    },
    news: {
      id: 'news',
      label: 'Live News',
      description: 'Breaking headlines and real-time Gemini catalyst triage.',
      pairedColSpanClass: 'xl:col-span-7',
      pairWith: 'portfolio',
      render: () => (
        <HomeLiveNewsCard
          className="h-full"
          items={triageItems}
          maxItems={homepageLayout.limits.newsCount}
          provenance={triageProvenance}
          onViewAllNews={() => navigate('/news')}
          onSelectTicker={(sym) =>
            navigate(`/stock/${encodeURIComponent(sym)}`)
          }
        />
      ),
    },
    portfolio: {
      id: 'portfolio',
      label: 'Portfolio',
      description: 'Holdings total value, cost basis, and session return.',
      pairedColSpanClass: 'xl:col-span-5',
      pairWith: 'news',
      render: () => (
        <HomePortfolioCard
          className="h-full"
          portfolio={portfolio}
          primaryCurrency={primaryCurrency}
          onOpenPortfolio={() => navigate('/portfolio')}
        />
      ),
    },
    bubbleMap: {
      id: 'bubbleMap',
      label: 'Market Map',
      description: 'Market-cap bubble visualization with custom pinned stocks.',
      pairedColSpanClass: 'xl:col-span-12',
      render: () => (
        <section aria-label="Interactive Market Cap Bubble Map">
          <BubbleMarketMap
            items={bubbleMarketItems}
            mode={bubbleMode}
            onModeChange={setBubbleMode}
            maxBubbles={homepageLayout.limits.bubbleCount}
            onMaxBubblesChange={(count) => {
              const clamped = Math.min(10, Math.max(1, Math.round(count)));
              updateSettings({
                overviewBubbleCount: clamped,
                homepageLayout: {
                  ...homepageLayout,
                  limits: {
                    ...homepageLayout.limits,
                    bubbleCount: clamped,
                  },
                },
                ...(overviewBubbleSymbols.length > clamped
                  ? {
                      overviewBubbleSymbols: overviewBubbleSymbols.slice(
                        0,
                        clamped,
                      ),
                    }
                  : {}),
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
      ),
    },
    events: {
      id: 'events',
      label: 'Upcoming Events',
      description: 'Countdown orbs for earnings dates and major macro releases.',
      pairedColSpanClass: 'xl:col-span-12',
      render: () => (
        <section aria-label="Earnings and Macro Event Countdown Calendar">
          <FlatDataCard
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
              className="flex items-stretch gap-3 overflow-x-auto pb-1 pt-0.5"
            >
              {upcomingCountdowns
                .slice(0, homepageLayout.limits.eventsCount)
                .map((ev) => {
                  const days = ev.daysUntil ?? computeDaysUntil(ev.eventDate);
                  const progressPct = Math.max(8, Math.min(100, 100 - days * 3));
                  const tone =
                    ev.importance === 'CRITICAL'
                      ? 'warn'
                      : ev.kind === 'earnings'
                        ? 'accent'
                        : 'neutral';
                  return (
                    <SurfaceTile
                      key={ev.id}
                      as="div"
                      padding="sm"
                      className="flex min-w-[136px] shrink-0 flex-col items-center text-center"
                    >
                      <GlassOrb
                        size="lg"
                        tone={tone}
                        progress={progressPct}
                        pulseBead={days <= 2 ? 'warn' : undefined}
                        onClick={
                          ev.symbol
                            ? () =>
                                navigate(
                                  `/stock/${encodeURIComponent(ev.symbol!)}`,
                                )
                            : undefined
                        }
                        ariaLabel={
                          ev.symbol
                            ? `Open ${ev.symbol} stock detail`
                            : ev.title
                        }
                        label={days === 0 ? 'TODAY' : `${days}d`}
                        sublabel={formatEventOrbSublabel(ev)}
                      />
                      <div className="mt-2 max-w-[124px] truncate text-xs font-semibold text-primary">
                        {ev.title}
                      </div>
                      <div className="tabular-nums font-mono text-xs text-secondary">
                        {formatDateShort(ev.eventDate)}
                        {ev.eventTimeEt ? ` · ${ev.eventTimeEt}` : ''}
                      </div>
                    </SurfaceTile>
                  );
                })}
            </div>
          </FlatDataCard>
        </section>
      ),
    },
    movers: {
      id: 'movers',
      label: 'Session Movers',
      description: 'Top session gainers and laggards across tracked stocks.',
      pairedColSpanClass: 'xl:col-span-4',
      pairWith: 'equities',
      render: (isPaired) => (
        <div
          className={cn(
            'grid grid-cols-1 gap-4',
            !isPaired && 'lg:grid-cols-2',
          )}
        >
          <FlatDataCard
            padding="sm"
            header={
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
                  Session Leaders
                </h2>
                <TrendingUp
                  className="h-4 w-4 text-[var(--text-muted)]"
                  aria-hidden="true"
                />
              </div>
            }
          >
            <div className="space-y-2">
              {topGainers.map((g) => (
                <SurfaceTile
                  key={g.symbol}
                  as="button"
                  interactive
                  pressable
                  padding="xs"
                  onClick={() =>
                    navigate(`/stock/${encodeURIComponent(g.symbol)}`)
                  }
                  className={cn(
                    'flex w-full items-center justify-between gap-2',
                    uxFocusRing(),
                  )}
                >
                  <div className="min-w-0">
                    <span className="font-mono text-sm font-bold text-primary">
                      {g.symbol}
                    </span>
                    <span className="ms-2 tabular-nums font-mono text-xs text-secondary">
                      {formatCurrency(
                        primaryCurrency === 'CAD' ? g.priceCad : g.priceUsd,
                        primaryCurrency,
                      )}
                    </span>
                  </div>
                  <span
                    className={cn(
                      'shrink-0 font-mono text-xs font-semibold tabular-nums',
                      g.changePct > 0
                        ? 'text-[var(--gain-text)]'
                        : g.changePct < 0
                          ? 'text-[var(--loss-text)]'
                          : 'text-[var(--text-secondary)]',
                    )}
                  >
                    {formatSignedPercent(g.changePct, { withArrow: true })}
                  </span>
                </SurfaceTile>
              ))}
            </div>
          </FlatDataCard>

          <FlatDataCard
            padding="sm"
            header={
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
                  Session Laggards
                </h2>
                <TrendingDown
                  className="h-4 w-4 text-[var(--text-muted)]"
                  aria-hidden="true"
                />
              </div>
            }
          >
            <div className="space-y-2">
              {topLosers.map((l) => (
                <SurfaceTile
                  key={l.symbol}
                  as="button"
                  interactive
                  pressable
                  padding="xs"
                  onClick={() =>
                    navigate(`/stock/${encodeURIComponent(l.symbol)}`)
                  }
                  className={cn(
                    'flex w-full items-center justify-between gap-2',
                    uxFocusRing(),
                  )}
                >
                  <div className="min-w-0">
                    <span className="font-mono text-sm font-bold text-primary">
                      {l.symbol}
                    </span>
                    <span className="ms-2 tabular-nums font-mono text-xs text-secondary">
                      {formatCurrency(
                        primaryCurrency === 'CAD' ? l.priceCad : l.priceUsd,
                        primaryCurrency,
                      )}
                    </span>
                  </div>
                  <span
                    className={cn(
                      'shrink-0 font-mono text-xs font-semibold tabular-nums',
                      l.changePct > 0
                        ? 'text-[var(--gain-text)]'
                        : l.changePct < 0
                          ? 'text-[var(--loss-text)]'
                          : 'text-[var(--text-secondary)]',
                    )}
                  >
                    {formatSignedPercent(l.changePct, { withArrow: true })}
                  </span>
                </SurfaceTile>
              ))}
            </div>
          </FlatDataCard>
        </div>
      ),
    },
    equities: {
      id: 'equities',
      label: 'Tracked Equities',
      description: 'Searchable list of featured, watched, and all equities.',
      pairedColSpanClass: 'xl:col-span-8',
      pairWith: 'movers',
      render: () => (
        <FlatDataCard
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
                <AppPillSegmentedControl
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
                    className={cn(
                      'h-9 w-48 border border-[var(--border-outline)] bg-[var(--surface-input)] ps-8 pe-3 text-base md:text-xs text-primary placeholder:text-muted focus:border-accent focus:outline-none',
                      uxRadius('pill'),
                    )}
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
                    return renderEquityRow(row, {
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      transform: `translateY(${vRow.start}px)`,
                    });
                  })}
                </div>
              ) : (
                filteredTableRows.map((row) => renderEquityRow(row))
              )}
            </div>
          )}
        </FlatDataCard>
      ),
    },
  };

  const customizationSections: CustomizationSectionItem[] =
    homepageLayout.sectionOrder.map((id) => {
      const meta = sectionRegistry[id];
      const baseItem: CustomizationSectionItem = {
        id,
        label: meta.label,
        description: meta.description,
        visible: homepageLayout.visible[id],
        onToggleVisible: (nextVisible) =>
          updateHomepageLayout({ visible: { [id]: nextVisible } }),
      };

      switch (id) {
        case 'markets':
          return {
            ...baseItem,
            stepper: {
              label: 'Benchmarks shown',
              value: homepageLayout.limits.marketsCount,
              min: 3,
              max: 10,
              step: 1,
              onChange: (val) =>
                updateHomepageLayout({ limits: { marketsCount: val } }),
            },
          };
        case 'news':
          return {
            ...baseItem,
            stepper: {
              label: 'Stories shown',
              value: homepageLayout.limits.newsCount,
              min: 1,
              max: 6,
              step: 1,
              onChange: (val) =>
                updateHomepageLayout({ limits: { newsCount: val } }),
            },
          };
        case 'bubbleMap':
          return {
            ...baseItem,
            stepper: {
              label: 'Bubbles shown',
              value: homepageLayout.limits.bubbleCount,
              min: 1,
              max: 10,
              step: 1,
              onChange: (val) =>
                updateHomepageLayout({ limits: { bubbleCount: val } }),
            },
          };
        case 'events':
          return {
            ...baseItem,
            stepper: {
              label: 'Events shown',
              value: homepageLayout.limits.eventsCount,
              min: 2,
              max: 8,
              step: 1,
              onChange: (val) =>
                updateHomepageLayout({ limits: { eventsCount: val } }),
            },
          };
        case 'movers':
          return {
            ...baseItem,
            stepper: {
              label: 'Rows per side',
              value: homepageLayout.limits.moversCount,
              min: 2,
              max: 6,
              step: 1,
              onChange: (val) =>
                updateHomepageLayout({ limits: { moversCount: val } }),
            },
          };
        default:
          return baseItem;
      }
    });

  const customizationExtraControls: CustomizationControlItem[] = [
    {
      kind: 'segmented',
      id: 'equitiesDefaultFilter',
      label: 'Default Equities Filter',
      description: 'Choose which stock list opens first in Tracked Equities.',
      value: homepageLayout.limits.equitiesDefaultFilter,
      options: [
        { value: 'focused', label: 'Featured' },
        { value: 'watchlist', label: 'Watchlist' },
        { value: 'all', label: 'All (100+)' },
      ],
      onChange: (value) => {
        if (value === 'focused' || value === 'watchlist' || value === 'all') {
          updateHomepageLayout({
            limits: { equitiesDefaultFilter: value },
          });
        }
      },
    },
  ];

  const visibleSections = homepageLayout.sectionOrder.filter(
    (id) => homepageLayout.visible[id],
  );

  if (showSkeleton) {
    return (
      <>
        <h1 className="sr-only" tabIndex={-1}>
          Homepage
        </h1>
        <HomePageSkeleton />
      </>
    );
  }

  return (
    <div className={uxDensityStack()}>
      <h1 className="sr-only" tabIndex={-1}>
        Homepage
      </h1>

      {loadError && (
        <InlineError
          message={loadError}
          onRetry={handleForceSync}
        />
      )}

      {/* Compact Top-Right Utility Bar */}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {overviewProvenance !== 'live' && (
          <GlassBadge
            size="xs"
            variant="provenance"
            value={overviewProvenance}
          />
        )}
        <span className="tabular-nums font-mono text-xs text-[var(--text-muted)]">
          {secondsSinceUpdate !== null
            ? `Synced ${secondsSinceUpdate}s ago`
            : overview?.asOf
              ? `As of ${formatRelativeSeconds(overview.asOf)}`
              : 'Synced'}
        </span>
        <AppPillButton
          size="sm"
          variant="subtle"
          leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
          onClick={handleForceSync}
        >
          Sync
        </AppPillButton>
        <AppPillButton
          size="sm"
          variant="glass"
          data-testid="homepage-customize-button"
          leftIcon={<SlidersHorizontal className="h-3.5 w-3.5" />}
          onClick={() => setCustomizeOpen(true)}
        >
          Customize
        </AppPillButton>
      </div>

      {visibleSections.length === 0 ? (
        <EmptyState
          data-testid="homepage-empty-state"
          icon={<SlidersHorizontal className="h-5 w-5" />}
          title="All homepage sections are hidden"
          description="Turn modules back on or restore defaults to view markets, news, and your portfolio."
          actionLabel="Customize Homepage"
          onAction={() => setCustomizeOpen(true)}
          secondaryActionLabel="Reset Defaults"
          onSecondaryAction={resetHomepageLayout}
        />
      ) : (
        <div className="grid grid-cols-1 gap-[var(--density-section-gap)] xl:grid-cols-12">
          {visibleSections.map((id, idx) => {
            const meta = sectionRegistry[id];
            const isPaired = Boolean(
              meta.pairWith &&
                (visibleSections[idx - 1] === meta.pairWith ||
                  visibleSections[idx + 1] === meta.pairWith),
            );
            const colSpanClass = isPaired
              ? meta.pairedColSpanClass
              : 'xl:col-span-12';

            return (
              <div
                key={id}
                data-section-id={id}
                className={cn('min-w-0', colSpanClass)}
              >
                {meta.render(isPaired)}
              </div>
            );
          })}
        </div>
      )}

      <AppCustomizationSheet
        isOpen={customizeOpen}
        onClose={() => setCustomizeOpen(false)}
        title="Customize Homepage"
        subtitle="Toggle visibility, reorder modules, and adjust density."
        sections={customizationSections}
        onMoveSection={handleMoveSection}
        extraControls={customizationExtraControls}
        onResetDefaults={resetHomepageLayout}
        data-testid="homepage-customization-sheet"
      />
    </div>
  );
};

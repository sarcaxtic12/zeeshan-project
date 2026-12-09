import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  BellPlus,
  Briefcase,
  Building2,
  Clock,
  Cpu,
  ExternalLink,
  FileText,
  Network,
  Radar,
  Star,
  UserCheck,
  X,
} from 'lucide-react';
import {
  computePortfolioPositionMetrics,
  getEntitiesForTicker,
  getMacroSymbol,
  getTickerProfile,
  normalizeTickerSymbol,
  tryConvertUsdToCad,
  type ChartCatalystMarker,
  type ChartRange,
  type CompanyProfile,
  type CompareResponse,
  type DataProvenance,
  type HistoryResponse,
  type ImpactTag,
  type NewsCluster,
  type NewsTriageRecord,
  type PortfolioPosition,
  type PortfolioSummary,
  type Quote,
  type Sec8kFilingEvent,
  type SentimentLabel,
  type SentimentResponse,
  type SmartMoneyTickerResponse,
  type TriageFeedResponse,
  type WatchlistAlertSensitivity,
} from '@meridian/shared';
import {
  GlassBadge,
  GlassButton,
  GlassOrb,
  GlassSegmentedPill,
  GlassVessel,
} from '../../components/glass';
import { HistoricalChart } from '../../components/charts/HistoricalChart';
import { SentimentPanel } from '../../components/charts/SentimentPanel';
import { DualPrice } from '../../components/common/DualPrice';
import { PositionCalculator } from '../../components/common/PositionCalculator';
import { StockDetailSkeleton } from '../../components/layout/Skeletons';
import { NewsFeed } from '../../components/news/NewsFeed';
import { InsiderTable } from '../../components/smartMoney/InsiderTable';
import { InstitutionalTable } from '../../components/smartMoney/InstitutionalTable';
import {
  onRealtimeNews,
  onRealtimeStateSync,
  useQuote,
} from '../../hooks/useLiveQuotes';
import { useTheme } from '../../hooks/useTheme';
import { useWatchlist } from '../../hooks/useWatchlist';
import { InlineError, SurfaceTile, showSnackbar } from '../../design-system';
import { apiGet, apiPut } from '../../lib/api';
import {
  formatCurrency,
  formatDateShort,
  formatMarketCap,
  formatRelativeSeconds,
  formatSignedDollar,
  formatSignedPercent,
  formatVolume,
  safeExternalHref,
} from '../../lib/format';

type DetailTab = 'overview' | 'news' | 'sec-8k' | 'smart-money';

export const StockDetailPage: React.FC = () => {
  const { symbol: rawSymbol = 'NVDA' } = useParams();
  const [searchParams] = useSearchParams();
  const symbol = normalizeTickerSymbol(decodeURIComponent(rawSymbol));
  const navigate = useNavigate();

  const {
    primaryCurrency,
    defaultChartRange,
    showMovingAverages,
    showDrawdowns,
  } = useTheme();
  const { quote: liveQuote, fx, flashDirection, secondsSinceUpdate, isStale } =
    useQuote(symbol);
  const {
    items: watchlistItems,
    isWatched,
    toggleWatchlist,
    reorderWatchlist,
  } = useWatchlist();

  const staticProfile = useMemo(() => getTickerProfile(symbol), [symbol]);
  const macroDef = useMemo(() => getMacroSymbol(symbol), [symbol]);
  const isMacroSymbol = Boolean(macroDef);
  const entityMatches = useMemo(
    () =>
      isMacroSymbol
        ? {
            executives: [],
            supplyChain: [],
            products: [],
            regulatoryMacro: [],
          }
        : getEntitiesForTicker(symbol),
    [isMacroSymbol, symbol],
  );

  const [profile, setProfile] = useState<CompanyProfile | null>(
    staticProfile ?? null,
  );
  const [fetchedQuote, setFetchedQuote] = useState<Quote | null>(null);
  const [ownedPosition, setOwnedPosition] = useState<PortfolioPosition | null>(
    null,
  );
  const [range, setRange] = useState<ChartRange>(defaultChartRange);
  const [chartMode, setChartMode] = useState<'line' | 'candlestick'>('line');

  useEffect(() => {
    setRange(defaultChartRange);
  }, [defaultChartRange]);
  const [compareSymbols, setCompareSymbols] = useState<string[]>([]);
  const [compareData, setCompareData] = useState<CompareResponse | null>(null);

  const [history, setHistory] = useState<HistoryResponse | null>(null);
  const [sentiment, setSentiment] = useState<SentimentResponse | null>(null);
  const [triageRecords, setTriageRecords] = useState<NewsTriageRecord[]>([]);
  const [newsClusters, setNewsClusters] = useState<NewsCluster[]>([]);
  const [pendingNewNewsCount, setPendingNewNewsCount] = useState(0);
  const [newsFilters, setNewsFilters] = useState<{
    source?: string;
    sentiment?: SentimentLabel | 'all';
    impactTag?: ImpactTag | 'all';
    timeWindow?: string;
  }>({});
  const [smartMoney, setSmartMoney] =
    useState<SmartMoneyTickerResponse | null>(null);

  const [loadingCore, setLoadingCore] = useState(true);
  const [coreError, setCoreError] = useState<string | null>(null);
  const [coreReloadKey, setCoreReloadKey] = useState(0);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyReloadKey, setHistoryReloadKey] = useState(0);
  const [loadingSentiment, setLoadingSentiment] = useState(true);
  const [loadingNews, setLoadingNews] = useState(true);
  const [loadingSmartMoney, setLoadingSmartMoney] = useState(true);

  const [activeTab, setActiveTab] = useState<DetailTab>(() => {
    const qTab = searchParams.get('tab')?.toLowerCase();
    if (qTab === 'news') return 'news';
    if (qTab === 'sec-8k' || qTab === '8k') return 'sec-8k';
    if (qTab === 'smart-money') return 'smart-money';
    return 'overview';
  });

  useEffect(() => {
    const qTab = searchParams.get('tab')?.toLowerCase();
    if (qTab === 'news') setActiveTab('news');
    else if (!isMacroSymbol && (qTab === 'sec-8k' || qTab === '8k'))
      setActiveTab('sec-8k');
    else if (!isMacroSymbol && qTab === 'smart-money')
      setActiveTab('smart-money');
    else if (qTab === 'overview') setActiveTab('overview');
  }, [isMacroSymbol, searchParams]);

  useEffect(() => {
    if (
      isMacroSymbol &&
      (activeTab === 'sec-8k' || activeTab === 'smart-money')
    ) {
      setActiveTab('overview');
    }
  }, [activeTab, isMacroSymbol]);

  const [selectedCatalyst, setSelectedCatalyst] =
    useState<ChartCatalystMarker | null>(null);

  // Reset per-symbol state on route change
  useEffect(() => {
    setProfile(getTickerProfile(symbol) ?? null);
    setFetchedQuote(null);
    setCoreError(null);
    setOwnedPosition(null);
    setHistory(null);
    setSentiment(null);
    setTriageRecords([]);
    setNewsClusters([]);
    setPendingNewNewsCount(0);
    setSmartMoney(null);
    setCompareData(null);
    setSelectedCatalyst(null);
  }, [symbol]);

  // Fetch core ticker detail, portfolio position, triage feed, sentiment, smart money
  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    setLoadingCore(true);
    setCoreError(null);
    setLoadingSentiment(true);
    setLoadingSmartMoney(true);

    apiGet<{
      profile?: CompanyProfile;
      quote?: Quote;
      position?: PortfolioPosition | null;
    }>(`/api/market/tickers/${encodeURIComponent(symbol)}`, {
      signal: controller.signal,
    })
      .then((res) => {
        if (!active) return;
        if (res?.profile) setProfile(res.profile);
        if (res?.quote) setFetchedQuote(res.quote);
        if (res?.position) setOwnedPosition(res.position);
      })
      .catch((err) => {
        if (!active || (err instanceof Error && err.name === 'AbortError')) {
          return;
        }
        setCoreError(
          err instanceof Error
            ? err.message
            : `Could not load latest market details for ${symbol}.`,
        );
      })
      .finally(() => {
        if (active) setLoadingCore(false);
      });

    // Also check /api/portfolio if position was not embedded on ticker endpoint
    if (!isMacroSymbol) {
      apiGet<PortfolioSummary>('/api/portfolio', { signal: controller.signal })
        .then((res) => {
          if (!active || !res?.positions) return;
          const found = res.positions.find(
            (p) => normalizeTickerSymbol(p.position.symbol) === symbol,
          );
          if (found) setOwnedPosition(found.position);
        })
        .catch(() => {});
    }

    apiGet<TriageFeedResponse | { items: NewsTriageRecord[] }>(
      `/api/triage/feed?symbol=${encodeURIComponent(symbol)}&limit=15`,
      { signal: controller.signal },
    )
      .then((res) => {
        if (active && Array.isArray(res?.items)) {
          setTriageRecords(res.items);
        }
      })
      .catch(() => {});

    if (isMacroSymbol) {
      setLoadingSentiment(false);
      setLoadingSmartMoney(false);
    } else {
      apiGet<SentimentResponse>(
        `/api/sentiment/${encodeURIComponent(symbol)}`,
        { signal: controller.signal },
      )
        .then((res) => {
          if (active && res && typeof res.mentionCount24h === 'number') {
            setSentiment(res);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (active) setLoadingSentiment(false);
        });

      apiGet<SmartMoneyTickerResponse>(
        `/api/smart-money/tickers/${encodeURIComponent(symbol)}`,
        { signal: controller.signal },
      )
        .then((res) => {
          if (active && res) {
            setSmartMoney(res);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (active) setLoadingSmartMoney(false);
        });
    }

    return () => {
      active = false;
      controller.abort();
    };
  }, [isMacroSymbol, symbol, coreReloadKey]);

  // Fetch historical OHLCV bars & catalyst markers
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setLoadingHistory(true);
    setHistoryError(null);

    apiGet<HistoryResponse>(
      `/api/market/tickers/${encodeURIComponent(symbol)}/history?range=${encodeURIComponent(range)}`,
      { signal: controller.signal },
    )
      .then((res) => {
        if (active) setHistory(res);
      })
      .catch((err) => {
        if (active && !(err instanceof Error && err.name === 'AbortError')) {
          setHistoryError('Could not load chart prices right now.');
        }
      })
      .finally(() => {
        if (active) setLoadingHistory(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [symbol, range, historyReloadKey]);

  // Fetch compare overlay data
  useEffect(() => {
    if (compareSymbols.length === 0) {
      setCompareData(null);
      return;
    }
    let active = true;
    const controller = new AbortController();
    const list = [symbol, ...compareSymbols.filter((s) => s !== symbol)].slice(
      0,
      4,
    );

    apiGet<CompareResponse>(
      `/api/market/compare?symbols=${encodeURIComponent(list.join(','))}&range=${encodeURIComponent(range)}`,
      { signal: controller.signal },
    )
      .then((res) => {
        if (active) setCompareData(res);
      })
      .catch(() => {});

    return () => {
      active = false;
      controller.abort();
    };
  }, [symbol, range, compareSymbols]);

  const fetchTickerNews = useCallback(async () => {
    setLoadingNews(true);
    try {
      const params = new URLSearchParams({
        ticker: symbol,
        limit: '35',
      });
      if (newsFilters.source && newsFilters.source !== 'all') {
        params.set('source', newsFilters.source);
      }
      if (newsFilters.sentiment && newsFilters.sentiment !== 'all') {
        params.set('sentiment', newsFilters.sentiment);
      }
      if (newsFilters.impactTag && newsFilters.impactTag !== 'all') {
        params.set('impactTag', newsFilters.impactTag);
      }
      const res = await apiGet<{ clusters: NewsCluster[] }>(
        `/api/news?${params.toString()}`,
      );
      setNewsClusters(res?.clusters ?? []);
      setPendingNewNewsCount(0);
    } catch {
      // keep existing cached news
    } finally {
      setLoadingNews(false);
    }
  }, [symbol, newsFilters]);

  useEffect(() => {
    void fetchTickerNews();
  }, [fetchTickerNews]);

  useEffect(() => {
    const unsubNews = onRealtimeNews((payload) => {
      if (payload.tickers.some((t) => normalizeTickerSymbol(t) === symbol)) {
        setPendingNewNewsCount((prev) => prev + payload.count);
      }
    });
    const unsubSync = onRealtimeStateSync((domain) => {
      if (domain === 'portfolio') {
        void apiGet<PortfolioSummary>('/api/portfolio', { skipCache: true })
          .then((res) => {
            const found = res?.positions?.find(
              (p) => normalizeTickerSymbol(p.position.symbol) === symbol,
            );
            setOwnedPosition(found ? found.position : null);
          })
          .catch(() => {});
      }
    });
    return () => {
      unsubNews();
      unsubSync();
    };
  }, [symbol]);

  // Synthesize real catalyst markers from history.catalysts, SEC 8-K, Form 4 Insider Buys, and Critical Triage
  const catalystMarkers = useMemo<ChartCatalystMarker[]>(() => {
    const rawMarkers: ChartCatalystMarker[] = [];

    if (history?.catalysts && history.catalysts.length > 0) {
      rawMarkers.push(...history.catalysts);
    } else {
      for (const ev of smartMoney?.sec8k ?? []) {
        rawMarkers.push({
          id: `8k-${ev.id}`,
          date: ev.filingDate.slice(0, 10),
          symbol,
          kind: 'sec_8k',
          severity: ev.severity,
          title: `SEC 8-K (${ev.itemCodes.join(', ')}): ${ev.itemLabels[0] ?? 'Material Event'}`,
          summary: ev.summary,
          url: ev.edgarUrl,
          filingId: ev.id,
        });
      }

      for (const tr of (smartMoney?.insiders ?? []).filter(
        (i) => i.transactionType === 'BUY',
      )) {
        rawMarkers.push({
          id: `ins-${tr.id}`,
          date: tr.transactionDate.slice(0, 10),
          symbol,
          kind: 'insider_buy',
          severity: tr.isClusterBuy ? 'CRITICAL' : 'HIGH',
          title: `Form 4 Insider Buy: ${tr.insiderName} (${formatCurrency(tr.totalValueUsd, 'USD', { compact: true })})`,
          summary: tr.notableReason ?? `${tr.shares.toLocaleString()} shares`,
          impactDirection: 'bullish',
          url: tr.edgarUrl,
        });
      }

      for (const t of triageRecords.filter(
        (r) => r.severity === 'CRITICAL' || r.severity === 'HIGH',
      )) {
        rawMarkers.push({
          id: `tr-${t.id}`,
          date: t.createdAt.slice(0, 10),
          symbol,
          kind: t.severity === 'CRITICAL' ? 'critical_news' : 'high_news',
          severity: t.severity === 'CRITICAL' ? 'CRITICAL' : 'HIGH',
          title: t.headline,
          summary: t.whyItMatters,
          impactDirection: t.impactDirection,
          url: t.url,
          triageId: t.id,
        });
      }
    }

    const deduped: ChartCatalystMarker[] = [];
    const seenKeys = new Set<string>();
    for (const m of rawMarkers) {
      const normKey = `${m.date}:${m.title.trim().toLowerCase().slice(0, 64)}`;
      if (!seenKeys.has(normKey)) {
        seenKeys.add(normKey);
        deduped.push(m);
      }
    }

    return deduped.slice(0, 20);
  }, [history?.catalysts, smartMoney, triageRecords, symbol]);

  const effectiveQuote = liveQuote ?? fetchedQuote;
  const effectiveFxRate = effectiveQuote?.fxRate ?? fx.rate ?? null;
  const lastHistoryBarClose =
    history?.bars && history.bars.length > 0
      ? history.bars[history.bars.length - 1].close
      : 0;
  const effectivePriceUsd =
    effectiveQuote?.priceUsd && effectiveQuote.priceUsd > 0
      ? effectiveQuote.priceUsd
      : lastHistoryBarClose > 0
        ? lastHistoryBarClose
        : 0;

  const quoteProvenance: DataProvenance = effectiveQuote?.provenance
    ? effectiveQuote.provenance
    : effectiveQuote
      ? effectiveQuote.isStale
        ? 'cached'
        : 'live'
      : lastHistoryBarClose > 0
        ? 'cached'
        : 'unavailable';

  // Compute live P&L metrics if the user owns this stock in their portfolio
  const ownedMetrics = useMemo(() => {
    if (!ownedPosition) return null;
    return computePortfolioPositionMetrics(
      ownedPosition,
      effectiveQuote ??
        (effectivePriceUsd > 0
          ? {
              priceUsd: effectivePriceUsd,
              priceCad: tryConvertUsdToCad(effectivePriceUsd, effectiveFxRate),
              changePct: 0,
              provenance: quoteProvenance,
            }
          : null),
      effectiveFxRate,
    );
  }, [
    ownedPosition,
    effectiveQuote,
    effectivePriceUsd,
    effectiveFxRate,
    quoteProvenance,
    isStale,
  ]);

  const handleToggleCompare = (targetSym: string) => {
    const upper = normalizeTickerSymbol(targetSym);
    setCompareSymbols((prev) =>
      prev.includes(upper)
        ? prev.filter((s) => s !== upper)
        : prev.length >= 3
          ? [...prev.slice(1), upper]
          : [...prev, upper],
    );
  };

  // Per-stock Discord alert sensitivity selector
  const watchedItem = useMemo(
    () =>
      watchlistItems.find(
        (item) => normalizeTickerSymbol(item.symbol) === symbol,
      ) ?? null,
    [watchlistItems, symbol],
  );
  const currentSensitivity: WatchlistAlertSensitivity =
    watchedItem?.alertSensitivity ?? 'normal';

  const handleChangeAlertSensitivity = async (
    nextSensitivity: WatchlistAlertSensitivity,
  ) => {
    const updatedList = watchlistItems.some(
      (i) => normalizeTickerSymbol(i.symbol) === symbol,
    )
      ? watchlistItems.map((i) =>
          normalizeTickerSymbol(i.symbol) === symbol
            ? { ...i, alertSensitivity: nextSensitivity }
            : i,
        )
      : [
          ...watchlistItems,
          {
            symbol,
            sortOrder: watchlistItems.length,
            isCustom: !staticProfile?.isTop12,
            alertSensitivity: nextSensitivity,
            addedAt: new Date().toISOString(),
          },
        ];

    reorderWatchlist(updatedList);
    try {
      await apiPut('/api/watchlist', { items: updatedList });
    } catch {
      // optimistic local update already applied
    }
  };

  if (loadingCore && !profile && !effectiveQuote) {
    return <StockDetailSkeleton />;
  }

  const macroCategoryLabel = macroDef
    ? macroDef.category === 'index'
      ? 'Market Index'
      : macroDef.category === 'yield'
        ? 'Interest Rate'
        : macroDef.category === 'volatility'
          ? 'Volatility'
          : macroDef.category === 'commodity'
            ? 'Commodity'
            : macroDef.category === 'fx'
              ? 'Currency'
              : 'Crypto'
    : null;

  const formatMacroValue = (val: number): string => {
    if (!Number.isFinite(val) || val <= 0) return '—';
    if (macroDef?.unit === '%') {
      return `${val.toFixed(2)}%`;
    }
    if (macroDef?.unit === 'pts') {
      return `${val.toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })} pts`;
    }
    return formatCurrency(
      primaryCurrency === 'CAD'
        ? tryConvertUsdToCad(val, effectiveFxRate)
        : val,
      primaryCurrency,
    );
  };

  const displayProfile: CompanyProfile = profile ?? {
    symbol,
    name: macroDef?.label ?? symbol,
    sector:
      macroCategoryLabel ??
      (symbol.endsWith('.TO') ? 'TSX Listed' : 'Equities'),
    industry:
      macroDef?.shortLabel ??
      (symbol.endsWith('.TO') ? 'Canadian Exchange' : 'U.S. Listed'),
    cik: '',
    description: '',
    aliases: [],
    marketCapBillions: 0,
    peRatio: null,
    dividendYield: 0,
    fiftyTwoWeekLow: 0,
    fiftyTwoWeekHigh: 0,
    nextEarningsDate: null,
  };

  const watched = isWatched(symbol);
  const historyTrailingBars = history?.bars?.slice(-252) ?? [];
  const positive52Lows = [
    displayProfile.fiftyTwoWeekLow,
    effectivePriceUsd,
    ...historyTrailingBars.map((b) => b.low),
  ].filter((v) => Number.isFinite(v) && v > 0);
  const positive52Highs = [
    displayProfile.fiftyTwoWeekHigh,
    effectivePriceUsd,
    ...historyTrailingBars.map((b) => b.high),
  ].filter((v) => Number.isFinite(v) && v > 0);
  const effective52Low =
    positive52Lows.length > 0 ? Math.min(...positive52Lows) : 0;
  const effective52High =
    positive52Highs.length > 0 ? Math.max(...positive52Highs) : 0;
  const w52Pct =
    effective52High > effective52Low && effectivePriceUsd > 0
      ? Math.max(
          0,
          Math.min(
            100,
            ((effectivePriceUsd - effective52Low) /
              (effective52High - effective52Low)) *
              100,
          ),
        )
      : 50;

  const sec8kEvents: Sec8kFilingEvent[] = smartMoney?.sec8k ?? [];
  const smartMoneyTotal =
    (smartMoney?.institutional?.length ?? 0) +
    (smartMoney?.insiders?.length ?? 0);

  const totalEntitiesCount =
    entityMatches.executives.length +
    entityMatches.supplyChain.length +
    entityMatches.products.length +
    entityMatches.regulatoryMacro.length;

  return (
    <div className="space-y-5">
      {/* Top Breadcrumb + Watchlist & Alert Priority Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <GlassButton
          size="sm"
          variant="subtle"
          leftIcon={<ArrowLeft className="h-3.5 w-3.5" />}
          onClick={() => navigate('/')}
        >
          Back to Markets
        </GlassButton>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-secondary">
              Alert Priority:
            </span>
            <GlassSegmentedPill
              size="sm"
              mode="segmented"
              ariaLabel="Per-stock Discord alert sensitivity"
              options={[
                { value: 'siren', label: 'Urgent' },
                { value: 'normal', label: 'Normal' },
                { value: 'silent', label: 'Muted' },
              ]}
              value={currentSensitivity}
              onChange={handleChangeAlertSensitivity}
            />
          </div>

          <GlassButton
            size="sm"
            variant="glass"
            active={watched}
            activeTone="warn"
            leftIcon={
              <Star
                className={`h-4 w-4 ${watched ? 'fill-current' : ''}`}
                aria-hidden="true"
              />
            }
            onClick={() => {
              const wasWatched = watched;
              toggleWatchlist(symbol);
              if (wasWatched) {
                showSnackbar({
                  message: `Removed ${symbol} from your watchlist.`,
                  actionLabel: 'Undo',
                  onAction: () => toggleWatchlist(symbol),
                });
              }
            }}
          >
            {watched ? 'Watching' : 'Watch'}
          </GlassButton>

          <GlassButton
            size="sm"
            variant="subtle"
            leftIcon={<BellPlus className="h-4 w-4" />}
            onClick={() =>
              navigate(`/watchlist?symbol=${encodeURIComponent(symbol)}`)
            }
          >
            Set Alert
          </GlassButton>
        </div>
      </div>

      {coreError && !effectiveQuote && (
        <InlineError
          message={coreError}
          onRetry={() => setCoreReloadKey((k) => k + 1)}
        />
      )}

      {/* Hero Header + Live Dual Price + "Your Position" P&L Pill */}
      <GlassVessel padding="lg" variant="elevated">
        <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-start">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-mono text-2xl font-bold tracking-tight text-primary sm:text-3xl">
                {displayProfile.symbol}
              </h1>
              <span className="text-lg font-medium text-secondary">
                {displayProfile.name}
              </span>
              <GlassBadge size="xs" tone="neutral">
                {displayProfile.sector}
              </GlassBadge>
              {displayProfile.industry && (
                <GlassBadge size="xs" tone="neutral">
                  {displayProfile.industry}
                </GlassBadge>
              )}
              {quoteProvenance !== 'live' && (
                <GlassBadge
                  size="xs"
                  variant="provenance"
                  value={quoteProvenance}
                />
              )}
            </div>

            <div className="mt-3.5 flex flex-wrap items-center gap-4">
              {isMacroSymbol && macroDef && macroDef.unit !== 'USD' ? (
                <div className="flex flex-wrap items-baseline gap-3">
                  <span className="tabular-nums font-mono text-2xl font-bold tracking-tight text-primary sm:text-3xl">
                    {effectivePriceUsd > 0
                      ? formatMacroValue(effectivePriceUsd)
                      : 'Unavailable'}
                  </span>
                  {effectiveQuote && effectivePriceUsd > 0 && (
                    <GlassBadge
                      size="sm"
                      tone={
                        effectiveQuote.changePct > 0.05
                          ? 'gain'
                          : effectiveQuote.changePct < -0.05
                            ? 'loss'
                            : 'neutral'
                      }
                    >
                      {formatSignedPercent(effectiveQuote.changePct, {
                        withArrow: true,
                      })}
                    </GlassBadge>
                  )}
                </div>
              ) : (
                <DualPrice
                  priceUsd={effectivePriceUsd}
                  fxRate={effectiveFxRate}
                  primaryCurrency={primaryCurrency}
                  changePct={effectiveQuote?.changePct}
                  changeUsd={effectiveQuote?.changeUsd}
                  size="xl"
                  flashDirection={flashDirection}
                  isStale={isStale || Boolean(effectiveQuote?.isStale)}
                  provenance={quoteProvenance}
                />
              )}

              {/* "Your Position" P&L Glass Pill (shown automatically when owned in portfolio!) */}
              {ownedPosition && ownedMetrics && (
                <button
                  type="button"
                  data-testid="stock-your-position-pill"
                  onClick={() => navigate('/portfolio')}
                  className="lg-surface lg-surface-elevated flex flex-wrap items-center gap-3 rounded-full border border-[var(--accent)]/35 px-4 py-2 text-left transition-colors hover:border-[var(--accent)]"
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-accent">
                    <Briefcase className="h-3.5 w-3.5" />
                    <span>Your Position: {ownedPosition.shares} sh</span>
                  </div>
                  <div className="tabular-nums font-mono text-xs text-primary">
                    {formatCurrency(
                      primaryCurrency === 'CAD'
                        ? ownedMetrics.marketValueCad
                        : ownedMetrics.marketValueUsd,
                      primaryCurrency,
                    )}
                  </div>
                  <GlassBadge
                    size="xs"
                    tone={
                      (ownedMetrics.unrealizedGainPct ?? 0) >= 0
                        ? 'gain'
                        : 'loss'
                    }
                  >
                    {formatSignedDollar(
                      primaryCurrency === 'CAD'
                        ? ownedMetrics.unrealizedGainCad
                        : ownedMetrics.unrealizedGainUsd,
                      primaryCurrency,
                    )}{' '}
                    ({formatSignedPercent(ownedMetrics.unrealizedGainPct)})
                  </GlassBadge>
                </button>
              )}
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-3 text-xs text-muted">
              <span className="tabular-nums font-mono">
                {secondsSinceUpdate !== null
                  ? `Last updated ${secondsSinceUpdate}s ago`
                  : effectiveQuote?.updatedAt
                    ? `Updated ${formatRelativeSeconds(effectiveQuote.updatedAt)}`
                    : 'Syncing live feed'}
              </span>
              {effectiveQuote?.source && (
                <span>· Source: {effectiveQuote.source}</span>
              )}
              {displayProfile.cik && (
                <span className="font-mono">· SEC CIK {displayProfile.cik}</span>
              )}
            </div>
          </div>

          {/* Key Fundamentals Summary Tile */}
          {isMacroSymbol ? (
            <SurfaceTile
              tier="nested"
              padding="none"
              className="grid grid-cols-2 gap-x-6 gap-y-2.5 p-4 text-xs lg:w-[360px]"
            >
              <div className="col-span-2">
                <div className="text-xs text-muted">Today&apos;s Range</div>
                <div className="tabular-nums mt-0.5 whitespace-nowrap font-mono font-medium text-primary">
                  {effectiveQuote && effectiveQuote.lowUsd > 0
                    ? `${formatMacroValue(effectiveQuote.lowUsd)} – ${formatMacroValue(effectiveQuote.highUsd)}`
                    : '—'}
                </div>
              </div>

              {effective52High > effective52Low && (
                <div className="col-span-2 pt-1.5">
                  <div className="tabular-nums flex justify-between gap-2 font-mono text-xs text-muted">
                    <span>52W Low {formatMacroValue(effective52Low)}</span>
                    <span>52W High {formatMacroValue(effective52High)}</span>
                  </div>
                  <div className="relative mt-1 h-2 overflow-hidden rounded-full bg-[var(--border-subtle)]">
                    <div
                      className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-[var(--motion-spatial-default)] motion-reduce:transition-none"
                      style={{ width: `${w52Pct}%` }}
                    />
                  </div>
                </div>
              )}
            </SurfaceTile>
          ) : (
            <SurfaceTile
              tier="nested"
              padding="none"
              className="grid grid-cols-2 gap-x-6 gap-y-2.5 p-4 text-xs sm:grid-cols-3 lg:w-[460px]"
            >
              <div className="col-span-2 sm:col-span-1">
                <div className="text-xs text-muted">Today&apos;s Range</div>
                <div className="tabular-nums mt-0.5 whitespace-nowrap font-mono font-medium text-primary">
                  {effectiveQuote && effectiveQuote.lowUsd > 0
                    ? `${formatCurrency(
                        primaryCurrency === 'CAD'
                          ? tryConvertUsdToCad(
                              effectiveQuote.lowUsd,
                              effectiveFxRate,
                            )
                          : effectiveQuote.lowUsd,
                        primaryCurrency,
                      )} – ${formatCurrency(
                        primaryCurrency === 'CAD'
                          ? tryConvertUsdToCad(
                              effectiveQuote.highUsd,
                              effectiveFxRate,
                            )
                          : effectiveQuote.highUsd,
                        primaryCurrency,
                      )}`
                    : '—'}
                </div>
              </div>
              <div>
                <div className="text-xs text-muted">Company Size</div>
                <div className="tabular-nums mt-0.5 font-mono font-medium text-primary">
                  {displayProfile.marketCapBillions !== null &&
                  displayProfile.marketCapBillions > 0
                    ? formatMarketCap(displayProfile.marketCapBillions)
                    : '—'}
                </div>
              </div>
              <div>
                <div className="text-xs text-muted">Price / Earnings</div>
                <div className="tabular-nums mt-0.5 font-mono font-medium text-primary">
                  {displayProfile.peRatio !== null
                    ? displayProfile.peRatio.toFixed(1)
                    : '—'}
                </div>
              </div>
              <div>
                <div className="text-xs text-muted">Shares Traded</div>
                <div className="tabular-nums mt-0.5 font-mono font-medium text-primary">
                  {effectiveQuote?.volume
                    ? formatVolume(effectiveQuote.volume)
                    : '—'}
                </div>
              </div>
              <div>
                <div className="text-xs text-muted">Dividend Yield</div>
                <div className="tabular-nums mt-0.5 font-mono font-medium text-primary">
                  {displayProfile.dividendYield > 0
                    ? `${displayProfile.dividendYield.toFixed(2)}%`
                    : '0.00%'}
                </div>
              </div>
              <div>
                <div className="text-xs text-muted">Next Earnings</div>
                <div className="mt-0.5 font-mono font-medium text-primary">
                  {displayProfile.nextEarningsDate
                    ? formatDateShort(displayProfile.nextEarningsDate)
                    : '—'}
                </div>
              </div>

              {effective52High > effective52Low && (
                <div className="col-span-2 pt-1.5 sm:col-span-3">
                  <div className="tabular-nums flex justify-between gap-2 font-mono text-xs text-muted">
                    <span>
                      52W Low{' '}
                      {formatCurrency(
                        primaryCurrency === 'CAD'
                          ? tryConvertUsdToCad(effective52Low, effectiveFxRate)
                          : effective52Low,
                        primaryCurrency,
                      )}
                    </span>
                    <span>
                      52W High{' '}
                      {formatCurrency(
                        primaryCurrency === 'CAD'
                          ? tryConvertUsdToCad(effective52High, effectiveFxRate)
                          : effective52High,
                        primaryCurrency,
                      )}
                    </span>
                  </div>
                  <div className="relative mt-1 h-2 overflow-hidden rounded-full bg-[var(--border-subtle)]">
                    <div
                      className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-[var(--motion-spatial-default)] motion-reduce:transition-none"
                      style={{ width: `${w52Pct}%` }}
                    />
                  </div>
                </div>
              )}
            </SurfaceTile>
          )}
        </div>

        {displayProfile.description && (
          <p className="mt-3.5 border-t border-[var(--border-subtle)] pt-3 text-xs leading-relaxed text-secondary">
            {displayProfile.description}
          </p>
        )}
      </GlassVessel>

      {/* Section Navigation Tabs — placed right below Hero so HistoricalChart sits above the fold */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <GlassSegmentedPill
          ariaLabel="Stock intelligence tabs"
          options={
            isMacroSymbol
              ? [
                  { value: 'overview' as DetailTab, label: 'Price Chart' },
                  {
                    value: 'news' as DetailTab,
                    label: 'Related News',
                    count: triageRecords.length + newsClusters.length,
                  },
                ]
              : [
                  {
                    value: 'overview' as DetailTab,
                    label: 'Price Chart & Sentiment',
                  },
                  {
                    value: 'news' as DetailTab,
                    label: 'AI News & Headlines',
                    count: triageRecords.length + newsClusters.length,
                  },
                  {
                    value: 'sec-8k' as DetailTab,
                    label: 'Major Filings (8-K)',
                    count: sec8kEvents.length,
                  },
                  {
                    value: 'smart-money' as DetailTab,
                    label: 'Insiders & Big Funds',
                    count: smartMoneyTotal,
                  },
                ]
          }
          value={activeTab}
          onChange={setActiveTab}
        />
      </div>

      {/* Selected Catalyst Event Bubble Spotlight */}
      {selectedCatalyst && (
        <GlassVessel
          role="dialog"
          aria-label="Catalyst event detail"
          padding="sm"
          tone="accent"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <GlassBadge
                  size="xs"
                  variant="severity"
                  value={selectedCatalyst.severity}
                />
                <GlassBadge size="xs" tone="accent">
                  {selectedCatalyst.kind.replace('_', ' ').toUpperCase()}
                </GlassBadge>
                <span className="font-mono text-xs text-secondary">
                  {formatDateShort(selectedCatalyst.date)}
                </span>
              </div>
              <h3 className="mt-1.5 text-sm font-semibold text-primary">
                {selectedCatalyst.title}
              </h3>
              {selectedCatalyst.summary && (
                <p className="mt-1 text-xs text-secondary">
                  {selectedCatalyst.summary}
                </p>
              )}
              {safeExternalHref(selectedCatalyst.url) && (
                <a
                  href={safeExternalHref(selectedCatalyst.url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                >
                  Open official filing / source
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              )}
            </div>
            <GlassButton
              size="xs"
              shape="circle"
              variant="subtle"
              aria-label="Dismiss catalyst preview"
              onClick={() => setSelectedCatalyst(null)}
            >
              <X className="h-4 w-4" />
            </GlassButton>
          </div>
        </GlassVessel>
      )}

      {/* TAB 1: Price Chart + Position Calculator + Major Events */}
      {activeTab === 'overview' && (
        <div className="space-y-5">
          {historyError && (
            <InlineError
              message={historyError}
              onRetry={() => setHistoryReloadKey((k) => k + 1)}
            />
          )}
          <div
            className={
              isMacroSymbol
                ? 'grid grid-cols-1 gap-5'
                : 'grid grid-cols-1 gap-5 xl:grid-cols-3'
            }
          >
            <div className={isMacroSymbol ? '' : 'xl:col-span-2'}>
              <GlassVessel
                padding="sm"
                header={
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-primary">
                        {isMacroSymbol
                          ? 'Price History'
                          : 'Price History & Major Events'}
                      </span>
                      {(history?.provenance ?? quoteProvenance) !== 'live' && (
                        <GlassBadge
                          size="xs"
                          variant="provenance"
                          value={history?.provenance ?? quoteProvenance}
                        />
                      )}
                    </div>
                    {!isMacroSymbol && catalystMarkers.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs text-secondary">
                          Key events:
                        </span>
                        {catalystMarkers.slice(0, 4).map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => setSelectedCatalyst(m)}
                            className="coarse-hit-target rounded-full border border-[var(--border-subtle)] bg-[var(--surface-low)] px-2.5 py-0.5 font-mono text-xs font-medium text-primary hover:border-[var(--accent)]"
                          >
                            {m.date.slice(5)} · {m.kind.replace('_', ' ')}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                }
              >
                <HistoricalChart
                  symbol={symbol}
                  history={history}
                  range={range}
                  onRangeChange={setRange}
                  mode={chartMode}
                  onModeChange={setChartMode}
                  primaryCurrency={primaryCurrency}
                  fxRate={effectiveFxRate}
                  showSma50={showMovingAverages}
                  showSma200={showMovingAverages}
                  showDrawdowns={showDrawdowns}
                  catalysts={isMacroSymbol ? [] : catalystMarkers}
                  onSelectCatalyst={setSelectedCatalyst}
                  compareData={compareData}
                  compareSymbols={compareSymbols}
                  onToggleCompareSymbol={handleToggleCompare}
                  isLoading={loadingHistory}
                />
              </GlassVessel>
            </div>

            {!isMacroSymbol && (
              <div className="space-y-4">
                <PositionCalculator
                  symbol={symbol}
                  priceUsd={effectivePriceUsd}
                  fxRate={effectiveFxRate}
                  primaryCurrency={primaryCurrency}
                />

                {/* Recent Catalyst Bubbles Summary List */}
                <GlassVessel
                  padding="sm"
                  header={
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-primary">
                        Recent Catalyst Events ({catalystMarkers.length})
                      </span>
                      <Radar className="h-3.5 w-3.5 text-accent" />
                    </div>
                  }
                >
                  {catalystMarkers.length === 0 ? (
                    <p className="py-3 text-xs text-secondary">
                      No SEC 8-K, Form 4 cluster buy, or critical news catalyst
                      recorded in this window.
                    </p>
                  ) : (
                    <div className="max-h-60 space-y-2 overflow-y-auto">
                      {catalystMarkers.slice(0, 6).map((cat) => (
                        <SurfaceTile
                          as="button"
                          key={cat.id}
                          tier="nested"
                          padding="none"
                          interactive
                          pressable
                          onClick={() => setSelectedCatalyst(cat)}
                          className="block w-full p-2.5 text-left text-xs hover:border-[var(--accent)]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <GlassBadge
                              size="xs"
                              variant="severity"
                              value={cat.severity}
                            />
                            <span className="font-mono text-xs text-muted">
                              {formatDateShort(cat.date)}
                            </span>
                          </div>
                          <div className="mt-1 line-clamp-2 font-medium text-primary">
                            {cat.title}
                          </div>
                        </SurfaceTile>
                      ))}
                    </div>
                  )}
                </GlassVessel>
              </div>
            )}
          </div>

          {!isMacroSymbol && (
            <SentimentPanel
              symbol={symbol}
              sentiment={sentiment}
              primaryCurrency={primaryCurrency}
              fxRate={effectiveFxRate}
              isLoading={loadingSentiment}
            />
          )}
        </div>
      )}

      {/* TAB 2: Live AI Triage & Verified News */}
      {activeTab === 'news' && (
        <div className="space-y-5">
          {triageRecords.length > 0 && (
            <GlassVessel
              header={
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Radar className="h-4 w-4 text-accent" />
                    <h2 className="text-sm font-semibold text-primary">
                      AI News Highlight for {symbol}
                    </h2>
                  </div>
                  <GlassBadge size="xs" tone="accent">
                    {triageRecords.length} analyzed
                  </GlassBadge>
                </div>
              }
            >
              <div className="space-y-3">
                {triageRecords.map((item) => (
                  <SurfaceTile
                    key={item.id}
                    tier="nested"
                    padding="sm"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      {item.analysisStatus === 'pending' ? (
                        <div className="inline-flex items-center gap-2 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-medium text-accent">
                          <GlassOrb size="xs" sizePx={20} loading />
                          <span>Analyzing with Gemini...</span>
                        </div>
                      ) : (
                        <>
                          <GlassBadge
                            size="xs"
                            variant="severity"
                            value={item.severity}
                          />
                          <GlassBadge
                            size="xs"
                            variant="impact"
                            value={item.impactDirection}
                          />
                          <GlassBadge
                            size="xs"
                            variant="relevancy"
                            value={item.relevancyScore}
                          />
                          <GlassBadge
                            size="xs"
                            variant="surprise"
                            value={item.surpriseFactor}
                          />
                        </>
                      )}
                      {item.matchedEntities.map((ent) => (
                        <GlassBadge
                          key={ent}
                          size="xs"
                          variant="entity"
                          value={ent}
                        />
                      ))}
                    </div>
                    <a
                      href={safeExternalHref(item.url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1.5 block text-sm font-semibold text-primary hover:text-accent"
                    >
                      {item.headline}
                    </a>
                    {item.whyItMatters && (
                      <p className="mt-1 text-xs leading-relaxed text-secondary">
                        {item.whyItMatters}
                      </p>
                    )}
                  </SurfaceTile>
                ))}
              </div>
            </GlassVessel>
          )}

          <NewsFeed
            clusters={newsClusters}
            activeSymbol={symbol}
            pendingNewCount={pendingNewNewsCount}
            onLoadPendingNew={() => void fetchTickerNews()}
            selectedSource={newsFilters.source}
            selectedSentiment={newsFilters.sentiment}
            selectedImpactTag={newsFilters.impactTag}
            onFilterChange={(f) =>
              setNewsFilters((prev) => ({ ...prev, ...f }))
            }
            onSelectTicker={(sym) =>
              navigate(`/stock/${encodeURIComponent(sym)}`)
            }
            isLoading={loadingNews}
          />
        </div>
      )}

      {/* TAB 3: Real SEC Form 8-K Material Filings */}
      {!isMacroSymbol && activeTab === 'sec-8k' && (
        <GlassVessel
          header={
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileText className="h-4 w-4 text-accent" />
                <h2 className="text-sm font-semibold text-primary">
                  SEC Form 8-K Material Corporate Events ({sec8kEvents.length})
                </h2>
              </div>
              <GlassBadge
                size="xs"
                variant="provenance"
                value={smartMoney?.provenance ?? 'live'}
              />
            </div>
          }
        >
          {sec8kEvents.length === 0 ? (
            <p className="py-8 text-center text-xs text-secondary">
              No recent material SEC Form 8-K filings recorded for {symbol}.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)]">
              {sec8kEvents.map((ev) => (
                <div key={ev.id} className="py-3.5 first:pt-1 last:pb-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <GlassBadge
                        size="xs"
                        variant="severity"
                        value={ev.severity}
                      />
                      {ev.itemCodes.map((code, idx) => (
                        <GlassBadge key={code} size="xs" tone="accent">
                          Item {code}
                          {ev.itemLabels[idx] ? ` · ${ev.itemLabels[idx]}` : ''}
                        </GlassBadge>
                      ))}
                    </div>
                    <span className="font-mono text-xs text-secondary">
                      Filed {formatDateShort(ev.filingDate)}
                    </span>
                  </div>
                  {ev.summary && (
                    <p className="mt-1.5 text-xs leading-relaxed text-primary">
                      {ev.summary}
                    </p>
                  )}
                  {safeExternalHref(ev.edgarUrl) && (
                    <div className="mt-2">
                      <a
                        href={safeExternalHref(ev.edgarUrl)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                      >
                        View official SEC EDGAR Form 8-K ({ev.id})
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </GlassVessel>
      )}

      {/* TAB 4: Real SEC Form 4 Insiders & On-Demand 13F Institutional Holdings */}
      {!isMacroSymbol && activeTab === 'smart-money' && (
        <div className="space-y-5">
          {/* 45-Day SEC 13F Lag Notice */}
          <GlassVessel padding="sm" tone="warn">
            <div className="flex items-center gap-2 text-xs text-warn-text">
              <Clock className="h-4 w-4 shrink-0" />
              <span>
                <strong>SEC 13F Disclosure Lag Notice:</strong>{' '}
                {smartMoney?.lagNotice ??
                  'Institutional 13F-HR holdings are reported quarterly up to 45 days after quarter-end. Form 4 insider trades are reported within 2 business days.'}
              </span>
            </div>
          </GlassVessel>

          <InsiderTable
            trades={smartMoney?.insiders ?? []}
            fxRate={effectiveFxRate}
            onSelectTicker={(sym) =>
              navigate(`/stock/${encodeURIComponent(sym)}`)
            }
            isLoading={loadingSmartMoney}
          />

          <InstitutionalTable
            holdings={smartMoney?.institutional ?? []}
            lagNotice={
              smartMoney?.lagNotice ??
              'SEC 13F filings carry up to a 45-day quarterly reporting lag.'
            }
            fxRate={effectiveFxRate}
            onSelectFund={(fundId) =>
              navigate(`/funds/${encodeURIComponent(fundId)}`)
            }
            onSelectTicker={(sym) =>
              navigate(`/stock/${encodeURIComponent(sym)}`)
            }
            isLoading={loadingSmartMoney}
          />
        </div>
      )}
      {/* Entity & Executive Watch Vessel (mounted below chart for quick news matching context) */}
      {!isMacroSymbol && totalEntitiesCount > 0 && (
        <GlassVessel
          padding="sm"
          data-testid="entity-watch-vessel"
          header={
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Network className="h-4 w-4 text-accent" aria-hidden="true" />
                <span className="text-xs font-semibold text-primary">
                  Key People, Partners &amp; Products for {symbol}
                </span>
              </div>
              <span className="text-xs text-secondary">
                News mentioning these leaders, suppliers, or products is linked
                to {symbol}
              </span>
            </div>
          }
        >
          <div className="flex flex-wrap items-center gap-2">
            {entityMatches.executives.map((exec) => (
              <GlassBadge
                key={exec.name}
                size="sm"
                variant="entity"
                icon={<UserCheck className="h-3 w-3" />}
                value={`${exec.name} (${exec.role})`}
              />
            ))}
            {entityMatches.supplyChain.map((sc) => (
              <GlassBadge
                key={sc.entity}
                size="sm"
                tone="warn"
                icon={<Building2 className="h-3 w-3" />}
              >
                Supplier: {sc.entity} ({sc.category})
              </GlassBadge>
            ))}
            {entityMatches.products.map((prod) => (
              <GlassBadge
                key={prod.name}
                size="sm"
                tone="gain"
                icon={<Cpu className="h-3 w-3" />}
              >
                Product: {prod.name}
              </GlassBadge>
            ))}
            {entityMatches.regulatoryMacro.slice(0, 4).map((reg) => (
              <GlassBadge key={reg.phrase} size="xs" tone="neutral">
                Topic: {reg.phrase}
              </GlassBadge>
            ))}
          </div>
        </GlassVessel>
      )}
    </div>
  );
};

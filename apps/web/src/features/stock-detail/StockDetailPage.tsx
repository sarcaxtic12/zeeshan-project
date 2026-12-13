import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  BellPlus,
  Briefcase,
  Building2,
  Cpu,
  ExternalLink,
  FileText,
  Network,
  Radar,
  RefreshCw,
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
  type PortfolioPosition,
  type PortfolioSummary,
  type Quote,
  type Sec8kFilingEvent,
  type SmartMoneyTickerResponse,
  type VerifiedStoryCluster,
  type WatchlistAlertSensitivity,
} from '@meridian/shared';
import {
  AppPillButton,
  AppPillSegmentedControl,
  AppPillTabs,
  AppStatusBadge,
  EmptyState,
  FlatDataCard,
  InlineError,
  SurfaceTile,
  showSnackbar,
  uxRadius,
} from '../../design-system';
import { HistoricalChart } from '../../components/charts/HistoricalChart';
import { DualPrice } from '../../components/common/DualPrice';
import { PositionCalculator } from '../../components/common/PositionCalculator';
import { PrivacyValue } from '../../components/common/PrivacyValue';
import { StoryCard } from '../../components/feed/StoryCard';
import { StoryDetailDrawer } from '../../components/feed/StoryDetailDrawer';
import { StockDetailSkeleton } from '../../components/layout/Skeletons';
import { InsiderTable } from '../../components/smartMoney/InsiderTable';
import { Sec8kTable } from '../../components/smartMoney/Sec8kTable';
import { onRealtimeStateSync, useQuote } from '../../hooks/useLiveQuotes';
import { useStoryDrawer } from '../../hooks/useStoryDrawer';
import { useTheme } from '../../hooks/useTheme';
import { useWatchlist } from '../../hooks/useWatchlist';
import { apiGet, apiPut, getVerifiedFeed } from '../../lib/api';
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
import { ROUTES, stockDetailPath } from '../../routes';

type DetailTab = 'overview' | 'news' | 'filings';

function resolveTabFromQuery(raw: string | null, isMacro: boolean): DetailTab {
  const qTab = raw?.toLowerCase();
  if (qTab === 'news' || qTab === 'stories') return 'news';
  if (
    !isMacro &&
    (qTab === 'filings' ||
      qTab === 'sec-8k' ||
      qTab === '8k' ||
      qTab === 'smart-money')
  ) {
    return 'filings';
  }
  return 'overview';
}

export const StockDetailPage: React.FC = () => {
  const { symbol: rawSymbol = 'NVDA' } = useParams();
  const [searchParams] = useSearchParams();
  const symbol = normalizeTickerSymbol(decodeURIComponent(rawSymbol));
  const navigate = useNavigate();

  const { storyId, openStory, closeStory } = useStoryDrawer();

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
    symbols: watchedSymbols,
    isWatched,
    toggleWatchlist,
    reorderWatchlist,
  } = useWatchlist();

  const trackedSymbolSet = useMemo(() => {
    const set = new Set<string>(watchedSymbols);
    set.add(symbol);
    return set;
  }, [watchedSymbols, symbol]);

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
  const [verifiedStories, setVerifiedStories] = useState<
    VerifiedStoryCluster[]
  >([]);
  const [storiesError, setStoriesError] = useState<string | null>(null);
  const [smartMoney, setSmartMoney] =
    useState<SmartMoneyTickerResponse | null>(null);

  const [loadingCore, setLoadingCore] = useState(true);
  const [coreError, setCoreError] = useState<string | null>(null);
  const [coreReloadKey, setCoreReloadKey] = useState(0);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyReloadKey, setHistoryReloadKey] = useState(0);
  const [loadingStories, setLoadingStories] = useState(true);
  const [loadingSmartMoney, setLoadingSmartMoney] = useState(true);

  const [activeTab, setActiveTab] = useState<DetailTab>(() =>
    resolveTabFromQuery(searchParams.get('tab'), isMacroSymbol),
  );

  useEffect(() => {
    const qTab = searchParams.get('tab');
    if (qTab) {
      setActiveTab(resolveTabFromQuery(qTab, isMacroSymbol));
    }
  }, [isMacroSymbol, searchParams]);

  useEffect(() => {
    if (isMacroSymbol && activeTab === 'filings') {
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
    setVerifiedStories([]);
    setStoriesError(null);
    setSmartMoney(null);
    setCompareData(null);
    setSelectedCatalyst(null);
  }, [symbol]);

  // Fetch core ticker detail, portfolio position, and filings (8-K & Form 4)
  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    setLoadingCore(true);
    setCoreError(null);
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

    if (!isMacroSymbol) {
      apiGet<PortfolioSummary>('/api/portfolio', {
        skipCache: true,
        signal: controller.signal,
      })
        .then((res) => {
          if (!active || !res?.positions) return;
          const found = res.positions.find(
            (p) => normalizeTickerSymbol(p.position.symbol) === symbol,
          );
          if (found) setOwnedPosition(found.position);
        })
        .catch(() => {
          // portfolio position lookup is optional on ticker page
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
        .catch(() => {
          // filings panel handles empty state gracefully
        })
        .finally(() => {
          if (active) setLoadingSmartMoney(false);
        });
    } else {
      setLoadingSmartMoney(false);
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
      .catch(() => {
        // ignore transient compare overlay errors
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [symbol, range, compareSymbols]);

  // Fetch Verified Stories for this symbol
  const fetchVerifiedStories = useCallback(
    async (signal?: AbortSignal) => {
      setLoadingStories(true);
      setStoriesError(null);
      try {
        const res = await getVerifiedFeed(
          { symbol, limit: 25 },
          { signal },
        );
        setVerifiedStories(Array.isArray(res?.items) ? res.items : []);
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        setStoriesError(
          err instanceof Error
            ? err.message
            : `Could not load verified stories for ${symbol}.`,
        );
      } finally {
        setLoadingStories(false);
      }
    },
    [symbol],
  );

  useEffect(() => {
    const controller = new AbortController();
    void fetchVerifiedStories(controller.signal);
    return () => {
      controller.abort();
    };
  }, [fetchVerifiedStories]);

  useEffect(() => {
    const unsubSync = onRealtimeStateSync((domain) => {
      if (domain === 'portfolio') {
        void apiGet<PortfolioSummary>('/api/portfolio', { skipCache: true })
          .then((res) => {
            const found = res?.positions?.find(
              (p) => normalizeTickerSymbol(p.position.symbol) === symbol,
            );
            setOwnedPosition(found ? found.position : null);
          })
          .catch(() => {
            // keep last known position
          });
      }
    });
    return () => {
      unsubSync();
    };
  }, [symbol]);

  // Catalyst markers from history.catalysts or SEC 8-K + Form 4 Insider Buys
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
  }, [history?.catalysts, smartMoney, symbol]);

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

  // Per-stock alert sensitivity selector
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

  const activeDrawerStory = useMemo(
    () =>
      storyId
        ? verifiedStories.find((s) => s.clusterId === storyId) ?? null
        : null,
    [storyId, verifiedStories],
  );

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
  const insiderTrades = smartMoney?.insiders ?? [];
  const filingsCount = sec8kEvents.length + insiderTrades.length;

  const totalEntitiesCount =
    entityMatches.executives.length +
    entityMatches.supplyChain.length +
    entityMatches.products.length +
    entityMatches.regulatoryMacro.length;

  return (
    <div className="space-y-5">
      {/* Top Breadcrumb + Watchlist & Alert Priority Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <AppPillButton
          size="sm"
          variant="subtle"
          leftIcon={<ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />}
          onClick={() => navigate(ROUTES.STOCKS)}
        >
          Back to Stocks
        </AppPillButton>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              Alert Priority:
            </span>
            <AppPillSegmentedControl<WatchlistAlertSensitivity>
              size="sm"
              ariaLabel="Per-stock alert sensitivity"
              options={[
                { value: 'siren', label: 'Urgent' },
                { value: 'normal', label: 'Normal' },
                { value: 'silent', label: 'Muted' },
              ]}
              value={currentSensitivity}
              onChange={(val) => void handleChangeAlertSensitivity(val)}
            />
          </div>

          <AppPillButton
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
                  durationMs: 6000,
                  onAction: () => toggleWatchlist(symbol),
                });
              }
            }}
          >
            {watched ? 'Watching' : 'Watch'}
          </AppPillButton>

          <AppPillButton
            size="sm"
            variant="subtle"
            leftIcon={<BellPlus className="h-4 w-4" aria-hidden="true" />}
            onClick={() =>
              navigate(
                `${ROUTES.STOCKS}?tab=alerts&symbol=${encodeURIComponent(symbol)}`,
              )
            }
          >
            Set Alert
          </AppPillButton>
        </div>
      </div>

      {coreError && !effectiveQuote && (
        <InlineError
          message={coreError}
          onRetry={() => setCoreReloadKey((k) => k + 1)}
        />
      )}

      {/* Hero Header + Live Dual Price + "Your Position" Pill */}
      <FlatDataCard padding="lg" variant="elevated">
        <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-start">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-mono text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-3xl">
                {displayProfile.symbol}
              </h1>
              <span className="text-lg font-medium text-[var(--text-secondary)]">
                {displayProfile.name}
              </span>
              <AppStatusBadge size="xs" tone="neutral">
                {displayProfile.sector}
              </AppStatusBadge>
              {displayProfile.industry && (
                <AppStatusBadge size="xs" tone="neutral">
                  {displayProfile.industry}
                </AppStatusBadge>
              )}
              {quoteProvenance !== 'live' && (
                <AppStatusBadge
                  size="xs"
                  variant="provenance"
                  value={quoteProvenance}
                />
              )}
            </div>

            <div className="mt-3.5 flex flex-wrap items-center gap-4">
              {isMacroSymbol && macroDef && macroDef.unit !== 'USD' ? (
                <div
                  aria-live="off"
                  className="flex flex-wrap items-baseline gap-3"
                >
                  <span className="tabular-nums font-mono text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-3xl">
                    {effectivePriceUsd > 0
                      ? formatMacroValue(effectivePriceUsd)
                      : 'Unavailable'}
                  </span>
                  {effectiveQuote && effectivePriceUsd > 0 && (
                    <AppStatusBadge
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
                    </AppStatusBadge>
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

              {/* "Your Position" P&L Pill (personal values masked by PrivacyValue; % stays visible) */}
              {ownedPosition && ownedMetrics && (
                <button
                  type="button"
                  data-testid="stock-your-position-pill"
                  onClick={() => navigate(ROUTES.STOCKS)}
                  className={`flex flex-wrap items-center gap-3 ${uxRadius('pill')} border border-[var(--border-outline)] bg-[var(--surface-low)] px-4 py-2 text-left transition-colors hover:border-[var(--accent)]`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--accent)]">
                    <Briefcase className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      Your Position:{' '}
                      <PrivacyValue mask="•••" srLabel="Share count hidden">
                        {ownedPosition.shares} sh
                      </PrivacyValue>
                    </span>
                  </div>
                  <div
                    aria-live="off"
                    className="tabular-nums font-mono text-xs text-[var(--text-primary)]"
                  >
                    <PrivacyValue srLabel="Position market value hidden">
                      {formatCurrency(
                        primaryCurrency === 'CAD'
                          ? ownedMetrics.marketValueCad
                          : ownedMetrics.marketValueUsd,
                        primaryCurrency,
                      )}
                    </PrivacyValue>
                  </div>
                  <AppStatusBadge
                    size="xs"
                    tone={
                      (ownedMetrics.unrealizedGainPct ?? 0) >= 0
                        ? 'gain'
                        : 'loss'
                    }
                  >
                    <PrivacyValue srLabel="Position dollar return hidden">
                      {formatSignedDollar(
                        primaryCurrency === 'CAD'
                          ? ownedMetrics.unrealizedGainCad
                          : ownedMetrics.unrealizedGainUsd,
                        primaryCurrency,
                      )}
                    </PrivacyValue>{' '}
                    ({formatSignedPercent(ownedMetrics.unrealizedGainPct)})
                  </AppStatusBadge>
                </button>
              )}
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-3 text-xs text-[var(--text-muted)]">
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
                <div className="text-xs text-[var(--text-muted)]">
                  Today&apos;s Range
                </div>
                <div className="tabular-nums mt-0.5 whitespace-nowrap font-mono font-medium text-[var(--text-primary)]">
                  {effectiveQuote && effectiveQuote.lowUsd > 0
                    ? `${formatMacroValue(effectiveQuote.lowUsd)} – ${formatMacroValue(effectiveQuote.highUsd)}`
                    : '—'}
                </div>
              </div>

              {effective52High > effective52Low && (
                <div className="col-span-2 pt-1.5">
                  <div className="tabular-nums flex justify-between gap-2 font-mono text-xs text-[var(--text-muted)]">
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
                <div className="text-xs text-[var(--text-muted)]">
                  Today&apos;s Range
                </div>
                <div className="tabular-nums mt-0.5 whitespace-nowrap font-mono font-medium text-[var(--text-primary)]">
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
                <div className="text-xs text-[var(--text-muted)]">
                  Company Size
                </div>
                <div className="tabular-nums mt-0.5 font-mono font-medium text-[var(--text-primary)]">
                  {displayProfile.marketCapBillions !== null &&
                  displayProfile.marketCapBillions > 0
                    ? formatMarketCap(displayProfile.marketCapBillions)
                    : '—'}
                </div>
              </div>
              <div>
                <div className="text-xs text-[var(--text-muted)]">
                  Price / Earnings
                </div>
                <div className="tabular-nums mt-0.5 font-mono font-medium text-[var(--text-primary)]">
                  {displayProfile.peRatio !== null
                    ? displayProfile.peRatio.toFixed(1)
                    : '—'}
                </div>
              </div>
              <div>
                <div className="text-xs text-[var(--text-muted)]">
                  Shares Traded
                </div>
                <div className="tabular-nums mt-0.5 font-mono font-medium text-[var(--text-primary)]">
                  {effectiveQuote?.volume
                    ? formatVolume(effectiveQuote.volume)
                    : '—'}
                </div>
              </div>
              <div>
                <div className="text-xs text-[var(--text-muted)]">
                  Dividend Yield
                </div>
                <div className="tabular-nums mt-0.5 font-mono font-medium text-[var(--text-primary)]">
                  {displayProfile.dividendYield > 0
                    ? `${displayProfile.dividendYield.toFixed(2)}%`
                    : '0.00%'}
                </div>
              </div>
              <div>
                <div className="text-xs text-[var(--text-muted)]">
                  Next Earnings
                </div>
                <div className="mt-0.5 font-mono font-medium text-[var(--text-primary)]">
                  {displayProfile.nextEarningsDate
                    ? formatDateShort(displayProfile.nextEarningsDate)
                    : '—'}
                </div>
              </div>

              {effective52High > effective52Low && (
                <div className="col-span-2 pt-1.5 sm:col-span-3">
                  <div className="tabular-nums flex justify-between gap-2 font-mono text-xs text-[var(--text-muted)]">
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
          <p className="mt-3.5 border-t border-[var(--border-subtle)] pt-3 text-xs leading-relaxed text-[var(--text-secondary)]">
            {displayProfile.description}
          </p>
        )}
      </FlatDataCard>

      {/* Section Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <AppPillTabs<DetailTab>
          ariaLabel="Stock detail sections"
          options={
            isMacroSymbol
              ? [
                  { value: 'overview', label: 'Overview & Chart' },
                  {
                    value: 'news',
                    label: 'Verified Stories',
                    count: verifiedStories.length,
                  },
                ]
              : [
                  { value: 'overview', label: 'Overview & Chart' },
                  {
                    value: 'news',
                    label: 'Verified Stories',
                    count: verifiedStories.length,
                  },
                  {
                    value: 'filings',
                    label: 'Filings (8-K & Form 4)',
                    count: filingsCount,
                  },
                ]
          }
          value={activeTab}
          onChange={setActiveTab}
        />
      </div>

      {/* Selected Catalyst Event Spotlight */}
      {selectedCatalyst && (
        <FlatDataCard
          role="region"
          aria-label="Catalyst event detail"
          padding="sm"
          tone="accent"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <AppStatusBadge
                  size="xs"
                  variant="severity"
                  value={selectedCatalyst.severity}
                />
                <AppStatusBadge size="xs" tone="accent">
                  {selectedCatalyst.kind.replace('_', ' ').toUpperCase()}
                </AppStatusBadge>
                <span className="font-mono text-xs text-[var(--text-secondary)]">
                  {formatDateShort(selectedCatalyst.date)}
                </span>
              </div>
              <h3 className="mt-1.5 text-sm font-semibold text-[var(--text-primary)]">
                {selectedCatalyst.title}
              </h3>
              {selectedCatalyst.summary && (
                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                  {selectedCatalyst.summary}
                </p>
              )}
              {safeExternalHref(selectedCatalyst.url) && (
                <a
                  href={safeExternalHref(selectedCatalyst.url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline"
                >
                  Open official filing / source
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              )}
            </div>
            <AppPillButton
              size="xs"
              shape="circle"
              variant="subtle"
              aria-label="Dismiss catalyst preview"
              onClick={() => setSelectedCatalyst(null)}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </AppPillButton>
          </div>
        </FlatDataCard>
      )}

      {/* TAB 1: Price Chart + Position Calculator + Recent Catalysts */}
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
            <div className={isMacroSymbol ? 'space-y-2.5' : 'space-y-2.5 xl:col-span-2'}>
              {!isMacroSymbol && catalystMarkers.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 px-1">
                  <span className="text-xs text-[var(--text-secondary)]">
                    Key events:
                  </span>
                  {catalystMarkers.slice(0, 4).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setSelectedCatalyst(m)}
                      className="coarse-hit-target rounded-full border border-[var(--border-subtle)] bg-[var(--surface-low)] px-2.5 py-0.5 font-mono text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                    >
                      {m.date.slice(5)} · {m.kind.replace('_', ' ')}
                    </button>
                  ))}
                </div>
              )}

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
            </div>

            {!isMacroSymbol && (
              <div className="space-y-4">
                <PositionCalculator
                  symbol={symbol}
                  priceUsd={effectivePriceUsd}
                  fxRate={effectiveFxRate}
                  primaryCurrency={primaryCurrency}
                />

                {/* Recent Catalyst Events Summary List */}
                <FlatDataCard
                  padding="sm"
                  header={
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[var(--text-primary)]">
                        Recent Catalyst Events ({catalystMarkers.length})
                      </span>
                      <Radar
                        className="h-3.5 w-3.5 text-[var(--accent)]"
                        aria-hidden="true"
                      />
                    </div>
                  }
                >
                  {catalystMarkers.length === 0 ? (
                    <p className="py-3 text-xs text-[var(--text-secondary)]">
                      No SEC 8-K or Form 4 insider buy catalysts recorded in this
                      window.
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
                            <AppStatusBadge
                              size="xs"
                              variant="severity"
                              value={cat.severity}
                            />
                            <span className="font-mono text-xs text-[var(--text-muted)]">
                              {formatDateShort(cat.date)}
                            </span>
                          </div>
                          <div className="mt-1 line-clamp-2 font-medium text-[var(--text-primary)]">
                            {cat.title}
                          </div>
                        </SurfaceTile>
                      ))}
                    </div>
                  )}
                </FlatDataCard>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: Verified Stories (Calm StoryCard + StoryDetailDrawer) */}
      {activeTab === 'news' && (
        <div className="space-y-4" data-testid="stock-verified-stories">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              Verified Stories for {symbol}
            </h2>
            <AppPillButton
              size="xs"
              variant="subtle"
              loading={loadingStories}
              leftIcon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => void fetchVerifiedStories()}
            >
              Refresh
            </AppPillButton>
          </div>

          {storiesError && (
            <InlineError
              message={storiesError}
              onRetry={() => void fetchVerifiedStories()}
            />
          )}

          {loadingStories && verifiedStories.length === 0 ? (
            <div className="space-y-3" role="status">
              <span className="sr-only">Loading verified stories</span>
              <div className={`skeleton-shimmer h-28 ${uxRadius('card')}`} />
              <div className={`skeleton-shimmer h-28 ${uxRadius('card')}`} />
            </div>
          ) : verifiedStories.length === 0 ? (
            <FlatDataCard padding="lg">
              <EmptyState
                title={`No verified stories for ${symbol} yet`}
                description="Verified regulatory filings, issuer releases, and corroborated coverage will appear here as they arrive."
              />
            </FlatDataCard>
          ) : (
            <div className="space-y-3">
              {verifiedStories.map((story) => (
                <StoryCard
                  key={story.clusterId}
                  story={story}
                  onOpenStory={openStory}
                  trackedSymbols={trackedSymbolSet}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Filings (SEC Form 8-K & Form 4 Insiders) */}
      {!isMacroSymbol && activeTab === 'filings' && (
        <div className="space-y-5" data-testid="stock-filings-tab">
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileText
                  className="h-4 w-4 text-[var(--accent)]"
                  aria-hidden="true"
                />
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  SEC Form 8-K Material Events ({sec8kEvents.length})
                </h2>
              </div>
              <AppStatusBadge
                size="xs"
                variant="provenance"
                value={smartMoney?.provenance ?? 'live'}
              />
            </div>

            <Sec8kTable
              events={sec8kEvents}
              onSelectTicker={(sym) => navigate(stockDetailPath(sym))}
              isLoading={loadingSmartMoney}
            />
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <UserCheck
                className="h-4 w-4 text-[var(--accent)]"
                aria-hidden="true"
              />
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                SEC Form 4 Insider Transactions ({insiderTrades.length})
              </h2>
            </div>

            <InsiderTable
              trades={insiderTrades}
              fxRate={effectiveFxRate}
              onSelectTicker={(sym) => navigate(stockDetailPath(sym))}
              isLoading={loadingSmartMoney}
            />
          </div>
        </div>
      )}

      {/* Entity & Executive Watch Card */}
      {!isMacroSymbol && totalEntitiesCount > 0 && (
        <FlatDataCard
          padding="sm"
          data-testid="entity-watch-vessel"
          header={
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Network
                  className="h-4 w-4 text-[var(--accent)]"
                  aria-hidden="true"
                />
                <span className="text-xs font-semibold text-[var(--text-primary)]">
                  Key People, Partners &amp; Products for {symbol}
                </span>
              </div>
              <span className="text-xs text-[var(--text-secondary)]">
                Stories mentioning these leaders, suppliers, or products are
                linked to {symbol}
              </span>
            </div>
          }
        >
          <div className="flex flex-wrap items-center gap-2">
            {entityMatches.executives.map((exec) => (
              <AppStatusBadge
                key={exec.name}
                size="sm"
                variant="entity"
                icon={<UserCheck className="h-3 w-3" aria-hidden="true" />}
                value={`${exec.name} (${exec.role})`}
              />
            ))}
            {entityMatches.supplyChain.map((sc) => (
              <AppStatusBadge
                key={sc.entity}
                size="sm"
                tone="warn"
                icon={<Building2 className="h-3 w-3" aria-hidden="true" />}
              >
                Supplier: {sc.entity} ({sc.category})
              </AppStatusBadge>
            ))}
            {entityMatches.products.map((prod) => (
              <AppStatusBadge
                key={prod.name}
                size="sm"
                tone="gain"
                icon={<Cpu className="h-3 w-3" aria-hidden="true" />}
              >
                Product: {prod.name}
              </AppStatusBadge>
            ))}
            {entityMatches.regulatoryMacro.slice(0, 4).map((reg) => (
              <AppStatusBadge key={reg.phrase} size="xs" tone="neutral">
                Topic: {reg.phrase}
              </AppStatusBadge>
            ))}
          </div>
        </FlatDataCard>
      )}

      <StoryDetailDrawer
        storyId={storyId}
        initialStory={activeDrawerStory}
        onClose={closeStory}
      />
    </div>
  );
};

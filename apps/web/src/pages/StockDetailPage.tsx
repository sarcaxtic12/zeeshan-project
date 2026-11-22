import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  convertUsdToCad,
  getEntitiesForTicker,
  getTickerProfile,
  normalizeTickerSymbol,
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
} from '../components/glass';
import { HistoricalChart } from '../components/charts/HistoricalChart';
import { SentimentPanel } from '../components/charts/SentimentPanel';
import { DualPrice } from '../components/common/DualPrice';
import { PositionCalculator } from '../components/common/PositionCalculator';
import { StockDetailSkeleton } from '../components/layout/Skeletons';
import { NewsFeed } from '../components/news/NewsFeed';
import { InsiderTable } from '../components/smartMoney/InsiderTable';
import { InstitutionalTable } from '../components/smartMoney/InstitutionalTable';
import {
  onRealtimeNews,
  onRealtimeStateSync,
  useQuote,
} from '../hooks/useLiveQuotes';
import { useTheme } from '../hooks/useTheme';
import { useWatchlist } from '../hooks/useWatchlist';
import { apiGet, apiPut } from '../lib/api';
import { useScreenContext } from '../lib/contextBus';
import {
  formatCurrency,
  formatDateShort,
  formatMarketCap,
  formatRelativeSeconds,
  formatSignedDollar,
  formatSignedPercent,
  formatVolume,
} from '../lib/format';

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
  const { setScreenContext, activeCitation, clearActiveCitation } =
    useScreenContext();

  const staticProfile = useMemo(() => getTickerProfile(symbol), [symbol]);
  const entityMatches = useMemo(() => getEntitiesForTicker(symbol), [symbol]);

  const [profile, setProfile] = useState<CompanyProfile | null>(
    staticProfile ?? null,
  );
  const [fetchedQuote, setFetchedQuote] = useState<Quote | null>(null);
  const [ownedPosition, setOwnedPosition] = useState<PortfolioPosition | null>(
    null,
  );
  const [range, setRange] = useState<ChartRange>(defaultChartRange);
  const [chartMode, setChartMode] = useState<'line' | 'candlestick'>('line');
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
  const [loadingHistory, setLoadingHistory] = useState(true);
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
    else if (qTab === 'sec-8k' || qTab === '8k') setActiveTab('sec-8k');
    else if (qTab === 'smart-money') setActiveTab('smart-money');
    else if (qTab === 'overview') setActiveTab('overview');
  }, [searchParams]);

  const [selectedCatalyst, setSelectedCatalyst] =
    useState<ChartCatalystMarker | null>(null);

  const newsSectionRef = useRef<HTMLDivElement>(null);
  const smartMoneySectionRef = useRef<HTMLDivElement>(null);

  // Reset per-symbol state on route change
  useEffect(() => {
    setProfile(getTickerProfile(symbol) ?? null);
    setFetchedQuote(null);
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
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingCore(false);
      });

    // Also check /api/portfolio if position was not embedded on ticker endpoint
    apiGet<PortfolioSummary>('/api/portfolio', { signal: controller.signal })
      .then((res) => {
        if (!active || !res?.positions) return;
        const found = res.positions.find(
          (p) => normalizeTickerSymbol(p.position.symbol) === symbol,
        );
        if (found) setOwnedPosition(found.position);
      })
      .catch(() => {});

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

    return () => {
      active = false;
      controller.abort();
    };
  }, [symbol]);

  // Fetch historical OHLCV bars & catalyst markers
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setLoadingHistory(true);

    apiGet<HistoryResponse>(
      `/api/market/tickers/${encodeURIComponent(symbol)}/history?range=${encodeURIComponent(range)}`,
      { signal: controller.signal },
    )
      .then((res) => {
        if (active) setHistory(res);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingHistory(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [symbol, range]);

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

  // Handle AI citation deep links
  useEffect(() => {
    if (!activeCitation) return;
    if (
      activeCitation.symbol &&
      normalizeTickerSymbol(activeCitation.symbol) !== symbol
    ) {
      return;
    }

    if (activeCitation.kind === 'news' || activeCitation.kind === 'triage') {
      setActiveTab('news');
      setTimeout(() => {
        newsSectionRef.current?.scrollIntoView({ behavior: 'smooth' });
      }, 60);
      clearActiveCitation();
    } else if (activeCitation.kind === 'sec_8k') {
      setActiveTab('sec-8k');
      clearActiveCitation();
    } else if (
      activeCitation.kind === 'filing_13f' ||
      activeCitation.kind === 'form4'
    ) {
      setActiveTab('smart-money');
      setTimeout(() => {
        smartMoneySectionRef.current?.scrollIntoView({ behavior: 'smooth' });
      }, 60);
      clearActiveCitation();
    }
  }, [activeCitation, symbol, clearActiveCitation]);

  const effectiveQuote = liveQuote ?? fetchedQuote;
  const effectiveFxRate = effectiveQuote?.fxRate ?? fx.rate ?? 1.38;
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
              priceCad: convertUsdToCad(effectivePriceUsd, effectiveFxRate),
              changePct: 0,
              provenance: quoteProvenance,
              isStale,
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

  // Sync structured screenContext snapshot for Gemini AI Assistant (zero projections / zero congress!)
  useEffect(() => {
    const visibleNews = newsClusters.slice(0, 12).map((c) => ({
      id: c.representativeArticle.id,
      title: c.representativeArticle.title,
      source: c.representativeArticle.source,
      sentiment: c.sentiment,
      impactTag: c.impactTag,
      publishedAt: c.latestPublishedAt,
    }));

    const filingsCount =
      (smartMoney?.sec8k?.length ?? 0) +
      (smartMoney?.institutional?.length ?? 0) +
      (smartMoney?.insiders?.length ?? 0);

    setScreenContext({
      route: `/stock/${symbol}`,
      activeSymbol: symbol,
      chartRange: range,
      primaryCurrency,
      quote: effectiveQuote
        ? {
            symbol: effectiveQuote.symbol,
            priceUsd: effectiveQuote.priceUsd,
            priceCad: effectiveQuote.priceCad,
            changePct: effectiveQuote.changePct,
            fxRate: effectiveFxRate,
            isStale: effectiveQuote.isStale,
            provenance: quoteProvenance,
          }
        : undefined,
      chartSummary: history?.stats
        ? {
            totalReturnPct: history.stats.totalReturnPct,
            maxDrawdownPct: history.stats.maxDrawdown?.maxDrawdownPct,
            volatilityAnnualizedPct: history.stats.volatilityAnnualizedPct,
            startDate: history.bars?.[0]?.date,
            endDate: history.bars?.[history.bars.length - 1]?.date,
          }
        : undefined,
      portfolioSummary: ownedMetrics
        ? {
            totalMarketValueUsd: ownedMetrics.marketValueUsd ?? 0,
            totalMarketValueCad: ownedMetrics.marketValueCad ?? 0,
            totalUnrealizedGainPct: ownedMetrics.unrealizedGainPct ?? 0,
            totalDayChangePct: ownedMetrics.dayChangePct ?? 0,
            positionsCount: 1,
            activeSymbolShares: ownedPosition?.shares,
            activeSymbolUnrealizedPct: ownedMetrics.unrealizedGainPct,
          }
        : undefined,
      criticalAlertsSummary: triageRecords.slice(0, 5).map((t) => ({
        id: t.id,
        symbol,
        severity: t.severity,
        headline: t.headline,
        catalystType: t.catalystType,
        whyItMatters: t.whyItMatters,
        createdAt: t.createdAt,
      })),
      visibleNews,
      sentimentSummary: sentiment
        ? {
            overallScore: sentiment.overallScore,
            overallLabel: sentiment.overallLabel,
            mentionCount24h: sentiment.mentionCount24h,
          }
        : undefined,
      smartMoneySummary: smartMoney
        ? {
            sec8kCount: smartMoney.sec8k?.length ?? 0,
            institutionalCount: smartMoney.institutional?.length ?? 0,
            insiderCount: smartMoney.insiders?.length ?? 0,
            notableHighlights:
              smartMoney.notableAlerts?.map((a) => a.title) ?? [],
          }
        : undefined,
      visibleFilingsCount: filingsCount,
      contextChipLabel: `Viewing: ${symbol} · ${range} chart · ${newsClusters.length} news items`,
    });
  }, [
    symbol,
    range,
    primaryCurrency,
    effectiveQuote,
    effectiveFxRate,
    quoteProvenance,
    history,
    ownedMetrics,
    ownedPosition,
    triageRecords,
    newsClusters,
    sentiment,
    smartMoney,
    setScreenContext,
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
    if (!watchedItem) {
      toggleWatchlist(symbol);
    }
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

  const displayProfile: CompanyProfile = profile ?? {
    symbol,
    name: symbol,
    sector: symbol.endsWith('.TO') ? 'TSX Listed' : 'Equities',
    industry: symbol.endsWith('.TO') ? 'Canadian Exchange' : 'U.S. Listed',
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
    <div className="space-y-5 animate-enter">
      {/* Top Breadcrumb + Watchlist & Discord Alert Sensitivity Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <GlassButton
          size="sm"
          variant="subtle"
          leftIcon={<ArrowLeft className="h-3.5 w-3.5" />}
          onClick={() => navigate('/')}
        >
          Command Center
        </GlassButton>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-medium text-secondary">
              Discord Sentinel:
            </span>
            <GlassSegmentedPill
              size="sm"
              ariaLabel="Per-stock Discord alert sensitivity"
              options={[
                { value: 'siren', label: 'Siren' },
                { value: 'normal', label: 'Normal' },
                { value: 'silent', label: 'Silent' },
              ]}
              value={currentSensitivity}
              onChange={handleChangeAlertSensitivity}
            />
          </div>

          <GlassButton
            size="sm"
            variant={watched ? 'warn' : 'glass'}
            leftIcon={
              <Star
                className={`h-4 w-4 ${watched ? 'fill-current' : ''}`}
                aria-hidden="true"
              />
            }
            onClick={() => toggleWatchlist(symbol)}
            aria-pressed={watched}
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

      {/* Liquid Glass Hero Header + Live Dual Price + "Your Position" P&L Pill */}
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
              <GlassBadge
                size="xs"
                variant="provenance"
                value={quoteProvenance}
              />
            </div>

            <div className="mt-3.5 flex flex-wrap items-center gap-4">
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

              {/* "Your Position" P&L Glass Pill (shown automatically when owned in portfolio!) */}
              {ownedPosition && ownedMetrics && (
                <button
                  type="button"
                  data-testid="stock-your-position-pill"
                  onClick={() => navigate('/portfolio')}
                  className="lg-surface lg-surface-elevated flex flex-wrap items-center gap-3 rounded-full border border-[var(--accent)]/35 px-4 py-2 text-left transition-transform hover:scale-[1.01]"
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

          {/* Key Fundamentals Calm Reading Well */}
          <div className="lg-reading-well grid grid-cols-2 gap-x-6 gap-y-2.5 p-4 text-xs sm:grid-cols-3 lg:w-[460px]">
            <div className="col-span-2 sm:col-span-1">
              <div className="text-[11px] text-muted">Day Range</div>
              <div className="tabular-nums mt-0.5 whitespace-nowrap font-mono font-medium text-primary">
                {effectiveQuote && effectiveQuote.lowUsd > 0
                  ? `${formatCurrency(
                      primaryCurrency === 'CAD'
                        ? convertUsdToCad(effectiveQuote.lowUsd, effectiveFxRate)
                        : effectiveQuote.lowUsd,
                      primaryCurrency,
                    )} – ${formatCurrency(
                      primaryCurrency === 'CAD'
                        ? convertUsdToCad(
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
              <div className="text-[11px] text-muted">Market Cap</div>
              <div className="tabular-nums mt-0.5 font-mono font-medium text-primary">
                {displayProfile.marketCapBillions > 0
                  ? formatMarketCap(displayProfile.marketCapBillions)
                  : '—'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-muted">P/E Ratio</div>
              <div className="tabular-nums mt-0.5 font-mono font-medium text-primary">
                {displayProfile.peRatio !== null
                  ? displayProfile.peRatio.toFixed(1)
                  : '—'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-muted">Volume</div>
              <div className="tabular-nums mt-0.5 font-mono font-medium text-primary">
                {effectiveQuote?.volume
                  ? formatVolume(effectiveQuote.volume)
                  : '—'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-muted">Div Yield</div>
              <div className="tabular-nums mt-0.5 font-mono font-medium text-primary">
                {displayProfile.dividendYield > 0
                  ? `${displayProfile.dividendYield.toFixed(2)}%`
                  : '0.00%'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-muted">Next Earnings</div>
              <div className="mt-0.5 font-mono font-medium text-primary">
                {displayProfile.nextEarningsDate
                  ? formatDateShort(displayProfile.nextEarningsDate)
                  : '—'}
              </div>
            </div>

            {effective52High > effective52Low && (
              <div className="col-span-2 pt-1.5 sm:col-span-3">
                <div className="tabular-nums flex justify-between gap-2 font-mono text-[10px] text-muted">
                  <span>
                    52W Low{' '}
                    {formatCurrency(
                      primaryCurrency === 'CAD'
                        ? convertUsdToCad(effective52Low, effectiveFxRate)
                        : effective52Low,
                      primaryCurrency,
                    )}
                  </span>
                  <span>
                    52W High{' '}
                    {formatCurrency(
                      primaryCurrency === 'CAD'
                        ? convertUsdToCad(effective52High, effectiveFxRate)
                        : effective52High,
                      primaryCurrency,
                    )}
                  </span>
                </div>
                <div className="relative mt-1 h-2 overflow-hidden rounded-full bg-[var(--border-subtle)]">
                  <div
                    className="h-full rounded-full bg-accent transition-all"
                    style={{ width: `${w52Pct}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {displayProfile.description && (
          <p className="mt-3.5 border-t border-[var(--border-subtle)] pt-3 text-xs leading-relaxed text-secondary">
            {displayProfile.description}
          </p>
        )}
      </GlassVessel>

      {/* Entity & Executive Knowledge Graph Watch Vessel */}
      {totalEntitiesCount > 0 && (
        <GlassVessel
          padding="sm"
          data-testid="entity-watch-vessel"
          header={
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Network className="h-4 w-4 text-accent" aria-hidden="true" />
                <span className="text-xs font-semibold text-primary">
                  Entity &amp; Executive Sentinel Graph for {symbol}
                </span>
              </div>
              <span className="text-[11px] text-secondary">
                Breaking news mentioning these executives, suppliers, or
                products routes directly to {symbol}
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
                Macro/Reg: {reg.phrase}
              </GlassBadge>
            ))}
          </div>
        </GlassVessel>
      )}

      {/* Section Navigation Segmented Pill (Zero Projections, Zero Fake Analysts, Zero Congress!) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <GlassSegmentedPill
          ariaLabel="Stock intelligence tabs"
          options={[
            { value: 'overview', label: 'Catalyst Chart & Sentiment' },
            {
              value: 'news',
              label: 'AI Triage & Verified News',
              count: triageRecords.length + newsClusters.length,
            },
            {
              value: 'sec-8k',
              label: 'SEC 8-K Material Filings',
              count: sec8kEvents.length,
            },
            {
              value: 'smart-money',
              label: 'Form 4 Insiders & 13F Funds',
              count: smartMoneyTotal,
            },
          ]}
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
              {selectedCatalyst.url && (
                <a
                  href={selectedCatalyst.url}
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

      {/* TAB 1: Catalyst-Annotated HistoricalChart + PositionCalculator + Verified Sentiment */}
      {activeTab === 'overview' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
            <div className="xl:col-span-2">
              <GlassVessel
                readingWell
                padding="sm"
                header={
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-primary">
                        Real 5-Year Yahoo Finance v8 Price &amp; Catalyst
                        Timeline
                      </span>
                      <GlassBadge
                        size="xs"
                        variant="provenance"
                        value={history?.provenance ?? quoteProvenance}
                      />
                    </div>
                    {catalystMarkers.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-secondary">
                          Catalysts on timeline:
                        </span>
                        {catalystMarkers.slice(0, 4).map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => setSelectedCatalyst(m)}
                            className="rounded-full border border-[var(--glass-border-outer)] bg-[var(--glass-fill-elevated)] px-2 py-0.5 font-mono text-[10px] font-medium text-primary hover:border-accent"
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
                  catalysts={catalystMarkers}
                  onSelectCatalyst={setSelectedCatalyst}
                  compareData={compareData}
                  compareSymbols={compareSymbols}
                  onToggleCompareSymbol={handleToggleCompare}
                  isLoading={loadingHistory}
                />
              </GlassVessel>
            </div>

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
                readingWell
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
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setSelectedCatalyst(cat)}
                        className="lg-surface lg-surface-subtle block w-full rounded-[16px] p-2.5 text-left text-xs transition-colors hover:border-accent"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <GlassBadge
                            size="xs"
                            variant="severity"
                            value={cat.severity}
                          />
                          <span className="font-mono text-[10px] text-muted">
                            {formatDateShort(cat.date)}
                          </span>
                        </div>
                        <div className="mt-1 line-clamp-2 font-medium text-primary">
                          {cat.title}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </GlassVessel>
            </div>
          </div>

          <SentimentPanel
            symbol={symbol}
            sentiment={sentiment}
            primaryCurrency={primaryCurrency}
            fxRate={effectiveFxRate}
            isLoading={loadingSentiment}
          />
        </div>
      )}

      {/* TAB 2: Live AI Triage & Verified News */}
      {activeTab === 'news' && (
        <div ref={newsSectionRef} className="space-y-5">
          {triageRecords.length > 0 && (
            <GlassVessel
              readingWell
              header={
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Radar className="h-4 w-4 text-accent" />
                    <h2 className="text-sm font-semibold text-primary">
                      Gemini Critical Intelligence Triage for {symbol}
                    </h2>
                  </div>
                  <GlassBadge size="xs" tone="accent">
                    {triageRecords.length} scored
                  </GlassBadge>
                </div>
              }
            >
              <div className="space-y-3">
                {triageRecords.map((item) => (
                  <div
                    key={item.id}
                    className="lg-surface lg-surface-subtle rounded-[20px] p-3.5"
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
                      href={item.url}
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
                  </div>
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
      {activeTab === 'sec-8k' && (
        <GlassVessel
          readingWell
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
                  <div className="mt-2">
                    <a
                      href={ev.edgarUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                    >
                      View official SEC EDGAR Form 8-K ({ev.id})
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>
              ))}
            </div>
          )}
        </GlassVessel>
      )}

      {/* TAB 4: Real SEC Form 4 Insiders & On-Demand 13F Institutional Holdings */}
      {activeTab === 'smart-money' && (
        <div ref={smartMoneySectionRef} className="space-y-5">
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
    </div>
  );
};

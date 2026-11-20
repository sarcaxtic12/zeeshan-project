import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  BellPlus,
  ExternalLink,
  Star,
  X,
} from 'lucide-react';
import {
  convertUsdToCad,
  getTickerProfile,
  type CatalystMarker,
  type ChartRange,
  type CompanyProfile,
  type CompareResponse,
  type HistoryResponse,
  type ImpactTag,
  type NewsCluster,
  type ProjectionsResponse,
  type Quote,
  type SentimentLabel,
  type SentimentResponse,
  type SmartMoneyTickerResponse,
} from '@meridian/shared';
import { HistoricalChart } from '../components/charts/HistoricalChart';
import { LongTermProjectionChart } from '../components/charts/LongTermProjectionChart';
import { SentimentPanel } from '../components/charts/SentimentPanel';
import { ShortTermTrajectoryChart } from '../components/charts/ShortTermTrajectoryChart';
import { DualPrice } from '../components/common/DualPrice';
import { PositionCalculator } from '../components/common/PositionCalculator';
import { NewsFeed } from '../components/news/NewsFeed';
import { CongressTable } from '../components/smartMoney/CongressTable';
import { InsiderTable } from '../components/smartMoney/InsiderTable';
import { InstitutionalTable } from '../components/smartMoney/InstitutionalTable';
import { StockDetailSkeleton } from '../components/layout/Skeletons';
import { onRealtimeNews, useQuote } from '../hooks/useLiveQuotes';
import { useTheme } from '../hooks/useTheme';
import { useWatchlist } from '../hooks/useWatchlist';
import { apiGet } from '../lib/api';
import { useScreenContext } from '../lib/contextBus';
import {
  formatCurrency,
  formatDateShort,
  formatMarketCap,
  formatRelativeSeconds,
  formatVolume,
} from '../lib/format';

type DetailTab = 'overview' | 'news' | 'smart-money';

export const StockDetailPage: React.FC = () => {
  const { symbol: rawSymbol = 'NVDA' } = useParams();
  const [searchParams] = useSearchParams();
  const symbol = decodeURIComponent(rawSymbol).toUpperCase();
  const navigate = useNavigate();
  const {
    primaryCurrency,
    defaultChartRange,
    showMovingAverages,
    showDrawdowns,
  } = useTheme();
  const { quote: liveQuote, fx, flashDirection, secondsSinceUpdate, isStale } =
    useQuote(symbol);
  const { isWatched, toggleWatchlist } = useWatchlist();
  const { setScreenContext, activeCitation, clearActiveCitation } =
    useScreenContext();

  const staticProfile = useMemo(() => getTickerProfile(symbol), [symbol]);

  const [profile, setProfile] = useState<CompanyProfile | null>(
    staticProfile ?? null,
  );
  const [fetchedQuote, setFetchedQuote] = useState<Quote | null>(null);
  const [range, setRange] = useState<ChartRange>(defaultChartRange);
  const [chartMode, setChartMode] = useState<'line' | 'candlestick'>('line');
  const [compareSymbols, setCompareSymbols] = useState<string[]>([]);
  const [compareData, setCompareData] = useState<CompareResponse | null>(null);

  const [history, setHistory] = useState<HistoryResponse | null>(null);
  const [projections, setProjections] = useState<ProjectionsResponse | null>(
    null,
  );
  const [sentiment, setSentiment] = useState<SentimentResponse | null>(null);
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
  const [loadingProjections, setLoadingProjections] = useState(true);
  const [loadingSentiment, setLoadingSentiment] = useState(true);
  const [loadingNews, setLoadingNews] = useState(true);
  const [loadingSmartMoney, setLoadingSmartMoney] = useState(true);

  const [activeTab, setActiveTab] = useState<DetailTab>(() => {
    const qTab = searchParams.get('tab')?.toLowerCase();
    if (qTab === 'news') return 'news';
    if (qTab === 'smart-money') return 'smart-money';
    return 'overview';
  });

  useEffect(() => {
    const qTab = searchParams.get('tab')?.toLowerCase();
    if (qTab === 'news' || qTab === 'smart-money' || qTab === 'overview') {
      setActiveTab(qTab);
    }
  }, [searchParams]);
  const [selectedCatalyst, setSelectedCatalyst] =
    useState<CatalystMarker | null>(null);

  const newsSectionRef = useRef<HTMLDivElement>(null);
  const smartMoneySectionRef = useRef<HTMLDivElement>(null);

  // Reset per-symbol state when navigating between tickers
  useEffect(() => {
    setProfile(getTickerProfile(symbol) ?? null);
    setFetchedQuote(null);
    setHistory(null);
    setProjections(null);
    setSentiment(null);
    setNewsClusters([]);
    setPendingNewNewsCount(0);
    setSmartMoney(null);
    setCompareData(null);
    setSelectedCatalyst(null);
  }, [symbol]);

  // Fetch core ticker detail, projections, sentiment, smart money
  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    setLoadingCore(true);
    setLoadingProjections(true);
    setLoadingSentiment(true);
    setLoadingSmartMoney(true);

    apiGet<{ profile: CompanyProfile; quote: Quote }>(
      `/api/market/tickers/${encodeURIComponent(symbol)}`,
      { signal: controller.signal },
    )
      .then((res) => {
        if (!active) return;
        if (res.profile) setProfile(res.profile);
        if (res.quote) setFetchedQuote(res.quote);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingCore(false);
      });

    apiGet<ProjectionsResponse>(
      `/api/projections/${encodeURIComponent(symbol)}`,
      { signal: controller.signal },
    )
      .then((res) => {
        if (active && res && res.shortTerm && res.analystConsensus) {
          setProjections(res);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingProjections(false);
      });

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
        if (active && res && Array.isArray(res.institutional)) {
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

  // Fetch historical OHLCV when symbol or range changes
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

  // Fetch compare overlay data when compareSymbols active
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

  // Listen for live new news affecting this symbol
  useEffect(() => {
    return onRealtimeNews((payload) => {
      if (payload.tickers.some((t) => t.toUpperCase() === symbol)) {
        setPendingNewNewsCount((prev) => prev + payload.count);
      }
    });
  }, [symbol]);

  // Handle AI citation deep links
  useEffect(() => {
    if (!activeCitation) return;
    if (activeCitation.symbol && activeCitation.symbol.toUpperCase() !== symbol) {
      return;
    }

    if (activeCitation.kind === 'news') {
      setActiveTab('news');
      setTimeout(() => {
        newsSectionRef.current?.scrollIntoView({ behavior: 'smooth' });
      }, 60);
      const matchedCluster = newsClusters.find(
        (c) =>
          c.representativeArticle.id === activeCitation.targetId ||
          c.articles.some((a) => a.id === activeCitation.targetId),
      );
      if (matchedCluster) {
        setSelectedCatalyst({
          id: matchedCluster.clusterId,
          date: matchedCluster.latestPublishedAt,
          label: matchedCluster.representativeArticle.title,
          impactTag: matchedCluster.impactTag,
          sentiment: matchedCluster.sentiment,
          sentimentScore: matchedCluster.sentimentScore,
          articleId: matchedCluster.representativeArticle.id,
          articleTitle: matchedCluster.representativeArticle.title,
          articleUrl: matchedCluster.representativeArticle.url,
        });
      }
      clearActiveCitation();
    } else if (
      activeCitation.kind === 'filing_13f' ||
      activeCitation.kind === 'form4' ||
      activeCitation.kind === 'congress'
    ) {
      setActiveTab('smart-money');
      setTimeout(() => {
        smartMoneySectionRef.current?.scrollIntoView({ behavior: 'smooth' });
      }, 60);
      clearActiveCitation();
    }
  }, [activeCitation, symbol, newsClusters, clearActiveCitation]);

  const effectiveQuote = liveQuote ?? fetchedQuote;
  const effectiveFxRate = effectiveQuote?.fxRate ?? fx.rate;
  const effectivePriceUsd =
    effectiveQuote?.priceUsd ?? profile?.baselinePrice ?? 0;

  // Sync structured screenContext snapshot for Gemini AI Assistant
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
      (smartMoney?.institutional?.length ?? 0) +
      (smartMoney?.insiders?.length ?? 0) +
      (smartMoney?.congress?.length ?? 0);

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
      visibleNews,
      sentimentSummary: sentiment
        ? {
            overallScore: sentiment.overallScore,
            overallLabel: sentiment.overallLabel,
            mentionCount24h: sentiment.mentionCount24h,
          }
        : undefined,
      projectionsSummary: projections
        ? {
            shortTermDirection: projections.shortTerm?.direction,
            analystTargetMeanUsd: projections.analystConsensus?.targetMeanUsd,
            consensusLabel: projections.analystConsensus?.consensusLabel,
          }
        : undefined,
      smartMoneySummary: smartMoney
        ? {
            institutionalCount: smartMoney.institutional?.length ?? 0,
            insiderCount: smartMoney.insiders?.length ?? 0,
            congressCount: smartMoney.congress?.length ?? 0,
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
    history,
    newsClusters,
    sentiment,
    projections,
    smartMoney,
    setScreenContext,
  ]);

  const handleToggleCompare = (targetSym: string) => {
    const upper = targetSym.toUpperCase();
    setCompareSymbols((prev) =>
      prev.includes(upper)
        ? prev.filter((s) => s !== upper)
        : prev.length >= 3
          ? [...prev.slice(1), upper]
          : [...prev, upper],
    );
  };

  const handleSelectCatalyst = (catalyst: CatalystMarker) => {
    setSelectedCatalyst(catalyst);
  };

  if (loadingCore && !profile && !effectiveQuote) {
    return <StockDetailSkeleton />;
  }

  const displayProfile = profile ?? {
    symbol,
    name: symbol,
    sector: 'Equities',
    industry: 'U.S. Listed',
    cik: '',
    description: '',
    aliases: [],
    baselinePrice: effectivePriceUsd,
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

  const smartMoneyTotal =
    (smartMoney?.institutional?.length ?? 0) +
    (smartMoney?.insiders?.length ?? 0) +
    (smartMoney?.congress?.length ?? 0);

  return (
    <div className="space-y-5 animate-enter">
      {/* Breadcrumb + Action Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => navigate('/')}
          className="inline-flex min-h-[48px] items-center gap-1.5 rounded-md border border-subtle bg-surface px-3 text-xs font-medium text-secondary hover:border-strong hover:text-primary lg:min-h-[40px]"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Markets
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => toggleWatchlist(symbol)}
            aria-pressed={watched}
            className={`inline-flex min-h-[48px] items-center gap-1.5 rounded-md border px-3 text-xs font-semibold transition-colors lg:min-h-[44px] ${
              watched
                ? 'border-warn/50 bg-warn-soft text-warn-text'
                : 'border-subtle bg-surface text-secondary hover:border-strong hover:text-primary'
            }`}
          >
            <Star
              className={`h-4 w-4 ${watched ? 'fill-warn text-warn' : ''}`}
              aria-hidden="true"
            />
            {watched ? 'Watching' : 'Watch'}
          </button>

          <button
            type="button"
            onClick={() =>
              navigate(`/watchlist?symbol=${encodeURIComponent(symbol)}`)
            }
            className="inline-flex min-h-[48px] items-center gap-1.5 rounded-md border border-subtle bg-surface px-3 text-xs font-semibold text-secondary hover:border-strong hover:text-primary lg:min-h-[44px]"
          >
            <BellPlus className="h-4 w-4" aria-hidden="true" />
            Set Alert
          </button>
        </div>
      </div>

      {/* Company Header + Live Dual Price */}
      <section className="theme-surface p-4 sm:p-5">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-mono text-2xl font-bold tracking-tight text-primary">
                {displayProfile.symbol}
              </h1>
              <span className="text-lg font-medium text-secondary">
                {displayProfile.name}
              </span>
              <span className="rounded border border-subtle bg-elevated px-2 py-0.5 text-[11px] font-medium text-secondary">
                {displayProfile.sector}
              </span>
              {displayProfile.industry && (
                <span className="rounded border border-subtle bg-elevated px-2 py-0.5 text-[11px] text-muted">
                  {displayProfile.industry}
                </span>
              )}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-4">
              <DualPrice
                priceUsd={effectivePriceUsd}
                fxRate={effectiveFxRate}
                primaryCurrency={primaryCurrency}
                changePct={effectiveQuote?.changePct}
                changeUsd={effectiveQuote?.changeUsd}
                size="xl"
                flashDirection={flashDirection}
                isStale={isStale || Boolean(effectiveQuote?.isStale)}
              />
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-muted">
              <span className="font-mono tabular-nums">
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
                <span className="font-mono">· CIK {displayProfile.cik}</span>
              )}
            </div>
          </div>

          {/* Key Fundamentals Strip */}
          <div className="grid grid-cols-2 gap-x-6 gap-y-2.5 rounded border border-subtle bg-elevated p-3.5 text-xs sm:grid-cols-3 lg:w-[440px]">
            <div>
              <div className="text-[11px] text-muted">Day Range</div>
              <div className="mt-0.5 font-mono font-medium tabular-nums text-primary">
                {effectiveQuote
                  ? `${formatCurrency(
                      primaryCurrency === 'CAD'
                        ? convertUsdToCad(effectiveQuote.lowUsd, effectiveFxRate)
                        : effectiveQuote.lowUsd,
                      primaryCurrency,
                    )} – ${formatCurrency(
                      primaryCurrency === 'CAD'
                        ? convertUsdToCad(effectiveQuote.highUsd, effectiveFxRate)
                        : effectiveQuote.highUsd,
                      primaryCurrency,
                    )}`
                  : '—'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-muted">Market Cap</div>
              <div className="mt-0.5 font-mono font-medium tabular-nums text-primary">
                {displayProfile.marketCapBillions > 0
                  ? formatMarketCap(displayProfile.marketCapBillions)
                  : '—'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-muted">P/E Ratio</div>
              <div className="mt-0.5 font-mono font-medium tabular-nums text-primary">
                {displayProfile.peRatio !== null
                  ? displayProfile.peRatio.toFixed(1)
                  : '—'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-muted">Volume</div>
              <div className="mt-0.5 font-mono font-medium tabular-nums text-primary">
                {effectiveQuote?.volume
                  ? formatVolume(effectiveQuote.volume)
                  : '—'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-muted">Div Yield</div>
              <div className="mt-0.5 font-mono font-medium tabular-nums text-primary">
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
              <div className="col-span-2 pt-1 sm:col-span-3">
                <div className="flex justify-between text-[10px] font-mono tabular-nums text-muted">
                  <span>52W Low {formatCurrency(effective52Low, 'USD')}</span>
                  <span>52W High {formatCurrency(effective52High, 'USD')}</span>
                </div>
                <div className="relative mt-1 h-1.5 rounded-sm bg-subtle">
                  <div
                    className="h-full rounded-sm bg-accent"
                    style={{ width: `${w52Pct}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {displayProfile.description && (
          <p className="mt-3 border-t border-subtle pt-3 text-xs leading-relaxed text-secondary">
            {displayProfile.description}
          </p>
        )}
      </section>

      {/* Section Navigation Tabs */}
      <div
        className="flex flex-wrap items-center gap-2 border-b border-subtle pb-2"
        role="tablist"
        aria-label="Stock analysis sections"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'overview'}
          onClick={() => setActiveTab('overview')}
          className={`min-h-[44px] rounded px-3.5 text-xs font-semibold transition-colors lg:min-h-[40px] ${
            activeTab === 'overview'
              ? 'bg-accent text-accent-fg'
              : 'border border-subtle bg-surface text-secondary hover:bg-hover hover:text-primary'
          }`}
        >
          Charts, Projections &amp; Sentiment
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'news'}
          onClick={() => setActiveTab('news')}
          className={`min-h-[44px] rounded px-3.5 text-xs font-semibold transition-colors lg:min-h-[40px] ${
            activeTab === 'news'
              ? 'bg-accent text-accent-fg'
              : 'border border-subtle bg-surface text-secondary hover:bg-hover hover:text-primary'
          }`}
        >
          News &amp; Catalysts ({newsClusters.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'smart-money'}
          onClick={() => setActiveTab('smart-money')}
          className={`min-h-[44px] rounded px-3.5 text-xs font-semibold transition-colors lg:min-h-[40px] ${
            activeTab === 'smart-money'
              ? 'bg-accent text-accent-fg'
              : 'border border-subtle bg-surface text-secondary hover:bg-hover hover:text-primary'
          }`}
        >
          Smart Money ({smartMoneyTotal})
        </button>
      </div>

      {/* Selected Catalyst Article Spotlight Drawer/Banner */}
      {selectedCatalyst && (
        <div
          role="dialog"
          aria-label="Catalyst article detail"
          className="theme-surface border-accent/40 p-4"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-accent-soft px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-accent">
                  {selectedCatalyst.impactTag} Catalyst
                </span>
                <span className="font-mono text-xs text-muted">
                  {formatDateShort(selectedCatalyst.date)}
                </span>
              </div>
              <h3 className="mt-1.5 text-sm font-semibold text-primary">
                {selectedCatalyst.articleTitle ?? selectedCatalyst.label}
              </h3>
              {selectedCatalyst.articleUrl && (
                <a
                  href={selectedCatalyst.articleUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                >
                  Open original source
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              )}
            </div>
            <button
              type="button"
              onClick={() => setSelectedCatalyst(null)}
              aria-label="Dismiss catalyst preview"
              className="rounded-md p-1.5 text-muted hover:bg-hover hover:text-primary"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {activeTab === 'overview' && (
        <div className="space-y-5">
          {/* Historical Chart + Position Calculator */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            <div className="xl:col-span-2">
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
                compareData={compareData}
                compareSymbols={compareSymbols}
                onToggleCompareSymbol={handleToggleCompare}
                isLoading={loadingHistory}
              />
            </div>

            <div className="space-y-4">
              <PositionCalculator
                symbol={symbol}
                priceUsd={effectivePriceUsd}
                fxRate={effectiveFxRate}
                primaryCurrency={primaryCurrency}
              />

              {/* Compact Quick News Snapshot */}
              <div className="theme-surface p-4">
                <div className="mb-2.5 flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-secondary">
                    Latest {symbol} Headlines
                  </h3>
                  <button
                    type="button"
                    onClick={() => setActiveTab('news')}
                    className="text-xs font-medium text-accent hover:underline"
                  >
                    View all
                  </button>
                </div>
                <div className="space-y-2.5">
                  {newsClusters.slice(0, 4).map((cluster) => (
                    <a
                      key={cluster.clusterId}
                      href={cluster.representativeArticle.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block rounded border border-subtle bg-elevated p-2.5 transition-colors hover:border-strong"
                    >
                      <div className="flex items-center justify-between gap-2 text-[10px] text-muted">
                        <span className="font-medium text-secondary">
                          {cluster.representativeArticle.source}
                          {cluster.sourcesCount > 1
                            ? ` + ${cluster.sourcesCount - 1}`
                            : ''}
                        </span>
                        <span>
                          {formatRelativeSeconds(cluster.latestPublishedAt)}
                        </span>
                      </div>
                      <div className="mt-1 line-clamp-2 text-xs font-medium text-primary">
                        {cluster.representativeArticle.title}
                      </div>
                    </a>
                  ))}
                  {newsClusters.length === 0 && !loadingNews && (
                    <p className="text-xs text-muted">
                      No recent ticker headlines cached yet.
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Visually Separate Forward Projections & Sentiment Section */}
          <div className="rounded border border-strong bg-surface p-4 sm:p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-subtle pb-3">
              <div>
                <h2 className="text-sm font-semibold uppercase tracking-wider text-primary">
                  Forward Trajectory, Projections &amp; Public Sentiment
                </h2>
                <p className="text-xs text-secondary">
                  Separated from historical OHLCV price action · Model-derived
                  estimates and Wall Street analyst consensus
                </p>
              </div>
              <span className="rounded border border-warn/40 bg-warn-soft px-2 py-0.5 text-[11px] font-medium text-warn-text">
                Forward Estimates
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              <ShortTermTrajectoryChart
                symbol={symbol}
                trajectory={projections?.shortTerm}
                primaryCurrency={primaryCurrency}
                fxRate={effectiveFxRate}
                disclaimer={
                  projections?.disclaimer ??
                  'Projections are estimates, not financial advice.'
                }
                onSelectCatalyst={handleSelectCatalyst}
                isLoading={loadingProjections}
              />

              <LongTermProjectionChart
                symbol={symbol}
                currentPriceUsd={effectivePriceUsd}
                bands={projections?.longTermBands ?? []}
                analystConsensus={projections?.analystConsensus}
                primaryCurrency={primaryCurrency}
                fxRate={effectiveFxRate}
                disclaimer={
                  projections?.disclaimer ??
                  'Projections are estimates, not financial advice.'
                }
                isLoading={loadingProjections}
              />
            </div>

            <div className="mt-4">
              <SentimentPanel
                symbol={symbol}
                sentiment={sentiment}
                primaryCurrency={primaryCurrency}
                fxRate={effectiveFxRate}
                isLoading={loadingSentiment}
              />
            </div>
          </div>
        </div>
      )}

      {activeTab === 'news' && (
        <div ref={newsSectionRef}>
          <NewsFeed
            clusters={newsClusters}
            activeSymbol={symbol}
            pendingNewCount={pendingNewNewsCount}
            onLoadPendingNew={fetchTickerNews}
            selectedSource={newsFilters.source}
            selectedSentiment={newsFilters.sentiment ?? 'all'}
            selectedImpactTag={newsFilters.impactTag ?? 'all'}
            onFilterChange={(next) =>
              setNewsFilters((prev) => ({ ...prev, ...next }))
            }
            onSelectTicker={(sym) =>
              navigate(`/stock/${encodeURIComponent(sym)}`)
            }
            isLoading={loadingNews}
          />
        </div>
      )}

      {activeTab === 'smart-money' && (
        <div ref={smartMoneySectionRef} className="space-y-5">
          {smartMoney?.notableAlerts &&
            smartMoney.notableAlerts.length > 0 && (
              <div className="theme-surface p-4">
                <h2 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-secondary">
                  Notable Smart Money Signals
                </h2>
                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                  {smartMoney.notableAlerts.map((alert) => (
                    <div
                      key={alert.id}
                      className="rounded border border-accent/30 bg-accent-soft p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-primary">
                          {alert.title}
                        </span>
                        <span className="font-mono text-[11px] text-muted">
                          {formatDateShort(alert.date)}
                        </span>
                      </div>
                      <p className="mt-1 text-secondary">{alert.description}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

          <InstitutionalTable
            holdings={smartMoney?.institutional ?? []}
            lagNotice={
              smartMoney?.lagNotice ??
              'SEC Form 13F filings are delayed up to 45 days after quarter-end.'
            }
            onSelectFund={(fundId) =>
              navigate(`/smart-money/funds/${encodeURIComponent(fundId)}`)
            }
            onSelectTicker={(sym) =>
              navigate(`/stock/${encodeURIComponent(sym)}`)
            }
            isLoading={loadingSmartMoney}
          />

          <InsiderTable
            trades={smartMoney?.insiders ?? []}
            onSelectTicker={(sym) =>
              navigate(`/stock/${encodeURIComponent(sym)}`)
            }
            isLoading={loadingSmartMoney}
          />

          <CongressTable
            trades={smartMoney?.congress ?? []}
            onSelectTicker={(sym) =>
              navigate(`/stock/${encodeURIComponent(sym)}`)
            }
            onSelectPolitician={(politician) =>
              navigate(
                `/smart-money?tab=congress&politician=${encodeURIComponent(politician)}`,
              )
            }
            isLoading={loadingSmartMoney}
          />
        </div>
      )}
    </div>
  );
};

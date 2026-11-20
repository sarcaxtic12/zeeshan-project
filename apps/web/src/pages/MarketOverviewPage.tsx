import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowUpDown,
  Calendar,
  Flame,
  Search,
  Star,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  BENCHMARK_TICKER,
  TICKERS,
  convertUsdToCad,
  type EarningsCalendarItem,
  type HeatmapSector,
  type MarketOverview,
  type Quote,
} from '@meridian/shared';
import { SectorHeatmap } from '../components/charts/SectorHeatmap';
import { DualPrice } from '../components/common/DualPrice';
import { Sparkline } from '../components/common/Sparkline';
import { MarketOverviewSkeleton } from '../components/layout/Skeletons';
import { useLiveQuotes } from '../hooks/useLiveQuotes';
import { useTheme } from '../hooks/useTheme';
import { useWatchlist } from '../hooks/useWatchlist';
import { apiGet } from '../lib/api';
import { useScreenContext } from '../lib/contextBus';
import {
  formatCurrency,
  formatDateShort,
  formatMarketCap,
  formatRelativeSeconds,
  formatSignedPercent,
  formatVolume,
} from '../lib/format';

type OverviewTab = 'equities' | 'earnings';
type SortField = 'marketCap' | 'symbol' | 'price' | 'changePct' | 'volume';

export const MarketOverviewPage: React.FC = () => {
  const navigate = useNavigate();
  const { primaryCurrency } = useTheme();
  const {
    quotesBySymbol,
    fx,
    flashBySymbol,
    secondsSinceUpdate,
    isStale,
  } = useLiveQuotes();
  const { isWatched, toggleWatchlist } = useWatchlist();
  const { setScreenContext } = useScreenContext();

  const [overview, setOverview] = useState<MarketOverview | null>(null);
  const [earnings, setEarnings] = useState<EarningsCalendarItem[]>([]);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [activeTab, setActiveTab] = useState<OverviewTab>('equities');
  const [tableQuery, setTableQuery] = useState('');
  const [sectorFilter, setSectorFilter] = useState<string>('ALL');
  const [sortField, setSortField] = useState<SortField>('marketCap');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const scrollContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function load() {
      setLoadingOverview(true);
      const [overviewRes, earningsRes] = await Promise.allSettled([
        apiGet<MarketOverview>('/api/market/overview', {
          signal: controller.signal,
        }),
        apiGet<EarningsCalendarItem[] | { items: EarningsCalendarItem[] }>(
          '/api/market/earnings',
          { signal: controller.signal },
        ),
      ]);

      if (!active) return;

      if (overviewRes.status === 'fulfilled' && overviewRes.value) {
        setOverview(overviewRes.value);
      }
      if (earningsRes.status === 'fulfilled' && earningsRes.value) {
        const list = Array.isArray(earningsRes.value)
          ? earningsRes.value
          : earningsRes.value.items ?? [];
        setEarnings(list);
      }
      setLoadingOverview(false);
    }

    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  const effectiveFxRate = overview?.fx?.rate ?? fx.rate;

  // Merge live WS quotes + overview quotes + static Top 100 baseline fallback
  const mergedRows = useMemo(() => {
    return TICKERS.map((profile) => {
      const live = quotesBySymbol[profile.symbol.toUpperCase()];
      const priceUsd = live?.priceUsd ?? profile.baselinePrice;
      const priceCad =
        live?.priceCad ?? convertUsdToCad(priceUsd, effectiveFxRate);
      const changePct = live?.changePct ?? 0;
      const changeUsd = live?.changeUsd ?? 0;
      const volume = live?.volume ?? 0;
      return {
        profile,
        quote: live,
        symbol: profile.symbol,
        name: profile.name,
        sector: profile.sector,
        priceUsd,
        priceCad,
        changePct,
        changeUsd,
        volume,
        marketCapBillions:
          live?.marketCapBillions ?? profile.marketCapBillions,
        sparkline: live?.sparkline ?? [],
        isStale: live?.isStale ?? isStale,
      };
    });
  }, [quotesBySymbol, effectiveFxRate, isStale]);

  const sectorsList = useMemo(() => {
    return Array.from(new Set(TICKERS.map((t) => t.sector))).sort();
  }, []);

  // Build heatmap sectors from backend overview or fallback cleanly from mergedRows
  const heatmapSectors = useMemo<HeatmapSector[]>(() => {
    if (overview?.sectors && overview.sectors.length > 0) {
      return overview.sectors.map((sec) => ({
        ...sec,
        stocks: sec.stocks.map((st) => {
          const live = quotesBySymbol[st.symbol.toUpperCase()];
          if (!live) return st;
          return {
            ...st,
            priceUsd: live.priceUsd,
            priceCad: live.priceCad,
            changePct: live.changePct,
          };
        }),
      }));
    }

    const bySector = new Map<string, typeof mergedRows>();
    for (const row of mergedRows) {
      const bucket = bySector.get(row.sector) ?? [];
      bucket.push(row);
      bySector.set(row.sector, bucket);
    }

    return Array.from(bySector.entries())
      .map(([sector, rows]) => {
        const totalCap = rows.reduce((s, r) => s + r.marketCapBillions, 0);
        const weightedPct =
          totalCap > 0
            ? rows.reduce(
                (s, r) => s + r.changePct * r.marketCapBillions,
                0,
              ) / totalCap
            : 0;
        return {
          sector,
          totalMarketCapBillions: totalCap,
          avgChangePct: weightedPct,
          stocks: rows.map((r) => ({
            symbol: r.symbol,
            name: r.name,
            sector: r.sector,
            priceUsd: r.priceUsd,
            priceCad: r.priceCad,
            changePct: r.changePct,
            marketCapBillions: r.marketCapBillions,
          })),
        };
      })
      .sort((a, b) => b.totalMarketCapBillions - a.totalMarketCapBillions);
  }, [overview, mergedRows, quotesBySymbol]);

  const filteredRows = useMemo(() => {
    const q = tableQuery.trim().toLowerCase();
    const filtered = mergedRows.filter((row) => {
      if (sectorFilter !== 'ALL' && row.sector !== sectorFilter) return false;
      if (!q) return true;
      return (
        row.symbol.toLowerCase().includes(q) ||
        row.name.toLowerCase().includes(q) ||
        row.sector.toLowerCase().includes(q)
      );
    });

    const mult = sortDir === 'asc' ? 1 : -1;
    return filtered.sort((a, b) => {
      switch (sortField) {
        case 'symbol':
          return mult * a.symbol.localeCompare(b.symbol);
        case 'price':
          return mult * (a.priceUsd - b.priceUsd);
        case 'changePct':
          return mult * (a.changePct - b.changePct);
        case 'volume':
          return mult * (a.volume - b.volume);
        case 'marketCap':
        default:
          return mult * (a.marketCapBillions - b.marketCapBillions);
      }
    });
  }, [mergedRows, tableQuery, sectorFilter, sortField, sortDir]);

  const rowVirtualizer = useVirtualizer({
    count: filteredRows.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: () => 56,
    overscan: 8,
  });

  const gainers = useMemo<Quote[]>(() => {
    if (overview?.gainers?.length) return overview.gainers.slice(0, 5);
    return mergedRows
      .filter((r) => r.quote)
      .sort((a, b) => b.changePct - a.changePct)
      .slice(0, 5)
      .map((r) => r.quote!);
  }, [overview, mergedRows]);

  const losers = useMemo<Quote[]>(() => {
    if (overview?.losers?.length) return overview.losers.slice(0, 5);
    return mergedRows
      .filter((r) => r.quote)
      .sort((a, b) => a.changePct - b.changePct)
      .slice(0, 5)
      .map((r) => r.quote!);
  }, [overview, mergedRows]);

  const benchmarkQuote =
    quotesBySymbol[BENCHMARK_TICKER.symbol] ?? overview?.benchmark;

  const fallbackEarnings = useMemo<EarningsCalendarItem[]>(() => {
    if (earnings.length > 0) return earnings;
    return TICKERS.filter((t) => Boolean(t.nextEarningsDate))
      .map((t) => ({
        symbol: t.symbol,
        name: t.name,
        sector: t.sector,
        reportDate: t.nextEarningsDate!,
        timing: 'AMC' as const,
        priceUsd: quotesBySymbol[t.symbol]?.priceUsd ?? t.baselinePrice,
        changePct: quotesBySymbol[t.symbol]?.changePct ?? 0,
      }))
      .sort((a, b) => a.reportDate.localeCompare(b.reportDate));
  }, [earnings, quotesBySymbol]);

  const advancersCount = useMemo(
    () => mergedRows.filter((r) => r.changePct > 0).length,
    [mergedRows],
  );
  const declinersCount = useMemo(
    () => mergedRows.filter((r) => r.changePct < 0).length,
    [mergedRows],
  );

  // Publish live Market Overview snapshot to AI ScreenContext
  useEffect(() => {
    setScreenContext({
      route: '/',
      primaryCurrency,
      contextChipLabel: `Market Overview · Top 100 Equities`,
    });
  }, [primaryCurrency, setScreenContext]);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir(field === 'symbol' ? 'asc' : 'desc');
    }
  };

  if (loadingOverview && Object.keys(quotesBySymbol).length === 0) {
    return <MarketOverviewSkeleton />;
  }

  const benchmarkUsd =
    benchmarkQuote?.priceUsd ?? BENCHMARK_TICKER.baselinePrice;
  const benchmarkPct = benchmarkQuote?.changePct ?? 0;

  return (
    <div className="space-y-5 animate-enter">
      {/* Page Header & Top Telemetry Cards */}
      <section aria-label="Market summary">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-primary sm:text-xl">
              Market Overview
            </h1>
            <p className="text-xs text-secondary">
              Top 100 U.S. equities with live dual USD/CAD valuation, sector
              breadth, and news sentiment movers
            </p>
          </div>
          <div className="font-mono text-xs tabular-nums text-muted">
            {secondsSinceUpdate !== null
              ? `Last updated ${secondsSinceUpdate}s ago`
              : overview?.updatedAt
                ? `Updated ${formatRelativeSeconds(overview.updatedAt)}`
                : 'Live 60s refresh'}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {/* S&P 500 Benchmark */}
          <button
            type="button"
            onClick={() =>
              navigate(`/stock/${encodeURIComponent(BENCHMARK_TICKER.symbol)}`)
            }
            className="theme-surface p-4 text-left transition-colors hover:border-strong"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                S&amp;P 500 Index ({BENCHMARK_TICKER.symbol})
              </span>
              {benchmarkQuote?.sparkline && (
                <Sparkline
                  data={benchmarkQuote.sparkline}
                  width={68}
                  height={22}
                  positive={benchmarkPct >= 0}
                />
              )}
            </div>
            <div className="mt-2">
              <DualPrice
                priceUsd={benchmarkUsd}
                fxRate={effectiveFxRate}
                primaryCurrency={primaryCurrency}
                changePct={benchmarkPct}
                changeUsd={benchmarkQuote?.changeUsd}
                size="md"
                isStale={benchmarkQuote?.isStale}
              />
            </div>
          </button>

          {/* Market Breadth */}
          <div className="theme-surface p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Top 100 Breadth
            </div>
            <div className="mt-2 flex items-baseline gap-3 font-mono tabular-nums">
              <span className="text-lg font-semibold text-gain-text">
                ▲ {advancersCount}
              </span>
              <span className="text-xs text-muted">Advancing</span>
              <span className="text-lg font-semibold text-loss-text">
                ▼ {declinersCount}
              </span>
              <span className="text-xs text-muted">Declining</span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-sm bg-elevated">
              <div
                className="h-full bg-gain transition-all"
                style={{
                  width: `${
                    advancersCount + declinersCount > 0
                      ? (advancersCount / (advancersCount + declinersCount)) *
                        100
                      : 50
                  }%`,
                }}
              />
            </div>
          </div>

          {/* Live USD/CAD FX Card */}
          <div className="theme-surface p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Spot USD / CAD FX
            </div>
            <div className="mt-2 flex items-baseline justify-between gap-2">
              <span className="font-mono text-xl font-semibold tabular-nums text-primary">
                {effectiveFxRate.toFixed(4)}
              </span>
              <span className="rounded border border-subtle bg-elevated px-2 py-0.5 font-mono text-[10px] text-secondary">
                {fx.source}
              </span>
            </div>
            <div className="mt-1 text-xs text-muted">
              1 CAD = {(1 / effectiveFxRate).toFixed(4)} USD
            </div>
          </div>

          {/* Most Active Sentiment / Buzz */}
          <div className="theme-surface p-4">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                Top Buzz Ticker
              </span>
              <Flame className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
            </div>
            {overview?.mostMentioned?.[0] ? (
              <button
                type="button"
                onClick={() =>
                  navigate(
                    `/stock/${encodeURIComponent(overview.mostMentioned[0].symbol)}`,
                  )
                }
                className="mt-2 block w-full text-left"
              >
                <div className="flex items-baseline justify-between">
                  <span className="font-mono text-lg font-semibold text-primary">
                    {overview.mostMentioned[0].symbol}
                  </span>
                  <span
                    className={`font-mono text-xs font-medium tabular-nums ${
                      overview.mostMentioned[0].changePct >= 0
                        ? 'text-gain-text'
                        : 'text-loss-text'
                    }`}
                  >
                    {formatSignedPercent(overview.mostMentioned[0].changePct, {
                      withArrow: true,
                    })}
                  </span>
                </div>
                <div className="mt-1 text-xs text-secondary">
                  {overview.mostMentioned[0].articleCount} news stories · Score{' '}
                  <span className="font-mono">
                    {overview.mostMentioned[0].sentimentScore.toFixed(2)}
                  </span>
                </div>
              </button>
            ) : (
              <div className="mt-2 text-xs text-secondary">
                Monitoring 100 equities across SEC, RSS &amp; social feeds
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Sector Heatmap */}
      <section aria-label="Market capitalization sector heatmap">
        <SectorHeatmap
          sectors={heatmapSectors}
          primaryCurrency={primaryCurrency}
          onSelectTicker={(sym) =>
            navigate(`/stock/${encodeURIComponent(sym)}`)
          }
          isLoading={loadingOverview && heatmapSectors.length === 0}
        />
      </section>

      {/* Movers & Sentiment Grid */}
      <section
        aria-label="Market movers and sentiment leaders"
        className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-4"
      >
        {/* Top Gainers */}
        <div className="theme-surface p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
              Top Gainers
            </h2>
            <TrendingUp
              className="h-4 w-4 text-gain-text"
              aria-hidden="true"
            />
          </div>
          <div className="space-y-2">
            {gainers.map((q) => (
              <button
                key={q.symbol}
                type="button"
                onClick={() =>
                  navigate(`/stock/${encodeURIComponent(q.symbol)}`)
                }
                className="flex min-h-[44px] w-full items-center justify-between rounded-md px-2 py-1.5 text-left transition-colors hover:bg-hover"
              >
                <div className="min-w-0">
                  <div className="font-mono text-sm font-semibold text-primary">
                    {q.symbol}
                  </div>
                  <div className="truncate text-[11px] text-muted">
                    {formatCurrency(
                      primaryCurrency === 'CAD' ? q.priceCad : q.priceUsd,
                      primaryCurrency,
                    )}
                  </div>
                </div>
                <span className="font-mono text-xs font-semibold tabular-nums text-gain-text">
                  {formatSignedPercent(q.changePct, { withArrow: true })}
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Top Losers */}
        <div className="theme-surface p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
              Top Losers
            </h2>
            <TrendingDown
              className="h-4 w-4 text-loss-text"
              aria-hidden="true"
            />
          </div>
          <div className="space-y-2">
            {losers.map((q) => (
              <button
                key={q.symbol}
                type="button"
                onClick={() =>
                  navigate(`/stock/${encodeURIComponent(q.symbol)}`)
                }
                className="flex min-h-[44px] w-full items-center justify-between rounded-md px-2 py-1.5 text-left transition-colors hover:bg-hover"
              >
                <div className="min-w-0">
                  <div className="font-mono text-sm font-semibold text-primary">
                    {q.symbol}
                  </div>
                  <div className="truncate text-[11px] text-muted">
                    {formatCurrency(
                      primaryCurrency === 'CAD' ? q.priceCad : q.priceUsd,
                      primaryCurrency,
                    )}
                  </div>
                </div>
                <span className="font-mono text-xs font-semibold tabular-nums text-loss-text">
                  {formatSignedPercent(q.changePct, { withArrow: true })}
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Most Mentioned in News */}
        <div className="theme-surface p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
              Most Mentioned in News
            </h2>
            <span className="text-[11px] font-mono text-muted">24H</span>
          </div>
          <div className="space-y-2">
            {(overview?.mostMentioned ?? []).slice(0, 5).map((item) => (
              <button
                key={item.symbol}
                type="button"
                onClick={() =>
                  navigate(`/stock/${encodeURIComponent(item.symbol)}`)
                }
                className="flex min-h-[44px] w-full items-center justify-between rounded-md px-2 py-1.5 text-left transition-colors hover:bg-hover"
              >
                <div className="min-w-0">
                  <div className="font-mono text-sm font-semibold text-primary">
                    {item.symbol}
                  </div>
                  <div className="truncate text-[11px] text-muted">
                    {item.articleCount} articles
                  </div>
                </div>
                <div className="text-right font-mono text-xs tabular-nums">
                  <div
                    className={
                      item.sentimentScore >= 0.15
                        ? 'text-gain-text'
                        : item.sentimentScore <= -0.15
                          ? 'text-loss-text'
                          : 'text-warn-text'
                    }
                  >
                    Sent {item.sentimentScore >= 0 ? '+' : ''}
                    {item.sentimentScore.toFixed(2)}
                  </div>
                  <div className="text-[11px] text-secondary">
                    {formatSignedPercent(item.changePct, { withArrow: true })}
                  </div>
                </div>
              </button>
            ))}
            {(!overview?.mostMentioned ||
              overview.mostMentioned.length === 0) && (
              <p className="py-4 text-xs text-muted">
                Aggregating breaking stories across tracked equities.
              </p>
            )}
          </div>
        </div>

        {/* Biggest Sentiment Movers */}
        <div className="theme-surface p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
              Sentiment Movers
            </h2>
            <span className="text-[11px] font-mono text-muted">DELTA</span>
          </div>
          <div className="space-y-2">
            {(overview?.sentimentMovers ?? []).slice(0, 5).map((item) => (
              <button
                key={item.symbol}
                type="button"
                onClick={() =>
                  navigate(`/stock/${encodeURIComponent(item.symbol)}`)
                }
                className="flex min-h-[44px] w-full items-center justify-between rounded-md px-2 py-1.5 text-left transition-colors hover:bg-hover"
              >
                <div className="min-w-0">
                  <div className="font-mono text-sm font-semibold text-primary">
                    {item.symbol}
                  </div>
                  <div className="truncate text-[11px] text-muted">
                    {item.mentionCount} mentions
                  </div>
                </div>
                <div className="text-right font-mono text-xs tabular-nums">
                  <div
                    className={
                      item.sentimentDelta >= 0
                        ? 'text-gain-text'
                        : 'text-loss-text'
                    }
                  >
                    {item.sentimentDelta >= 0 ? '▲ +' : '▼ '}
                    {item.sentimentDelta.toFixed(2)}
                  </div>
                  <div className="text-[11px] text-secondary">
                    {formatSignedPercent(item.priceChangePct)}
                  </div>
                </div>
              </button>
            ))}
            {(!overview?.sentimentMovers ||
              overview.sentimentMovers.length === 0) && (
              <p className="py-4 text-xs text-muted">
                Computing social &amp; news sentiment velocity.
              </p>
            )}
          </div>
        </div>
      </section>

      {/* Main Workspace Tabs: Top 100 Equities vs Earnings Calendar */}
      <section className="theme-surface overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-subtle px-4 py-3">
          <div
            className="inline-flex rounded-md border border-subtle bg-elevated p-0.5"
            role="tablist"
            aria-label="Overview table view"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'equities'}
              onClick={() => setActiveTab('equities')}
              className={`min-h-[38px] rounded-sm px-3 text-xs font-semibold transition-colors ${
                activeTab === 'equities'
                  ? 'bg-accent text-accent-fg'
                  : 'text-secondary hover:text-primary'
              }`}
            >
              Top 100 Equities ({filteredRows.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'earnings'}
              onClick={() => setActiveTab('earnings')}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-sm px-3 text-xs font-semibold transition-colors ${
                activeTab === 'earnings'
                  ? 'bg-accent text-accent-fg'
                  : 'text-secondary hover:text-primary'
              }`}
            >
              <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
              Earnings Calendar ({fallbackEarnings.length})
            </button>
          </div>

          {activeTab === 'equities' && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={tableQuery}
                  onChange={(e) => setTableQuery(e.target.value)}
                  placeholder="Filter symbol or name…"
                  aria-label="Filter Top 100 equities"
                  className="h-10 w-48 rounded border border-strong bg-input pl-8 pr-3 text-xs text-primary placeholder:text-muted focus:border-accent focus:outline-none sm:w-56 md:h-9"
                />
              </div>

              <select
                value={sectorFilter}
                onChange={(e) => setSectorFilter(e.target.value)}
                aria-label="Filter by sector"
                className="meridian-select h-10 self-center rounded border border-strong bg-input px-2.5 py-0 text-xs leading-[38px] text-primary focus:border-accent focus:outline-none md:h-9 md:leading-[34px]"
              >
                <option value="ALL">All Sectors</option>
                {sectorsList.map((sec) => (
                  <option key={sec} value={sec}>
                    {sec}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {activeTab === 'equities' ? (
          <div>
            {/* Table Header */}
            <div className="grid grid-cols-12 items-center border-b border-subtle bg-elevated px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-muted sm:px-4">
              <div className="col-span-6 sm:col-span-4 lg:col-span-3">
                <button
                  type="button"
                  onClick={() => toggleSort('symbol')}
                  className="inline-flex items-center gap-1 hover:text-primary"
                >
                  Symbol / Company
                  <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
              <div className="col-span-3 text-right sm:col-span-3">
                <button
                  type="button"
                  onClick={() => toggleSort('price')}
                  className="inline-flex items-center gap-1 hover:text-primary"
                >
                  Price (USD / CAD)
                  <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
              <div className="col-span-3 text-right sm:col-span-2">
                <button
                  type="button"
                  onClick={() => toggleSort('changePct')}
                  className="inline-flex items-center gap-1 hover:text-primary"
                >
                  Day %
                  <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
              <div className="hidden text-right sm:col-span-2 sm:block">
                <button
                  type="button"
                  onClick={() => toggleSort('marketCap')}
                  className="inline-flex items-center gap-1 hover:text-primary"
                >
                  Mkt Cap
                  <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
              <div className="hidden text-right lg:col-span-1 lg:block">
                <button
                  type="button"
                  onClick={() => toggleSort('volume')}
                  className="inline-flex items-center gap-1 hover:text-primary"
                >
                  Vol
                </button>
              </div>
              <div className="hidden text-right sm:col-span-1 sm:block">
                Trend
              </div>
            </div>

            {/* Virtualized 100-Row List */}
            <div
              ref={scrollContainerRef}
              className="h-[540px] overflow-y-auto"
              role="region"
              aria-label="Virtualized Top 100 equities list"
            >
              {filteredRows.length === 0 ? (
                <div className="py-12 text-center text-sm text-muted">
                  No equities match your current filter.
                </div>
              ) : (
                <div
                  style={{
                    height: `${rowVirtualizer.getTotalSize()}px`,
                    width: '100%',
                    position: 'relative',
                  }}
                >
                  {rowVirtualizer.getVirtualItems().map((vRow) => {
                    const row = filteredRows[vRow.index];
                    const watched = isWatched(row.symbol);
                    const flash = flashBySymbol[row.symbol.toUpperCase()];
                    const isUp = row.changePct > 0.0001;
                    const isDown = row.changePct < -0.0001;
                    const deltaClass = isUp
                      ? 'text-gain-text'
                      : isDown
                        ? 'text-loss-text'
                        : 'text-secondary';

                    return (
                      <div
                        key={row.symbol}
                        style={{
                          position: 'absolute',
                          top: 0,
                          left: 0,
                          width: '100%',
                          height: `${vRow.size}px`,
                          transform: `translateY(${vRow.start}px)`,
                        }}
                        className={`grid grid-cols-12 items-center border-b border-subtle px-3 transition-colors hover:bg-hover sm:px-4 ${
                          flash === 'up'
                            ? 'tick-up'
                            : flash === 'down'
                              ? 'tick-down'
                              : ''
                        }`}
                      >
                        {/* Symbol + Watch Star */}
                        <div className="col-span-6 flex min-w-0 items-center gap-1 sm:col-span-4 sm:gap-2 lg:col-span-3">
                          <button
                            type="button"
                            onClick={() => toggleWatchlist(row.symbol)}
                            aria-label={
                              watched
                                ? `Remove ${row.symbol} from watchlist`
                                : `Add ${row.symbol} to watchlist`
                            }
                            className="-ml-1 inline-flex h-11 w-9 shrink-0 items-center justify-center rounded text-muted hover:bg-elevated hover:text-warn sm:ml-0 sm:h-9 sm:w-9"
                          >
                            <Star
                              className={`h-4 w-4 ${
                                watched ? 'fill-warn text-warn' : ''
                              }`}
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              navigate(
                                `/stock/${encodeURIComponent(row.symbol)}`,
                              )
                            }
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono text-sm font-semibold text-primary">
                                {row.symbol}
                              </span>
                              <span className="hidden rounded-sm bg-elevated px-1.5 py-0.5 text-[10px] text-muted xl:inline">
                                {row.sector}
                              </span>
                            </div>
                            <div className="truncate text-xs text-secondary">
                              {row.name}
                            </div>
                          </button>
                        </div>

                        {/* Dual Currency USD + CAD */}
                        <button
                          type="button"
                          onClick={() =>
                            navigate(`/stock/${encodeURIComponent(row.symbol)}`)
                          }
                          className="col-span-3 text-right font-mono tabular-nums sm:col-span-3"
                        >
                          <div className="text-xs font-semibold text-primary sm:text-sm">
                            {primaryCurrency === 'CAD'
                              ? formatCurrency(row.priceCad, 'CAD')
                              : formatCurrency(row.priceUsd, 'USD')}
                          </div>
                          <div className="text-[11px] text-secondary">
                            {primaryCurrency === 'CAD'
                              ? formatCurrency(row.priceUsd, 'USD')
                              : formatCurrency(row.priceCad, 'CAD')}
                          </div>
                        </button>

                        {/* Day Change */}
                        <div
                          className={`col-span-3 text-right font-mono text-xs font-semibold tabular-nums sm:col-span-2 ${deltaClass}`}
                        >
                          {formatSignedPercent(row.changePct, {
                            withArrow: true,
                          })}
                        </div>

                        {/* Market Cap */}
                        <div className="hidden text-right font-mono text-xs tabular-nums text-secondary sm:col-span-2 sm:block">
                          {formatMarketCap(row.marketCapBillions)}
                        </div>

                        {/* Volume */}
                        <div className="hidden text-right font-mono text-xs tabular-nums text-muted lg:col-span-1 lg:block">
                          {row.volume > 0 ? formatVolume(row.volume) : '—'}
                        </div>

                        {/* Sparkline */}
                        <div className="hidden justify-end sm:col-span-1 sm:flex">
                          <Sparkline
                            data={row.sparkline}
                            width={62}
                            height={24}
                            positive={row.changePct >= 0}
                            label={`${row.symbol} trend`}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : (
          /* Earnings Calendar Tab */
          <div className="max-h-[540px] overflow-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 border-b border-subtle bg-elevated text-[11px] uppercase tracking-wider text-muted">
                <tr>
                  <th className="px-4 py-2.5">Report Date</th>
                  <th className="px-4 py-2.5">Symbol</th>
                  <th className="hidden px-4 py-2.5 sm:table-cell">Sector</th>
                  <th className="px-4 py-2.5">Session</th>
                  <th className="px-4 py-2.5 text-right">EPS Est.</th>
                  <th className="hidden px-4 py-2.5 text-right md:table-cell">
                    Rev Est.
                  </th>
                  <th className="px-4 py-2.5 text-right">Price</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-subtle">
                {fallbackEarnings.map((item) => (
                  <tr
                    key={`${item.symbol}-${item.reportDate}`}
                    onClick={() =>
                      navigate(`/stock/${encodeURIComponent(item.symbol)}`)
                    }
                    className="cursor-pointer transition-colors hover:bg-hover"
                  >
                    <td className="px-4 py-3 font-mono text-primary">
                      {formatDateShort(item.reportDate)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-mono font-semibold text-primary">
                        {item.symbol}
                      </div>
                      <div className="max-w-[180px] truncate text-[11px] text-secondary">
                        {item.name}
                      </div>
                    </td>
                    <td className="hidden px-4 py-3 text-secondary sm:table-cell">
                      {item.sector}
                    </td>
                    <td className="px-4 py-3">
                      <span className="rounded border border-subtle bg-elevated px-2 py-0.5 font-mono text-[10px] font-medium text-secondary">
                        {item.timing ?? 'TBA'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-primary">
                      {item.epsEstimate !== undefined &&
                      item.epsEstimate !== null
                        ? `$${item.epsEstimate.toFixed(2)}`
                        : '—'}
                    </td>
                    <td className="hidden px-4 py-3 text-right font-mono tabular-nums text-secondary md:table-cell">
                      {item.revenueEstimateBillions !== undefined &&
                      item.revenueEstimateBillions !== null
                        ? `$${item.revenueEstimateBillions.toFixed(1)}B`
                        : '—'}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-primary">
                      {item.priceUsd
                        ? formatCurrency(
                            primaryCurrency === 'CAD'
                              ? convertUsdToCad(item.priceUsd, effectiveFxRate)
                              : item.priceUsd,
                            primaryCurrency,
                          )
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};

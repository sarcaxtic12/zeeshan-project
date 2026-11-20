import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type {
  ImpactTag,
  NewsCluster,
  SentimentLabel,
} from '@meridian/shared';
import { Newspaper, RefreshCw, Search } from 'lucide-react';
import { NewsFeed } from '../components/news/NewsFeed';
import {
  ELEVATED_CARD_STYLE,
  SURFACE_CARD_STYLE,
  TABULAR_STYLE,
} from '../components/charts/chartUtils';
import { onRealtimeNews, useLiveQuotes } from '../hooks/useLiveQuotes';
import { apiGet } from '../lib/api';
import { useScreenContext } from '../lib/contextBus';
import { formatRelativeSeconds } from '../lib/format';

interface NewsFeedResponse {
  clusters: NewsCluster[];
  total: number;
  updatedAt: string;
}

function windowToSinceIso(timeWindow: string): string | undefined {
  const now = Date.now();
  switch (timeWindow) {
    case '1h':
      return new Date(now - 3600_000).toISOString();
    case '6h':
      return new Date(now - 6 * 3600_000).toISOString();
    case '24h':
      return new Date(now - 24 * 3600_000).toISOString();
    case '7d':
      return new Date(now - 7 * 86400_000).toISOString();
    case '30d':
      return new Date(now - 30 * 86400_000).toISOString();
    default:
      return undefined;
  }
}

export const NewsPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { updateScreenContext, activeCitation, clearActiveCitation } =
    useScreenContext();
  const { pendingNewsCount, clearPendingNews } = useLiveQuotes();

  const [clusters, setClusters] = useState<NewsCluster[]>([]);
  const [total, setTotal] = useState<number>(0);
  const [updatedAt, setUpdatedAt] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [polledNewCount, setPolledNewCount] = useState<number>(0);

  const [tickerFilter, setTickerFilter] = useState<string>(
    () => searchParams.get('ticker') ?? '',
  );
  const [selectedSource, setSelectedSource] = useState<string>('all');
  const [selectedSentiment, setSelectedSentiment] = useState<
    SentimentLabel | 'all'
  >('all');
  const [selectedImpactTag, setSelectedImpactTag] = useState<
    ImpactTag | 'all'
  >('all');
  const [selectedTimeWindow, setSelectedTimeWindow] = useState<string>('all');

  const articleParam = searchParams.get('article');
  const highlightedArticleId =
    articleParam ||
    (activeCitation?.kind === 'news'
      ? activeCitation.targetId || activeCitation.id
      : null);

  const loadFeed = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const qs = new URLSearchParams();
      if (tickerFilter.trim()) {
        qs.set('ticker', tickerFilter.trim().toUpperCase());
      }
      if (selectedSource && selectedSource !== 'all') {
        qs.set('source', selectedSource);
      }
      if (selectedSentiment !== 'all') {
        qs.set('sentiment', selectedSentiment);
      }
      if (selectedImpactTag !== 'all') {
        qs.set('impactTag', selectedImpactTag);
      }
      const since = windowToSinceIso(selectedTimeWindow);
      if (since) {
        qs.set('since', since);
      }
      qs.set('limit', '100');

      const res = await apiGet<NewsFeedResponse>(`/api/news?${qs.toString()}`);
      setClusters(res.clusters ?? []);
      setTotal(res.total ?? res.clusters?.length ?? 0);
      setUpdatedAt(res.updatedAt ?? new Date().toISOString());
      setPolledNewCount(0);
      clearPendingNews();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to load news feed.',
      );
    } finally {
      setIsLoading(false);
    }
  }, [
    tickerFilter,
    selectedSource,
    selectedSentiment,
    selectedImpactTag,
    selectedTimeWindow,
    clearPendingNews,
  ]);

  useEffect(() => {
    void loadFeed();
  }, [loadFeed]);

  // Listen to WebSocket / SSE new story notifications
  useEffect(() => {
    return onRealtimeNews((payload) => {
      if (payload.count > 0) {
        setPolledNewCount((prev) => prev + payload.count);
      }
    });
  }, []);

  // Poll /api/news/counts every 45s while viewing the terminal
  useEffect(() => {
    if (!updatedAt || import.meta.env?.VITEST) return;
    const timer = setInterval(async () => {
      try {
        const qs = new URLSearchParams({ since: updatedAt });
        if (tickerFilter.trim()) {
          qs.set('ticker', tickerFilter.trim().toUpperCase());
        }
        const res = await apiGet<{ newCount: number }>(
          `/api/news/counts?${qs.toString()}`,
          { skipCache: true },
        );
        if (typeof res?.newCount === 'number' && res.newCount > 0) {
          setPolledNewCount(res.newCount);
        }
      } catch {
        // ignore transient polling failures
      }
    }, 45_000);
    return () => clearInterval(timer);
  }, [updatedAt, tickerFilter]);

  // Sync chatbot ScreenContext
  useEffect(() => {
    updateScreenContext({
      route: '/news',
      activeSymbol: tickerFilter.trim()
        ? tickerFilter.trim().toUpperCase()
        : undefined,
      visibleNews: clusters.slice(0, 12).map((c) => ({
        id: c.representativeArticle.id,
        title: c.representativeArticle.title,
        source: c.representativeArticle.source,
        sentiment: c.sentiment,
        impactTag: c.impactTag,
        publishedAt: c.latestPublishedAt,
      })),
      contextChipLabel: `News Terminal · ${clusters.length} stories`,
    });
  }, [clusters, tickerFilter, updateScreenContext]);

  const summaryStats = useMemo(() => {
    let bullish = 0;
    let neutral = 0;
    let bearish = 0;
    const sourceCounts = new Map<string, number>();

    for (const c of clusters) {
      if (c.sentiment === 'bullish') bullish += 1;
      else if (c.sentiment === 'bearish') bearish += 1;
      else neutral += 1;

      const sources =
        c.sources.length > 0 ? c.sources : [c.representativeArticle.source];
      for (const s of sources) {
        sourceCounts.set(s, (sourceCounts.get(s) ?? 0) + 1);
      }
    }

    const count = Math.max(1, clusters.length);
    const topSources = Array.from(sourceCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);

    return {
      bullish,
      neutral,
      bearish,
      bullishPct: (bullish / count) * 100,
      neutralPct: (neutral / count) * 100,
      bearishPct: (bearish / count) * 100,
      topSources,
    };
  }, [clusters]);

  const combinedNewCount = Math.max(polledNewCount, pendingNewsCount);

  return (
    <div className="mx-auto max-w-[1440px] space-y-4 px-3 py-4 sm:px-5">
      {/* Page Header */}
      <div
        className="flex flex-wrap items-center justify-between gap-3 rounded border p-4"
        style={SURFACE_CARD_STYLE}
      >
        <div>
          <div className="flex items-center gap-2">
            <Newspaper
              className="h-5 w-5"
              style={{ color: 'var(--accent)' }}
              aria-hidden="true"
            />
            <h1 className="text-lg font-bold tracking-tight">
              Live Market News Terminal
            </h1>
          </div>
          <p className="mt-0.5 text-xs" style={{ color: 'var(--text-secondary)' }}>
            Multi-source deduplicated financial headlines, SEC 8-K filings, and
            real-time sentiment scoring
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
              style={{ color: 'var(--text-secondary)' }}
              aria-hidden="true"
            />
            <input
              type="text"
              value={tickerFilter}
              onChange={(e) => setTickerFilter(e.target.value.toUpperCase())}
              placeholder="Filter ticker (e.g. NVDA)"
              aria-label="Filter news by ticker"
              className="h-12 md:h-9 w-44 rounded border pl-8 pr-2.5 text-xs outline-none"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            />
          </div>

          <button
            type="button"
            onClick={() => void loadFeed()}
            className="inline-flex h-12 md:h-9 items-center gap-1.5 rounded border px-3 text-xs font-medium"
            style={ELEVATED_CARD_STYLE}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Source & Sentiment Summary Bar */}
      <div
        className="grid gap-3 rounded border p-3.5 md:grid-cols-12"
        style={SURFACE_CARD_STYLE}
      >
        <div className="space-y-1.5 md:col-span-5">
          <div
            className="flex items-center justify-between text-xs"
            style={TABULAR_STYLE}
          >
            <span className="font-semibold">
              {total > clusters.length
                ? `Sentiment Distribution (shown: ${clusters.length} of ${total})`
                : `Sentiment Distribution (${clusters.length} ${clusters.length === 1 ? 'cluster' : 'clusters'})`}
            </span>
            {updatedAt && (
              <span style={{ color: 'var(--text-secondary)' }}>
                Updated {formatRelativeSeconds(updatedAt)}
              </span>
            )}
          </div>
          <div
            className="flex h-2.5 w-full overflow-hidden rounded-sm border"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div
              style={{
                width: `${summaryStats.bullishPct}%`,
                backgroundColor: 'var(--gain)',
              }}
            />
            <div
              style={{
                width: `${summaryStats.neutralPct}%`,
                backgroundColor: 'var(--warn)',
              }}
            />
            <div
              style={{
                width: `${summaryStats.bearishPct}%`,
                backgroundColor: 'var(--loss)',
              }}
            />
          </div>
          <div
            className="flex flex-wrap items-center gap-3 text-[11px]"
            style={TABULAR_STYLE}
          >
            <span style={{ color: 'var(--gain-text, var(--gain))' }}>
              ▲ Bullish: {summaryStats.bullish}
            </span>
            <span style={{ color: 'var(--warn-text, var(--warn))' }}>
              • Neutral: {summaryStats.neutral}
            </span>
            <span style={{ color: 'var(--loss-text, var(--loss))' }}>
              ▼ Bearish: {summaryStats.bearish}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 md:col-span-7 md:justify-end">
          <span
            className="mr-1 text-[11px] font-semibold uppercase tracking-wide"
            style={{ color: 'var(--text-secondary)' }}
          >
            Outlets:
          </span>
          <button
            type="button"
            onClick={() => setSelectedSource('all')}
            className="rounded border px-2 py-1 text-[11px] font-medium"
            style={{
              backgroundColor:
                selectedSource === 'all' ? 'var(--accent)' : 'var(--bg-elevated)',
              borderColor:
                selectedSource === 'all'
                  ? 'var(--accent)'
                  : 'var(--border-subtle)',
              color:
                selectedSource === 'all'
                  ? 'var(--accent-fg)'
                  : 'var(--text-primary)',
            }}
          >
            All
          </button>
          {summaryStats.topSources.map(([src, cnt]) => {
            const active = selectedSource === src;
            return (
              <button
                key={src}
                type="button"
                onClick={() => setSelectedSource(active ? 'all' : src)}
                className="rounded border px-2 py-1 text-[11px] font-medium"
                style={{
                  ...TABULAR_STYLE,
                  backgroundColor: active ? 'var(--accent)' : 'var(--bg-elevated)',
                  borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                  color: active ? 'var(--accent-fg)' : 'var(--text-primary)',
                }}
              >
                {src} ({cnt})
              </button>
            );
          })}
        </div>
      </div>

      {errorMsg && (
        <div
          className="rounded border px-4 py-3 text-xs"
          style={{
            borderColor: 'var(--loss)',
            backgroundColor: 'var(--loss-soft, rgba(244, 63, 94, 0.12))',
            color: 'var(--loss-text, var(--loss))',
          }}
        >
          {errorMsg}
        </div>
      )}

      {/* Main News Feed */}
      <NewsFeed
        clusters={clusters}
        activeSymbol={tickerFilter.trim() || undefined}
        pendingNewCount={combinedNewCount}
        onLoadPendingNew={() => void loadFeed()}
        selectedSource={selectedSource}
        selectedSentiment={selectedSentiment}
        selectedImpactTag={selectedImpactTag}
        selectedTimeWindow={selectedTimeWindow}
        onFilterChange={(next) => {
          if (next.source !== undefined) setSelectedSource(next.source);
          if (next.sentiment !== undefined) setSelectedSentiment(next.sentiment);
          if (next.impactTag !== undefined) setSelectedImpactTag(next.impactTag);
          if (next.timeWindow !== undefined) {
            setSelectedTimeWindow(next.timeWindow);
          }
        }}
        onSelectTicker={(sym) => navigate(`/stock/${encodeURIComponent(sym)}`)}
        highlightedArticleId={highlightedArticleId}
        onClearHighlight={() => {
          clearActiveCitation();
          if (searchParams.has('article')) {
            const copy = new URLSearchParams(searchParams);
            copy.delete('article');
            setSearchParams(copy, { replace: true });
          }
        }}
        isLoading={isLoading}
      />
    </div>
  );
};

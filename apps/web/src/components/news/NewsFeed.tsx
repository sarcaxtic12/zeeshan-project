import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type {
  ImpactTag,
  NewsCluster,
  NewsFeedProps,
  SentimentLabel,
} from '@meridian/shared';
import {
  ArrowUpCircle,
  ExternalLink,
  Filter,
  Newspaper,
  X,
} from 'lucide-react';
import { formatDateShort, formatRelativeSeconds } from '../../lib/format';
import {
  ELEVATED_CARD_STYLE,
  SURFACE_CARD_STYLE,
  TABULAR_STYLE,
} from '../charts/chartUtils';
import { NewsCard } from './NewsCard';

const IMPACT_TAGS: readonly ImpactTag[] = [
  'Earnings',
  'Product',
  'Legal',
  'M&A',
  'Macro',
  'Analyst Rating',
  'Smart Money',
  'Guidance',
];

const TIME_WINDOWS = [
  { value: 'all', label: 'All Time' },
  { value: '1h', label: 'Last 1h' },
  { value: '6h', label: 'Last 6h' },
  { value: '24h', label: 'Last 24h' },
  { value: '7d', label: 'Last 7d' },
  { value: '30d', label: 'Last 30d' },
];

export interface ExtendedNewsFeedProps extends NewsFeedProps {
  selectedTimeWindow?: string;
  highlightedArticleId?: string | null;
  onClearHighlight?: () => void;
}

function windowCutoffMs(timeWindow: string): number | null {
  const now = Date.now();
  switch (timeWindow) {
    case '1h':
      return now - 3600_000;
    case '6h':
      return now - 6 * 3600_000;
    case '24h':
      return now - 24 * 3600_000;
    case '7d':
      return now - 7 * 86400_000;
    case '30d':
      return now - 30 * 86400_000;
    default:
      return null;
  }
}

export const NewsFeed: React.FC<ExtendedNewsFeedProps> = ({
  clusters,
  activeSymbol,
  pendingNewCount = 0,
  onLoadPendingNew,
  selectedSource = 'all',
  selectedSentiment = 'all',
  selectedImpactTag = 'all',
  selectedTimeWindow = 'all',
  onFilterChange,
  onSelectTicker,
  highlightedArticleId = null,
  onClearHighlight,
  isLoading = false,
}) => {
  const [localSource, setLocalSource] = useState<string>(selectedSource);
  const [localSentiment, setLocalSentiment] = useState<SentimentLabel | 'all'>(
    selectedSentiment,
  );
  const [localImpactTag, setLocalImpactTag] = useState<ImpactTag | 'all'>(
    selectedImpactTag,
  );
  const [localTimeWindow, setLocalTimeWindow] =
    useState<string>(selectedTimeWindow);
  const [modalCluster, setModalCluster] = useState<NewsCluster | null>(null);

  const scrollParentRef = useRef<HTMLDivElement>(null);

  useEffect(() => setLocalSource(selectedSource), [selectedSource]);
  useEffect(() => setLocalSentiment(selectedSentiment), [selectedSentiment]);
  useEffect(() => setLocalImpactTag(selectedImpactTag), [selectedImpactTag]);
  useEffect(() => setLocalTimeWindow(selectedTimeWindow), [selectedTimeWindow]);

  // Open modal automatically when deep-linked via URL ?article=<id> or prop
  useEffect(() => {
    let targetId = highlightedArticleId;
    if (!targetId && typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      targetId = params.get('article');
    }
    if (!targetId) return;
    const match = clusters.find(
      (c) =>
        c.clusterId === targetId ||
        c.representativeArticle.id === targetId ||
        c.articles.some((a) => a.id === targetId),
    );
    if (match) {
      setModalCluster(match);
    }
  }, [highlightedArticleId, clusters]);

  useEffect(() => {
    if (!modalCluster) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setModalCluster(null);
        onClearHighlight?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalCluster, onClearHighlight]);

  const availableSources = useMemo(() => {
    const set = new Set<string>();
    for (const c of clusters) {
      for (const s of c.sources ?? []) {
        if (s.trim()) set.add(s.trim());
      }
      if (c.representativeArticle.source) {
        set.add(c.representativeArticle.source.trim());
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [clusters]);

  const emitFilters = (patch: {
    source?: string;
    sentiment?: SentimentLabel | 'all';
    impactTag?: ImpactTag | 'all';
    timeWindow?: string;
  }) => {
    const next = {
      source: patch.source ?? localSource,
      sentiment: patch.sentiment ?? localSentiment,
      impactTag: patch.impactTag ?? localImpactTag,
      timeWindow: patch.timeWindow ?? localTimeWindow,
    };
    setLocalSource(next.source);
    setLocalSentiment(next.sentiment);
    setLocalImpactTag(next.impactTag);
    setLocalTimeWindow(next.timeWindow);
    onFilterChange?.(next);
  };

  // Apply local filtering when parent does not manage server filtering or for instant feedback
  const filteredClusters = useMemo(() => {
    const cutoff = windowCutoffMs(localTimeWindow);
    return clusters.filter((c) => {
      if (activeSymbol && !c.tickers.includes(activeSymbol.toUpperCase())) {
        return false;
      }
      if (localSource && localSource !== 'all') {
        const hasSource =
          c.sources.some(
            (s) => s.toLowerCase() === localSource.toLowerCase(),
          ) ||
          c.representativeArticle.source.toLowerCase() ===
            localSource.toLowerCase();
        if (!hasSource) return false;
      }
      if (localSentiment !== 'all' && c.sentiment !== localSentiment) {
        return false;
      }
      if (localImpactTag !== 'all' && c.impactTag !== localImpactTag) {
        return false;
      }
      if (cutoff !== null) {
        const ts = Date.parse(c.latestPublishedAt);
        if (Number.isFinite(ts) && ts < cutoff) return false;
      }
      return true;
    });
  }, [
    clusters,
    activeSymbol,
    localSource,
    localSentiment,
    localImpactTag,
    localTimeWindow,
  ]);

  const useVirtual = filteredClusters.length > 25;
  const virtualizer = useVirtualizer({
    count: useVirtual ? filteredClusters.length : 0,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => 176,
    overscan: 6,
    initialRect: { width: 760, height: 800 },
  });

  const virtualItems = useVirtual ? virtualizer.getVirtualItems() : [];

  return (
    <section
      className="space-y-3"
      aria-label={activeSymbol ? `${activeSymbol} news feed` : 'Market news feed'}
    >
      {/* Filter Toolbar */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 rounded border p-3"
        style={SURFACE_CARD_STYLE}
      >
        <div className="flex items-center gap-1.5 text-xs font-semibold">
          <Filter className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Filters</span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {/* Sentiment Pills */}
          <div
            className="inline-flex rounded border p-0.5"
            style={ELEVATED_CARD_STYLE}
            role="group"
            aria-label="Filter by sentiment"
          >
            {(['all', 'bullish', 'neutral', 'bearish'] as const).map((s) => {
              const active = localSentiment === s;
              return (
                <button
                  key={s}
                  type="button"
                  onClick={() => emitFilters({ sentiment: s })}
                  aria-pressed={active}
                  className="min-h-[48px] md:min-h-[30px] rounded-sm px-2.5 py-1 text-xs font-medium capitalize"
                  style={{
                    backgroundColor: active ? 'var(--accent)' : 'transparent',
                    color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
                  }}
                >
                  {s}
                </button>
              );
            })}
          </div>

          {/* Source Select */}
          <select
            aria-label="Filter by news source"
            value={localSource}
            onChange={(e) => emitFilters({ source: e.target.value })}
            className="h-12 md:h-9 py-0 leading-normal rounded border px-2.5 text-xs"
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)',
            }}
          >
            <option value="all">All Sources</option>
            {availableSources.map((src) => (
              <option key={src} value={src}>
                {src}
              </option>
            ))}
          </select>

          {/* Impact Category Select */}
          <select
            aria-label="Filter by impact category"
            value={localImpactTag}
            onChange={(e) =>
              emitFilters({ impactTag: e.target.value as ImpactTag | 'all' })
            }
            className="h-12 md:h-9 py-0 leading-normal rounded border px-2.5 text-xs"
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)',
            }}
          >
            <option value="all">All Categories</option>
            {IMPACT_TAGS.map((tag) => (
              <option key={tag} value={tag}>
                {tag}
              </option>
            ))}
          </select>

          {/* Time Window Select */}
          <select
            aria-label="Filter by time window"
            value={localTimeWindow}
            onChange={(e) => emitFilters({ timeWindow: e.target.value })}
            className="h-12 md:h-9 py-0 leading-normal rounded border px-2.5 text-xs"
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)',
            }}
          >
            {TIME_WINDOWS.map((tw) => (
              <option key={tw.value} value={tw.value}>
                {tw.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Sticky Non-Jumping "N new stories — Tap to load" Bar */}
      {pendingNewCount > 0 && (
        <div className="sticky top-2 z-20 flex justify-center pointer-events-none">
          <button
            type="button"
            onClick={() => onLoadPendingNew?.()}
            className="pointer-events-auto inline-flex min-h-[48px] md:min-h-[40px] items-center gap-2 rounded border px-4 py-1.5 text-xs font-semibold transition-transform hover:scale-[1.01]"
            style={{
              backgroundColor: 'var(--accent)',
              borderColor: 'var(--accent)',
              color: 'var(--accent-fg)',
              boxShadow: 'var(--shadow-overlay)',
              ...TABULAR_STYLE,
            }}
          >
            <ArrowUpCircle className="h-4 w-4" aria-hidden="true" />
            <span>
              {pendingNewCount} new {pendingNewCount === 1 ? 'story' : 'stories'} —
              Tap to load
            </span>
          </button>
        </div>
      )}

      {/* Feed Content */}
      {isLoading && clusters.length === 0 ? (
        <div className="space-y-3" role="status" aria-label="Loading news stories">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="h-32 skeleton-shimmer rounded border p-4"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
          ))}
        </div>
      ) : filteredClusters.length === 0 ? (
        <div
          className="rounded border p-8 text-center text-xs"
          style={{ ...SURFACE_CARD_STYLE, color: 'var(--text-secondary)' }}
        >
          No news stories match the selected filters.
        </div>
      ) : useVirtual && virtualItems.length > 0 ? (
        <div
          ref={scrollParentRef}
          className="max-h-[760px] overflow-y-auto pr-1"
          role="feed"
          aria-label="News stories"
        >
          <div
            style={{
              height: `${virtualizer.getTotalSize()}px`,
              position: 'relative',
              width: '100%',
            }}
          >
            {virtualItems.map((vItem) => {
              const cluster = filteredClusters[vItem.index];
              if (!cluster) return null;
              return (
                <div
                  key={cluster.clusterId}
                  data-index={vItem.index}
                  ref={virtualizer.measureElement}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    transform: `translateY(${vItem.start}px)`,
                    paddingBottom: '10px',
                  }}
                >
                  <NewsCard
                    cluster={cluster}
                    onSelectTicker={onSelectTicker}
                    onOpenArticle={setModalCluster}
                    highlighted={
                      highlightedArticleId === cluster.representativeArticle.id ||
                      highlightedArticleId === cluster.clusterId
                    }
                  />
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="space-y-2.5" role="feed" aria-label="News stories">
          {filteredClusters.map((cluster) => (
            <NewsCard
              key={cluster.clusterId}
              cluster={cluster}
              onSelectTicker={onSelectTicker}
              onOpenArticle={setModalCluster}
              highlighted={
                highlightedArticleId === cluster.representativeArticle.id ||
                highlightedArticleId === cluster.clusterId
              }
            />
          ))}
        </div>
      )}

      {/* Article Detail Modal / Drawer */}
      {modalCluster && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="article-modal-title"
          onClick={() => {
            setModalCluster(null);
            onClearHighlight?.();
          }}
        >
          <div
            className="max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-t-md border p-5 sm:rounded"
            style={{ ...SURFACE_CARD_STYLE, boxShadow: 'var(--shadow-overlay)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-start justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span
                  className="rounded-sm border px-2 py-0.5 font-semibold"
                  style={{ ...ELEVATED_CARD_STYLE, color: 'var(--accent)' }}
                >
                  {modalCluster.impactTag}
                </span>
                <span
                  className="text-xs"
                  style={{ color: 'var(--text-secondary)', ...TABULAR_STYLE }}
                >
                  {formatDateShort(modalCluster.latestPublishedAt)} ·{' '}
                  {formatRelativeSeconds(modalCluster.latestPublishedAt)}
                </span>
              </div>

              <button
                type="button"
                onClick={() => {
                  setModalCluster(null);
                  onClearHighlight?.();
                }}
                aria-label="Close article details"
                className="inline-flex min-h-[48px] min-w-[48px] md:min-h-[40px] md:min-w-[40px] items-center justify-center rounded border"
                style={ELEVATED_CARD_STYLE}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <h3
              id="article-modal-title"
              className="text-base font-bold leading-snug sm:text-lg"
            >
              {modalCluster.representativeArticle.title}
            </h3>

            <p
              className="mt-3 text-sm leading-relaxed"
              style={{ color: 'var(--text-secondary)' }}
            >
              {modalCluster.representativeArticle.snippet}
            </p>

            {/* Tickers */}
            {modalCluster.tickers.length > 0 && (
              <div className="mt-4 flex flex-wrap items-center gap-1.5">
                {modalCluster.tickers.map((sym) => (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => {
                      setModalCluster(null);
                      onSelectTicker?.(sym);
                    }}
                    className="rounded border px-2.5 py-1 text-xs font-mono font-semibold"
                    style={ELEVATED_CARD_STYLE}
                  >
                    {sym}
                  </button>
                ))}
              </div>
            )}

            {/* Credited Sources */}
            <div
              className="mt-4 rounded border p-3"
              style={ELEVATED_CARD_STYLE}
            >
              <div
                className="mb-2 text-xs font-semibold uppercase tracking-wide"
                style={{ color: 'var(--text-secondary)' }}
              >
                Credited Sources ({Math.max(modalCluster.sourcesCount, modalCluster.articles.length, 1)})
              </div>
              <ul className="space-y-2 text-xs">
                {(modalCluster.articles.length > 0
                  ? modalCluster.articles
                  : [modalCluster.representativeArticle]
                ).map((art) => (
                  <li
                    key={art.id}
                    className="flex flex-wrap items-center justify-between gap-2"
                  >
                    <a
                      href={art.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 font-medium hover:underline"
                      style={{ color: 'var(--accent)' }}
                    >
                      <Newspaper className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{art.source}</span>
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                    <span
                      style={{ color: 'var(--text-secondary)', ...TABULAR_STYLE }}
                    >
                      {formatRelativeSeconds(art.publishedAt)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="mt-4 flex justify-end gap-2">
              <a
                href={modalCluster.representativeArticle.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded px-4 py-2 text-xs font-semibold"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                <span>Open at {modalCluster.representativeArticle.source}</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

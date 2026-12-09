import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type {
  DataProvenance,
  ImpactTag,
  NewsCluster,
  NewsFeedProps,
  SentimentLabel,
} from '@meridian/shared';
import { ArrowUpCircle, ExternalLink, Filter, Newspaper } from 'lucide-react';
import {
  AppPillSegmentedControl,
  SurfaceTile,
  uxRadius,
  uxSurface,
} from '../../design-system';
import { GlassBadge, GlassButton, GlassSheet } from '../glass';
import {
  formatDateShort,
  formatProvenanceLabel,
  formatRelativeSeconds,
  safeExternalHref,
} from '../../lib/format';
import { TABULAR_STYLE } from '../charts/chartUtils';
import { NewsCard } from './NewsCard';

const IMPACT_TAGS: readonly ImpactTag[] = [
  'Earnings',
  'Executive',
  'Supply Chain',
  'Regulatory',
  'Legal',
  'M&A',
  'Macro',
  'Product',
  'Guidance',
  'Smart Money',
  'Anomaly',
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
  provenance?: DataProvenance;
  asOf?: string;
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
  provenance,
  asOf,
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
    estimateSize: () => 184,
    overscan: 6,
    initialRect: { width: 760, height: 800 },
  });

  const virtualItems = useVirtual ? virtualizer.getVirtualItems() : [];

  return (
    <section
      className="space-y-3"
      aria-label={
        activeSymbol ? `${activeSymbol} news feed` : 'Market news feed'
      }
    >
      {/* Filter Toolbar */}
      <SurfaceTile tier="card" border="hairline" tone="neutral" padding="sm">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
              <Filter
                className="h-3.5 w-3.5 text-[var(--accent)]"
                aria-hidden="true"
              />
              <span>Filters</span>
            </span>

            {provenance && provenance !== 'live' ? (
              <span
                className="text-xs font-medium text-[var(--warn-text)]"
                title={formatProvenanceLabel(provenance, asOf)}
              >
                {formatProvenanceLabel(provenance, asOf)}
              </span>
            ) : asOf ? (
              <span
                className="font-mono text-xs tabular-nums text-[var(--text-muted)]"
                style={TABULAR_STYLE}
                title={formatDateShort(asOf)}
              >
                Synced {formatRelativeSeconds(asOf)}
              </span>
            ) : null}
          </div>

          <div className="flex w-full min-w-0 flex-wrap items-center gap-2 text-xs sm:w-auto">
            <AppPillSegmentedControl<'all' | SentimentLabel>
              size="sm"
              ariaLabel="Filter by sentiment"
              className="no-scrollbar max-w-full overflow-x-auto"
              value={localSentiment}
              onChange={(s) => emitFilters({ sentiment: s })}
              options={[
                { value: 'all', label: 'All' },
                { value: 'bullish', label: 'Bullish' },
                { value: 'neutral', label: 'Neutral' },
                { value: 'bearish', label: 'Bearish' },
              ]}
            />

            <select
              aria-label="Filter by news source"
              value={localSource}
              onChange={(e) => emitFilters({ source: e.target.value })}
              className={`meridian-select h-9 min-w-0 max-w-full ${uxRadius('pill')} border border-[var(--border-outline)] bg-[var(--surface-input)] px-3 text-base md:text-xs`}
            >
              <option value="all">All Sources</option>
              {availableSources.map((src) => (
                <option key={src} value={src}>
                  {src}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by impact category"
              value={localImpactTag}
              onChange={(e) =>
                emitFilters({ impactTag: e.target.value as ImpactTag | 'all' })
              }
              className={`meridian-select h-9 min-w-0 max-w-full ${uxRadius('pill')} border border-[var(--border-outline)] bg-[var(--surface-input)] px-3 text-base md:text-xs`}
            >
              <option value="all">All Categories</option>
              {IMPACT_TAGS.map((tag) => (
                <option key={tag} value={tag}>
                  {tag}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by time window"
              value={localTimeWindow}
              onChange={(e) => emitFilters({ timeWindow: e.target.value })}
              className={`meridian-select h-9 min-w-0 max-w-full ${uxRadius('pill')} border border-[var(--border-outline)] bg-[var(--surface-input)] px-3 text-base md:text-xs`}
            >
              {TIME_WINDOWS.map((tw) => (
                <option key={tw.value} value={tw.value}>
                  {tw.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </SurfaceTile>

      {/* Sticky Non-Jumping "N new stories — Tap to load" Capsule */}
      {pendingNewCount > 0 && (
        <div className="pointer-events-none sticky top-2 z-20 flex justify-center">
          <GlassButton
            variant="primary"
            size="sm"
            onClick={() => onLoadPendingNew?.()}
            className="pointer-events-auto shadow-dock"
            leftIcon={<ArrowUpCircle className="h-4 w-4" aria-hidden="true" />}
          >
            {pendingNewCount} new {pendingNewCount === 1 ? 'story' : 'stories'}{' '}
            — Tap to load
          </GlassButton>
        </div>
      )}

      {/* Feed Content */}
      {isLoading && clusters.length === 0 ? (
        <div
          className="space-y-3"
          role="status"
          aria-label="Loading news stories"
        >
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className={`skeleton-shimmer h-32 ${uxRadius('nested')} p-4`}
            />
          ))}
        </div>
      ) : filteredClusters.length === 0 ? (
        <SurfaceTile
          tier="card"
          border="hairline"
          tone="neutral"
          padding="lg"
          className="text-center text-xs text-[var(--text-secondary)]"
        >
          No verified news stories match the selected filters.
        </SurfaceTile>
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
                    paddingBottom: '12px',
                  }}
                >
                  <NewsCard
                    cluster={cluster}
                    onSelectTicker={onSelectTicker}
                    onOpenArticle={setModalCluster}
                    highlighted={
                      highlightedArticleId ===
                        cluster.representativeArticle.id ||
                      highlightedArticleId === cluster.clusterId
                    }
                  />
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="space-y-3" role="feed" aria-label="News stories">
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

      {/* Article Detail Floating GlassSheet */}
      <GlassSheet
        isOpen={Boolean(modalCluster)}
        onClose={() => {
          setModalCluster(null);
          onClearHighlight?.();
        }}
        size="lg"
        title={modalCluster?.representativeArticle.title}
        subtitle={
          modalCluster
            ? `${modalCluster.impactTag} · ${formatDateShort(
                modalCluster.latestPublishedAt,
              )} (${formatRelativeSeconds(modalCluster.latestPublishedAt)})`
            : undefined
        }
        footer={
          modalCluster && safeExternalHref(modalCluster.representativeArticle.url) ? (
            <div className="flex justify-end">
              <a
                href={safeExternalHref(modalCluster.representativeArticle.url)}
                target="_blank"
                rel="noopener noreferrer"
                className={`inline-flex min-h-[40px] items-center gap-1.5 ${uxRadius('pill')} bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]`}
              >
                <span>Open at {modalCluster.representativeArticle.source}</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            </div>
          ) : undefined
        }
      >
        {modalCluster && (
          <div className="space-y-4">
            <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
              {modalCluster.representativeArticle.snippet}
            </p>

            {modalCluster.tickers.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {modalCluster.tickers.map((sym) => (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => {
                      setModalCluster(null);
                      onSelectTicker?.(sym);
                    }}
                    className={`coarse-hit-target ${uxSurface({ tier: 'nested', radius: 'pill', border: 'subtle', interactive: true })} px-3 py-1 font-mono text-xs font-semibold`}
                  >
                    {sym}
                  </button>
                ))}
                {(modalCluster.matchedEntities ?? []).map((ent) => (
                  <GlassBadge key={ent} variant="entity" value={ent} size="xs" />
                ))}
              </div>
            )}

            <SurfaceTile padding="sm">
              <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                Credited Sources (
                {Math.max(
                  modalCluster.sourcesCount,
                  modalCluster.articles.length,
                  1,
                )}
                )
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
                      href={safeExternalHref(art.url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 font-medium text-[var(--accent)] hover:underline"
                    >
                      <Newspaper className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{art.source}</span>
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                    <span
                      className="tabular-nums text-[var(--text-secondary)]"
                      style={TABULAR_STYLE}
                    >
                      {formatRelativeSeconds(art.publishedAt)}
                    </span>
                  </li>
                ))}
              </ul>
            </SurfaceTile>
          </div>
        )}
      </GlassSheet>
    </section>
  );
};

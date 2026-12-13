import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  useWindowVirtualizer,
  type VirtualItem,
} from '@tanstack/react-virtual';
import { ArrowUp, Newspaper, SlidersHorizontal } from 'lucide-react';
import {
  normalizeTickerSymbol,
  type VerificationTier,
  type VerifiedStoryCluster,
} from '@meridian/shared';
import { DegradedFeedPill } from '../../components/feed/DegradedFeedPill';
import { StoryCard } from '../../components/feed/StoryCard';
import { StoryDetailDrawer } from '../../components/feed/StoryDetailDrawer';
import { FeedSkeleton } from '../../components/layout/Skeletons';
import {
  AppPillButton,
  AppPillSegmentedControl,
  EmptyState,
  InlineError,
  type AppSegmentOption,
} from '../../design-system';
import {
  onRealtimeClusterVerified,
  useLiveQuotes,
} from '../../hooks/useLiveQuotes';
import { useStoryDrawer } from '../../hooks/useStoryDrawer';
import { useWatchlist } from '../../hooks/useWatchlist';
import { getVerifiedFeed } from '../../lib/api';

type FeedTierFilter = 'all' | VerificationTier;

const VIRTUAL_CACHE_KEY = 'meridian:feedVirtualCache';
const VIRTUALIZE_THRESHOLD = 20;
const SCROLL_BUFFER_THRESHOLD_PX = 120;

const TIER_OPTIONS: readonly AppSegmentOption<FeedTierFilter>[] = [
  { value: 'all', label: 'All' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'corroborated', label: 'Corroborated' },
  { value: 'single_source', label: 'Single Source' },
  { value: 'unverified_disputed', label: 'Unverified' },
];

function loadVirtualCache(): VirtualItem[] | undefined {
  try {
    if (typeof sessionStorage === 'undefined') return undefined;
    const raw = sessionStorage.getItem(VIRTUAL_CACHE_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return undefined;
    return parsed as VirtualItem[];
  } catch {
    return undefined;
  }
}

function saveVirtualCache(cache: VirtualItem[]): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.setItem(VIRTUAL_CACHE_KEY, JSON.stringify(cache.slice(0, 120)));
  } catch {
    // ignore sessionStorage quota or unavailable errors
  }
}

export const FeedPage: React.FC = () => {
  const [tierFilter, setTierFilter] = useState<FeedTierFilter>('all');
  const [onlyMyStocks, setOnlyMyStocks] = useState(false);
  const [realtimeClusters, setRealtimeClusters] = useState<
    VerifiedStoryCluster[]
  >([]);
  const [pendingUpdates, setPendingUpdates] = useState<VerifiedStoryCluster[]>(
    [],
  );

  const listContainerRef = useRef<HTMLDivElement>(null);
  const { storyId, openStory, closeStory } = useStoryDrawer();
  const { symbols: watchlistSymbols } = useWatchlist();
  const { feedCircuits: liveFeedCircuits } = useLiveQuotes({
    autoConnect: false,
  });

  const trackedSymbols = useMemo(
    () => new Set(watchlistSymbols.map((s) => normalizeTickerSymbol(s))),
    [watchlistSymbols],
  );

  const feedQuery = useQuery({
    queryKey: ['verified-feed', tierFilter],
    queryFn: () =>
      getVerifiedFeed({
        tier: tierFilter === 'all' ? undefined : tierFilter,
        limit: 80,
      }),
  });

  useEffect(() => {
    return onRealtimeClusterVerified((incoming) => {
      const scrollY =
        typeof window !== 'undefined' && typeof window.scrollY === 'number'
          ? window.scrollY
          : 0;

      if (scrollY > SCROLL_BUFFER_THRESHOLD_PX) {
        setPendingUpdates((prev) => {
          const filtered = prev.filter(
            (item) => item.clusterId !== incoming.clusterId,
          );
          return [incoming, ...filtered];
        });
      } else {
        setRealtimeClusters((prev) => {
          const filtered = prev.filter(
            (item) => item.clusterId !== incoming.clusterId,
          );
          return [incoming, ...filtered];
        });
      }
    });
  }, []);

  const handleFlushPending = useCallback(() => {
    setRealtimeClusters((prev) => {
      const seen = new Set(pendingUpdates.map((item) => item.clusterId));
      return [
        ...pendingUpdates,
        ...prev.filter((item) => !seen.has(item.clusterId)),
      ];
    });
    setPendingUpdates([]);
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [pendingUpdates]);

  const mergedStories = useMemo(() => {
    const queryItems = feedQuery.data?.items ?? [];
    const seen = new Set<string>();
    const combined: VerifiedStoryCluster[] = [];

    for (const item of realtimeClusters) {
      if (tierFilter !== 'all' && item.verificationTier !== tierFilter) {
        continue;
      }
      if (!seen.has(item.clusterId)) {
        seen.add(item.clusterId);
        combined.push(item);
      }
    }

    for (const item of queryItems) {
      if (!seen.has(item.clusterId)) {
        seen.add(item.clusterId);
        combined.push(item);
      }
    }

    if (!onlyMyStocks) {
      return combined;
    }

    return combined.filter((story) =>
      story.impacts.some((impact) =>
        trackedSymbols.has(normalizeTickerSymbol(impact.symbol)),
      ),
    );
  }, [
    feedQuery.data?.items,
    onlyMyStocks,
    realtimeClusters,
    tierFilter,
    trackedSymbols,
  ]);

  const selectedStory = useMemo(() => {
    if (!storyId) return null;
    return (
      mergedStories.find((item) => item.clusterId === storyId) ??
      pendingUpdates.find((item) => item.clusterId === storyId) ??
      null
    );
  }, [mergedStories, pendingUpdates, storyId]);

  const activeCircuits =
    liveFeedCircuits.length > 0
      ? liveFeedCircuits
      : (feedQuery.data?.circuits ?? []);

  const initialCache = useMemo(() => loadVirtualCache(), []);

  const virtualizer = useWindowVirtualizer({
    count: mergedStories.length,
    estimateSize: () => 220,
    overscan: 5,
    scrollMargin: listContainerRef.current?.offsetTop ?? 0,
    initialMeasurementsCache: initialCache,
  });

  const virtualItems = virtualizer.getVirtualItems();
  const shouldVirtualize =
    mergedStories.length > VIRTUALIZE_THRESHOLD && virtualItems.length > 0;

  useEffect(() => {
    if (!shouldVirtualize) return;
    if (virtualizer.measurementsCache.length > 0) {
      saveVirtualCache(virtualizer.measurementsCache);
    }
  }, [shouldVirtualize, virtualizer.measurementsCache]);

  const handleResetFilters = () => {
    setTierFilter('all');
    setOnlyMyStocks(false);
  };

  return (
    <div className="mx-auto w-full max-w-4xl space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
            Verified Feed
          </h1>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
            Primary-source verified market intelligence ranked by independent corroboration.
          </p>
        </div>

        <DegradedFeedPill circuits={activeCircuits} />
      </header>

      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <AppPillSegmentedControl<FeedTierFilter>
          options={TIER_OPTIONS}
          value={tierFilter}
          onChange={setTierFilter}
          size="sm"
          ariaLabel="Filter verified stories by verification tier"
          data-testid="feed-tier-filter"
        />

        <AppPillButton
          variant="subtle"
          size="sm"
          active={onlyMyStocks}
          leftIcon={<SlidersHorizontal className="h-3.5 w-3.5" />}
          onClick={() => setOnlyMyStocks((prev) => !prev)}
          data-testid="feed-my-stocks-toggle"
        >
          My Stocks
        </AppPillButton>
      </div>

      {pendingUpdates.length > 0 && (
        <div className="sticky top-3 z-20 flex justify-center">
          <AppPillButton
            variant="primary"
            size="sm"
            leftIcon={<ArrowUp className="h-3.5 w-3.5" />}
            onClick={handleFlushPending}
            data-testid="new-updates-pill"
          >
            {pendingUpdates.length === 1
              ? '1 new update'
              : `${pendingUpdates.length} new updates`}
          </AppPillButton>
        </div>
      )}

      {feedQuery.isLoading && mergedStories.length === 0 && <FeedSkeleton />}

      {feedQuery.isError && mergedStories.length === 0 && (
        <InlineError
          title="Could not load verified feed"
          message={
            feedQuery.error instanceof Error
              ? feedQuery.error.message
              : 'Unable to fetch verified stories right now.'
          }
          onRetry={() => void feedQuery.refetch()}
          retrying={feedQuery.isFetching}
        />
      )}

      {!feedQuery.isLoading &&
        !feedQuery.isError &&
        mergedStories.length === 0 && (
          <EmptyState
            icon={<Newspaper className="h-5 w-5" />}
            title={
              onlyMyStocks || tierFilter !== 'all'
                ? 'No matching verified stories'
                : 'No verified stories yet'
            }
            description={
              onlyMyStocks
                ? 'None of the current verified stories map directly to your tracked watchlist symbols.'
                : tierFilter !== 'all'
                  ? 'Try switching back to All verification tiers to inspect every incoming cluster.'
                  : 'Verified market stories will appear here automatically as primary filings and independent reports arrive.'
            }
            actionLabel={
              onlyMyStocks || tierFilter !== 'all' ? 'Reset Filters' : undefined
            }
            onAction={
              onlyMyStocks || tierFilter !== 'all'
                ? handleResetFilters
                : undefined
            }
            data-testid="feed-empty-state"
          />
        )}

      {mergedStories.length > 0 && (
        <div ref={listContainerRef}>
          {shouldVirtualize ? (
            <div
              style={{
                height: `${virtualizer.getTotalSize()}px`,
                position: 'relative',
                width: '100%',
              }}
            >
              {virtualItems.map((virtualRow) => {
                const story = mergedStories[virtualRow.index];
                if (!story) return null;
                return (
                  <div
                    key={story.clusterId}
                    data-index={virtualRow.index}
                    ref={virtualizer.measureElement}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      transform: `translateY(${
                        virtualRow.start - virtualizer.options.scrollMargin
                      }px)`,
                    }}
                    className="pb-3"
                  >
                    <StoryCard
                      story={story}
                      onOpenStory={openStory}
                      trackedSymbols={trackedSymbols}
                    />
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="space-y-3">
              {mergedStories.map((story) => (
                <StoryCard
                  key={story.clusterId}
                  story={story}
                  onOpenStory={openStory}
                  trackedSymbols={trackedSymbols}
                />
              ))}
            </div>
          )}
        </div>
      )}

      <StoryDetailDrawer
        storyId={storyId}
        initialStory={selectedStory}
        onClose={closeStory}
      />
    </div>
  );
};

FeedPage.displayName = 'FeedPage';

import React from 'react';
import { ArrowUpRight, Radar } from 'lucide-react';
import type { DataProvenance, NewsTriageRecord } from '@meridian/shared';
import { GlassBadge, GlassOrb } from '../glass';
import {
  AppPillButton,
  FlatDataCard,
  SurfaceTile,
  cn,
  uxFocusRing,
  uxMotion,
  uxRadius,
} from '../../design-system';
import { formatRelativeSeconds, safeExternalHref } from '../../lib/format';

export interface HomeLiveNewsCardProps {
  items: readonly NewsTriageRecord[];
  provenance: DataProvenance;
  onViewAllNews: () => void;
  onSelectTicker: (symbol: string) => void;
  maxItems?: number;
  className?: string;
}

export const HomeLiveNewsCard: React.FC<HomeLiveNewsCardProps> = ({
  items,
  provenance,
  onViewAllNews,
  onSelectTicker,
  maxItems = 2,
  className = '',
}) => {
  const clampedLimit = Math.max(1, Math.min(6, Math.round(maxItems)));
  const visibleItems = items.slice(0, clampedLimit);

  return (
    <FlatDataCard
      className={className}
      data-testid="overview-live-news-card"
      header={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Radar className="h-4 w-4 text-accent" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-primary">Live News</h2>
            {provenance !== 'live' && (
              <GlassBadge size="xs" variant="provenance" value={provenance} />
            )}
          </div>
          <AppPillButton
            size="xs"
            variant="subtle"
            rightIcon={<ArrowUpRight className="h-3.5 w-3.5" />}
            onClick={onViewAllNews}
          >
            View All News
          </AppPillButton>
        </div>
      }
    >
      {visibleItems.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-8 text-center">
          <GlassOrb
            size="md"
            tone="accent"
            pulseBead="gain"
            label="24/7"
            sublabel="Live"
          />
          <p className="mt-3 text-xs font-medium text-primary">
            Watching headlines and company announcements around the clock.
          </p>
          <p className="mt-1 text-xs text-secondary">
            The latest market stories appear here as soon as they break.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5" data-testid="overview-live-news-list">
          {visibleItems.map((item) => {
            const isPending = item.analysisStatus === 'pending';
            const primaryTicker = item.affectedTickers[0];

            return (
              <SurfaceTile
                key={item.id}
                as="article"
                padding="sm"
                data-testid={`overview-triage-card-${item.id}`}
                className="transition-colors hover:border-[var(--border-strong)]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {isPending ? (
                      <div
                        className={cn(
                          'inline-flex items-center gap-2 bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-medium text-accent',
                          uxRadius('pill'),
                        )}
                      >
                        <GlassOrb
                          size="xs"
                          sizePx={20}
                          loading
                          loadingLabel="Analyzing story..."
                        />
                        <span>Analyzing with Gemini...</span>
                      </div>
                    ) : (
                      <GlassBadge
                        size="xs"
                        variant="severity"
                        value={item.severity}
                      />
                    )}

                    {primaryTicker && (
                      <button
                        type="button"
                        onClick={() => onSelectTicker(primaryTicker)}
                        className={cn(
                          'coarse-hit-target border border-[var(--hairline-border)] bg-[var(--surface-elevated)] px-2.5 py-0.5 font-mono text-xs font-bold text-accent hover:border-[var(--accent)]',
                          uxRadius('pill'),
                          uxMotion('micro'),
                          uxFocusRing(),
                        )}
                      >
                        {primaryTicker}
                      </button>
                    )}
                  </div>

                  <span className="tabular-nums font-mono text-xs text-muted">
                    {item.source} · {formatRelativeSeconds(item.createdAt)}
                  </span>
                </div>

                <a
                  href={safeExternalHref(item.url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cn(
                    'mt-2 block text-sm font-semibold text-primary hover:text-accent',
                    uxFocusRing(),
                  )}
                >
                  {item.headline}
                </a>

                {item.whyItMatters && (
                  <p className="mt-1 text-xs leading-relaxed text-secondary">
                    {item.whyItMatters}
                  </p>
                )}
              </SurfaceTile>
            );
          })}
        </div>
      )}
    </FlatDataCard>
  );
};

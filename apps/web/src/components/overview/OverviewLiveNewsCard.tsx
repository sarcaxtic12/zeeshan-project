import React from 'react';
import { ArrowUpRight, Radar } from 'lucide-react';
import type { DataProvenance, NewsTriageRecord } from '@meridian/shared';
import { GlassBadge, GlassButton, GlassOrb, GlassVessel } from '../glass';
import { formatRelativeSeconds } from '../../lib/format';

export interface OverviewLiveNewsCardProps {
  items: readonly NewsTriageRecord[];
  provenance: DataProvenance;
  onViewAllNews: () => void;
  onSelectTicker: (symbol: string) => void;
  className?: string;
}

export const OverviewLiveNewsCard: React.FC<OverviewLiveNewsCardProps> = ({
  items,
  provenance,
  onViewAllNews,
  onSelectTicker,
  className = '',
}) => {
  const visibleItems = items.slice(0, 2);

  return (
    <GlassVessel
      className={className}
      readingWell
      header={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Radar className="h-4 w-4 text-accent" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-primary">Live News</h2>
            <GlassBadge size="xs" variant="provenance" value={provenance} />
          </div>
          <GlassButton
            size="xs"
            variant="subtle"
            rightIcon={<ArrowUpRight className="h-3.5 w-3.5" />}
            onClick={onViewAllNews}
          >
            View All News
          </GlassButton>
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
            return (
              <div
                key={item.id}
                data-testid={`overview-triage-card-${item.id}`}
                className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-low)] p-3.5 transition-colors hover:border-[var(--border-strong)]"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {isPending ? (
                        <div className="inline-flex items-center gap-2 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-medium text-accent">
                          <GlassOrb
                            size="xs"
                            sizePx={22}
                            loading
                            loadingLabel="Analyzing story..."
                          />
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
                          {item.surpriseFactor &&
                            item.surpriseFactor !== 'unknown' && (
                              <GlassBadge
                                size="xs"
                                variant="surprise"
                                value={item.surpriseFactor}
                              />
                            )}
                        </>
                      )}

                      {item.affectedTickers.map((sym) => (
                        <button
                          key={sym}
                          type="button"
                          onClick={() => onSelectTicker(sym)}
                          className="coarse-hit-target rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2.5 py-0.5 font-mono text-xs font-bold text-accent hover:border-[var(--accent)]"
                        >
                          {sym}
                        </button>
                      ))}

                      {item.matchedEntities.slice(0, 2).map((entity) => (
                        <GlassBadge
                          key={entity}
                          size="xs"
                          variant="entity"
                          value={entity}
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

                  <div className="flex shrink-0 items-center justify-between gap-2 font-mono text-xs text-muted sm:block sm:text-right">
                    <div>{item.source}</div>
                    <div className="sm:mt-0.5">
                      {formatRelativeSeconds(item.createdAt)}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </GlassVessel>
  );
};

import React, { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import type {
  ClusterSourceChip,
  ExtractionStatus,
  SourceTier,
} from '@meridian/shared';
import {
  AppStatusBadge,
  SurfaceTile,
  cn,
  uxFocusRing,
  uxMotion,
  uxRadius,
} from '../../design-system';
import { formatLocalTimeShort, safeExternalHref } from '../../lib/format';

export interface SourceChipsRowProps {
  sources: ClusterSourceChip[];
  maxVisible?: number;
  className?: string;
}

const SOURCE_TIER_LABELS: Record<SourceTier, string> = {
  PRIMARY_REGULATORY: 'Primary Regulatory',
  ISSUER_WIRE: 'Issuer Wire',
  EDITORIAL_T1: 'Tier 1 Editorial',
  EDITORIAL_T2: 'Tier 2 Editorial',
  SECONDARY_TRADE: 'Secondary Trade',
  UNVERIFIED_SOCIAL: 'Unverified Social',
};

function getUnavailablePassageNote(status: ExtractionStatus): string {
  switch (status) {
    case 'PAYWALL_STUB':
      return 'Verbatim passage unavailable — publisher paywall limited full-text inspection.';
    case 'BLOCKED_ROBOTS':
      return 'Verbatim passage unavailable — site policy restricts automated extraction.';
    case 'RSS_ONLY':
      return 'Verbatim passage unavailable — only syndicated feed metadata was accessible.';
    case 'FETCH_ERROR':
      return 'Verbatim passage unavailable — source could not be retrieved during inspection.';
    default:
      return 'No verbatim passage excerpt recorded for this source.';
  }
}

export const SourceChipsRow: React.FC<SourceChipsRowProps> = ({
  sources,
  maxVisible,
  className,
}) => {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  if (!sources || sources.length === 0) {
    return null;
  }

  const shouldTruncate =
    typeof maxVisible === 'number' &&
    maxVisible > 0 &&
    !showAll &&
    sources.length > maxVisible;

  const visibleSources = shouldTruncate
    ? sources.slice(0, maxVisible)
    : sources;
  const hiddenCount = sources.length - visibleSources.length;

  const selectedSource =
    sources.find((s) => `${s.sourceId}:${s.articleId}` === selectedKey) ?? null;

  const selectedHref = selectedSource
    ? safeExternalHref(selectedSource.url)
    : undefined;

  return (
    <div className={cn('space-y-2', className)}>
      <div className="flex flex-wrap items-center gap-1.5">
        {visibleSources.map((source) => {
          const key = `${source.sourceId}:${source.articleId}`;
          const isSelected = key === selectedKey;
          const shortTime = formatLocalTimeShort(source.publishedAt);
          const chipLabel =
            shortTime !== '—'
              ? `${source.sourceName} · ${shortTime} ↗`
              : `${source.sourceName} ↗`;

          return (
            <button
              key={key}
              type="button"
              aria-expanded={isSelected}
              onClick={(e) => {
                e.stopPropagation();
                setSelectedKey((prev) => (prev === key ? null : key));
              }}
              className={cn(
                'inline-flex items-center gap-1 border px-2.5 py-1 text-xs font-medium leading-none tabular-nums whitespace-nowrap',
                uxRadius('pill'),
                uxMotion('micro'),
                uxFocusRing(),
                isSelected
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--hairline-border)] bg-[var(--surface-low)] text-[var(--text-secondary)] pill-hover-surface hover:text-[var(--text-primary)]',
              )}
            >
              <span>{chipLabel}</span>
            </button>
          );
        })}

        {hiddenCount > 0 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setShowAll(true);
            }}
            className={cn(
              'inline-flex items-center border border-[var(--hairline-border)] bg-[var(--surface-default)] px-2.5 py-1 text-xs font-medium leading-none text-[var(--text-muted)] pill-hover-surface hover:text-[var(--text-primary)]',
              uxRadius('pill'),
              uxMotion('micro'),
              uxFocusRing(),
            )}
          >
            {`+${hiddenCount} more`}
          </button>
        )}
      </div>

      {selectedSource && (
        <SurfaceTile
          tier="nested"
          padding="sm"
          className="space-y-2"
          data-testid="source-quote-preview"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <span className="text-xs font-semibold text-[var(--text-primary)]">
                {selectedSource.sourceName}
              </span>
              <span className="text-xs text-[var(--text-muted)]">
                {selectedSource.domain}
              </span>
              <AppStatusBadge size="xs" tone="neutral">
                {SOURCE_TIER_LABELS[selectedSource.tier]}
              </AppStatusBadge>
              <AppStatusBadge
                size="xs"
                tone={
                  selectedSource.extractionStatus === 'FULL_TEXT'
                    ? 'neutral'
                    : 'warn'
                }
              >
                {selectedSource.extractionStatus}
              </AppStatusBadge>
            </div>

            {selectedHref && (
              <a
                href={selectedHref}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                className={cn(
                  'inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent)] hover:underline',
                  uxFocusRing(),
                )}
              >
                <span>Open original ↗</span>
                <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
              </a>
            )}
          </div>

          {selectedSource.verbatimPassage ? (
            <blockquote className="border-s-2 border-[var(--border-strong)] ps-3 text-xs leading-relaxed text-[var(--text-secondary)]">
              {selectedSource.verbatimPassage}
            </blockquote>
          ) : (
            <p className="text-xs italic text-[var(--text-muted)]">
              {getUnavailablePassageNote(selectedSource.extractionStatus)}
            </p>
          )}
        </SurfaceTile>
      )}
    </div>
  );
};

SourceChipsRow.displayName = 'SourceChipsRow';

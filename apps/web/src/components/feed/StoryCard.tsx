import React, { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Share2 } from 'lucide-react';
import {
  normalizeTickerSymbol,
  type ExposureImpactCard,
  type TimingState,
  type VerifiedStoryCluster,
} from '@meridian/shared';
import {
  AppPillButton,
  AppStatusBadge,
  SurfaceTile,
  cn,
  showSnackbar,
  uxFocusRing,
  uxMotion,
  uxRadius,
} from '../../design-system';
import { formatRelativeSeconds } from '../../lib/format';
import { shareContent } from '../../lib/share';
import { stockDetailPath } from '../../routes';
import { SourceChipsRow } from './SourceChipsRow';
import { VerificationBadge } from './VerificationBadge';

export interface StoryCardProps {
  story: VerifiedStoryCluster;
  onOpenStory: (clusterId: string) => void;
  trackedSymbols?: ReadonlySet<string>;
}

const TIMING_SHORT_LABELS: Record<TimingState, string> = {
  HALTED_PENDING_NEWS: 'Halted',
  MARKET_CLOSED_PENDING_OPEN: 'Pending Open',
  UNVERIFIED_RUMOR_OVERREACTION: 'Rumor Move',
  EARLY_UNPRICED: 'Early Unpriced',
  ACTIVELY_REACTING: 'Actively Reacting',
  LIKELY_PRICED_IN: 'Likely Priced In',
  NO_MATERIAL_REACTION_OR_PRICED_PRIOR: 'Muted Reaction',
};

function formatImpactPillLabel(impact: ExposureImpactCard): string {
  if (impact.hopCount === 0) {
    return `${impact.symbol} · ${TIMING_SHORT_LABELS[impact.timingState]}`;
  }
  return `${impact.symbol} · ${impact.hopCount}-hop`;
}

export const StoryCard: React.FC<StoryCardProps> = ({
  story,
  onOpenStory,
  trackedSymbols,
}) => {
  const navigate = useNavigate();

  const sortedImpacts = useMemo(() => {
    if (!story.impacts || story.impacts.length === 0) return [];
    const copy = [...story.impacts];
    copy.sort((a, b) => {
      const aTracked = trackedSymbols?.has(normalizeTickerSymbol(a.symbol))
        ? 1
        : 0;
      const bTracked = trackedSymbols?.has(normalizeTickerSymbol(b.symbol))
        ? 1
        : 0;
      if (aTracked !== bTracked) return bTracked - aTracked;
      if (a.hopCount !== b.hopCount) return a.hopCount - b.hopCount;
      return b.exposureScore - a.exposureScore;
    });
    return copy.slice(0, 4);
  }, [story.impacts, trackedSymbols]);

  const summaryText = useMemo(() => {
    const confirmed = story.confirmedFacts[0]?.statement?.trim();
    if (confirmed) return confirmed;
    const unverified =
      story.unverifiedOrSpeculativeClaims[0]?.statement?.trim();
    if (unverified) return `Unverified claim: ${unverified}`;
    return story.calmActionFraming;
  }, [
    story.calmActionFraming,
    story.confirmedFacts,
    story.unverifiedOrSpeculativeClaims,
  ]);

  const handleShare = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const origin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : '';
    const url = `${origin}/?story=${encodeURIComponent(story.clusterId)}`;
    void shareContent({ title: story.headline, url }).then((result) => {
      if (result.method === 'clipboard') {
        showSnackbar({
          message: 'Story link copied to clipboard',
          tone: 'neutral',
        });
      }
    });
  };

  return (
    <SurfaceTile
      as="article"
      tier="card"
      padding="md"
      data-testid="story-card"
      className="space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <VerificationBadge
            tier={story.verificationTier}
            roundedScore={story.roundedScore}
            size="xs"
          />
          {story.paywallLimited && (
            <AppStatusBadge size="xs" tone="warn">
              Paywall-Limited Inspection
            </AppStatusBadge>
          )}
          <AppStatusBadge
            size="xs"
            tone="quiet"
            data-testid="ai-disclosure-badge"
          >
            {story.aiDisclosure === 'ai_synthesized'
              ? 'AI Summary'
              : 'Direct Extractive'}
          </AppStatusBadge>
        </div>

        <div className="flex items-center gap-1.5">
          <time
            dateTime={story.lastSeenAt}
            className="text-xs text-[var(--text-muted)] tabular-nums"
          >
            {formatRelativeSeconds(story.lastSeenAt)}
          </time>
          <AppPillButton
            variant="ghost"
            size="xs"
            aria-label={`Share ${story.headline}`}
            leftIcon={<Share2 className="h-3.5 w-3.5" />}
            onClick={handleShare}
          >
            Share
          </AppPillButton>
        </div>
      </div>

      <SourceChipsRow sources={story.sources} maxVisible={4} />

      <div className="space-y-1.5">
        <h3 className="text-base font-semibold leading-snug tracking-tight text-[var(--text-primary)]">
          <button
            type="button"
            onClick={() => onOpenStory(story.clusterId)}
            className={cn(
              'text-start hover:text-[var(--accent)]',
              uxMotion('fast'),
              uxFocusRing(),
            )}
          >
            {story.headline}
          </button>
        </h3>
        {summaryText && (
          <p className="line-clamp-2 text-sm leading-relaxed text-[var(--text-secondary)]">
            {summaryText}
          </p>
        )}
      </div>

      {sortedImpacts.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {sortedImpacts.map((impact) => {
            const isTracked = Boolean(
              trackedSymbols?.has(normalizeTickerSymbol(impact.symbol)),
            );
            return (
              <button
                key={impact.symbol}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  navigate(stockDetailPath(impact.symbol));
                }}
                className={cn(
                  'inline-flex items-center gap-1 border px-2.5 py-1 text-xs font-semibold leading-none tabular-nums whitespace-nowrap',
                  uxRadius('pill'),
                  uxMotion('micro'),
                  uxFocusRing(),
                  isTracked
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--hairline-border)] bg-[var(--surface-low)] text-[var(--text-secondary)] pill-hover-surface hover:text-[var(--text-primary)]',
                )}
              >
                {formatImpactPillLabel(impact)}
              </button>
            );
          })}
        </div>
      )}
    </SurfaceTile>
  );
};

StoryCard.displayName = 'StoryCard';

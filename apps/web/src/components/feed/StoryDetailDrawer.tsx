import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink, Share2 } from 'lucide-react';
import type {
  MarketSessionState,
  SourceTier,
  TimingState,
  VerificationAuditContribution,
  VerifiedStoryCluster,
} from '@meridian/shared';
import {
  AppPillButton,
  AppSheet,
  AppStatusBadge,
  InlineError,
  SurfaceTile,
  cn,
  showSnackbar,
  uxFocusRing,
  uxMotion,
  uxRadius,
} from '../../design-system';
import { getVerifiedCluster } from '../../lib/api';
import {
  formatCurrency,
  formatRelativeSeconds,
  formatSignedPercent,
  safeExternalHref,
} from '../../lib/format';
import { shareContent } from '../../lib/share';
import { stockDetailPath } from '../../routes';
import { SkeletonBlock } from '../layout/Skeletons';
import { SourceChipsRow } from './SourceChipsRow';
import { VerificationBadge } from './VerificationBadge';

export interface StoryDetailDrawerProps {
  storyId: string | null;
  initialStory?: VerifiedStoryCluster | null;
  onClose: () => void;
}

const SOURCE_TIER_LABELS: Record<SourceTier, string> = {
  PRIMARY_REGULATORY: 'Primary Regulatory',
  ISSUER_WIRE: 'Issuer Wire',
  EDITORIAL_T1: 'Tier 1 Editorial',
  EDITORIAL_T2: 'Tier 2 Editorial',
  SECONDARY_TRADE: 'Secondary Trade',
  UNVERIFIED_SOCIAL: 'Unverified Social',
};

const INDEPENDENCE_NOTE_LABELS: Record<
  VerificationAuditContribution['independenceNote'],
  string
> = {
  INDEPENDENT_FULLTEXT: 'Independent full text',
  PAYWALL_STUB_FIRST: 'First paywall stub',
  PAYWALL_STUB_FOLLOWUP: 'Follow-up paywall stub',
  SECONDARY_ATTRIBUTION: 'Secondary attribution',
  CIRCULAR_OR_RUMOR_ECHO: 'Circular / rumor echo',
  SYNDICATION_COLLAPSED: 'Syndication collapsed',
};

const SESSION_LABELS: Record<MarketSessionState, string> = {
  RTH: 'Regular Hours',
  PRE_MARKET: 'Pre-Market',
  AFTER_HOURS: 'After Hours',
  OVERNIGHT_23_5: 'Overnight',
  CLOSED: 'Market Closed',
};

const TIMING_LABELS: Record<TimingState, string> = {
  HALTED_PENDING_NEWS: 'Halted Pending News',
  MARKET_CLOSED_PENDING_OPEN: 'Closed — Pending Open',
  UNVERIFIED_RUMOR_OVERREACTION: 'Unverified Rumor Move',
  EARLY_UNPRICED: 'Early / Unpriced',
  ACTIVELY_REACTING: 'Actively Reacting',
  LIKELY_PRICED_IN: 'Likely Priced In',
  NO_MATERIAL_REACTION_OR_PRICED_PRIOR: 'Muted / Priced Prior',
};

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState<boolean>(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return true;
    }
    return window.matchMedia('(min-width: 1024px)').matches;
  });

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return;
    }
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => {
      mq.removeEventListener('change', onChange);
    };
  }, []);

  return isDesktop;
}

export const StoryDetailDrawer: React.FC<StoryDetailDrawerProps> = ({
  storyId,
  initialStory,
  onClose,
}) => {
  const navigate = useNavigate();
  const isDesktop = useIsDesktop();

  const clusterQuery = useQuery({
    queryKey: ['verified-cluster', storyId],
    queryFn: () => getVerifiedCluster(storyId!),
    enabled: Boolean(storyId && !initialStory),
  });

  const story: VerifiedStoryCluster | null =
    initialStory ?? clusterQuery.data?.cluster ?? null;

  const handleShare = () => {
    if (!story) return;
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

  const hasPenalties = story
    ? story.audit.penalties.circularLoop !== 0 ||
      story.audit.penalties.anonymousOnly !== 0 ||
      story.audit.penalties.promoOrLawfirmWire !== 0
    : false;

  return (
    <AppSheet
      isOpen={Boolean(storyId)}
      onClose={onClose}
      placement={isDesktop ? 'right' : 'bottom'}
      size="lg"
      title={story?.headline ?? 'Story Verification'}
    >
      {!story && clusterQuery.isLoading && (
        <div role="status" className="space-y-4">
          <span className="sr-only">Loading story verification details</span>
          <div className="flex items-center gap-2" aria-hidden="true">
            <SkeletonBlock className="h-6 w-32" />
            <SkeletonBlock className="h-6 w-24" />
          </div>
          <SkeletonBlock radius="nested" className="h-28 w-full" />
          <SkeletonBlock radius="nested" className="h-36 w-full" />
        </div>
      )}

      {!story && clusterQuery.isError && (
        <InlineError
          title="Could not load story verification"
          message={
            clusterQuery.error instanceof Error
              ? clusterQuery.error.message
              : 'Unable to retrieve verification details.'
          }
          onRetry={() => void clusterQuery.refetch()}
        />
      )}

      {story && (
        <div className="space-y-5">
          {/* Top Verification Header */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <VerificationBadge
                tier={story.verificationTier}
                roundedScore={story.roundedScore}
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

            <div className="flex items-center gap-2">
              <time
                dateTime={story.lastSeenAt}
                className="text-xs text-[var(--text-muted)] tabular-nums"
              >
                {formatRelativeSeconds(story.lastSeenAt)}
              </time>
              <AppPillButton
                variant="subtle"
                size="xs"
                leftIcon={<Share2 className="h-3.5 w-3.5" />}
                onClick={handleShare}
              >
                Share
              </AppPillButton>
            </div>
          </div>

          {/* Confirmed Facts vs Unverified / Speculative Claims */}
          <div className="grid grid-cols-1 gap-3">
            <SurfaceTile as="section" tier="nested" padding="md" className="space-y-2.5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Confirmed Facts
              </h3>
              {story.confirmedFacts.length > 0 ? (
                <ul className="space-y-2">
                  {story.confirmedFacts.map((fact, idx) => (
                    <li
                      key={idx}
                      className="text-sm leading-relaxed text-[var(--text-primary)]"
                    >
                      <span>{fact.statement}</span>
                      {fact.sourceIds.length > 0 && (
                        <span className="ms-1.5 inline-flex flex-wrap items-center gap-1 align-middle">
                          {fact.sourceIds.map((srcId) => (
                            <span
                              key={srcId}
                              className={cn(
                                'inline-flex items-center border border-[var(--hairline-border)] bg-[var(--surface-default)] px-1.5 py-0.5 text-xs font-semibold leading-none text-[var(--text-secondary)] tabular-nums',
                                uxRadius('badge'),
                              )}
                            >
                              {`[${srcId}]`}
                            </span>
                          ))}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-[var(--text-muted)]">
                  No independently confirmed facts recorded yet for this cluster.
                </p>
              )}
            </SurfaceTile>

            <SurfaceTile as="section" tier="nested" padding="md" className="space-y-2.5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Unverified / Speculative Claims
              </h3>
              {story.unverifiedOrSpeculativeClaims.length > 0 ? (
                <ul className="space-y-2.5">
                  {story.unverifiedOrSpeculativeClaims.map((claim, idx) => (
                    <li key={idx} className="space-y-1">
                      <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
                        <span>{claim.statement}</span>
                        {claim.sourceIds.length > 0 && (
                          <span className="ms-1.5 inline-flex flex-wrap items-center gap-1 align-middle">
                            {claim.sourceIds.map((srcId) => (
                              <span
                                key={srcId}
                                className={cn(
                                  'inline-flex items-center border border-[var(--hairline-border)] bg-[var(--surface-default)] px-1.5 py-0.5 text-xs font-semibold leading-none text-[var(--text-muted)] tabular-nums',
                                  uxRadius('badge'),
                                )}
                              >
                                {`[${srcId}]`}
                              </span>
                            ))}
                          </span>
                        )}
                      </p>
                      {claim.forceDemotedReason && (
                        <p className="text-xs text-[var(--warn-text)]">
                          {`Demoted: ${claim.forceDemotedReason}`}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-[var(--text-muted)]">
                  No unverified or speculative claims recorded.
                </p>
              )}
            </SurfaceTile>
          </div>

          {/* Verification Nutrition Label */}
          <SurfaceTile as="section" tier="nested" padding="md" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Verification Nutrition Label
              </h3>
              <span className="text-xs font-semibold tabular-nums text-[var(--text-primary)]">
                {`Final ${story.audit.finalScore.toFixed(1)}/10 · Raw ${story.audit.rawScore.toFixed(1)}`}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              <div className={cn('border border-[var(--hairline-border)] bg-[var(--surface-default)] px-2.5 py-2', uxRadius('nested'))}>
                <p className="text-xs text-[var(--text-muted)]">Base</p>
                <p className="mt-0.5 text-sm font-semibold tabular-nums text-[var(--text-primary)]">
                  {`+${story.audit.basePoints.toFixed(1)}`}
                </p>
              </div>
              <div className={cn('border border-[var(--hairline-border)] bg-[var(--surface-default)] px-2.5 py-2', uxRadius('nested'))}>
                <p className="text-xs text-[var(--text-muted)]">Regulatory</p>
                <p className="mt-0.5 text-sm font-semibold tabular-nums text-[var(--text-primary)]">
                  {`+${story.audit.regulatoryPoints.toFixed(1)}`}
                </p>
              </div>
              <div className={cn('border border-[var(--hairline-border)] bg-[var(--surface-default)] px-2.5 py-2', uxRadius('nested'))}>
                <p className="text-xs text-[var(--text-muted)]">Issuer Wire</p>
                <p className="mt-0.5 text-sm font-semibold tabular-nums text-[var(--text-primary)]">
                  {`+${story.audit.wirePoints.toFixed(1)}`}
                </p>
              </div>
              <div className={cn('border border-[var(--hairline-border)] bg-[var(--surface-default)] px-2.5 py-2', uxRadius('nested'))}>
                <p className="text-xs text-[var(--text-muted)]">Editorial</p>
                <p className="mt-0.5 text-sm font-semibold tabular-nums text-[var(--text-primary)]">
                  {`+${story.audit.independentEditorialPoints.toFixed(1)}`}
                </p>
              </div>
              <div className={cn('border border-[var(--hairline-border)] bg-[var(--surface-default)] px-2.5 py-2', uxRadius('nested'))}>
                <p className="text-xs text-[var(--text-muted)]">Secondary</p>
                <p className="mt-0.5 text-sm font-semibold tabular-nums text-[var(--text-primary)]">
                  {`+${story.audit.secondaryPoints.toFixed(1)}`}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[var(--text-secondary)]">
              <span className="tabular-nums">
                {`Independent sources: ${story.audit.independentCount}`}
              </span>
              <span className="tabular-nums">
                {`Syndication collapsed: ${story.audit.syndicationCollapsedCount}`}
              </span>
            </div>

            {hasPenalties && (
              <div className="flex flex-wrap items-center gap-1.5">
                {story.audit.penalties.circularLoop !== 0 && (
                  <AppStatusBadge size="xs" tone="warn">
                    {`Circular loop: ${story.audit.penalties.circularLoop.toFixed(1)}`}
                  </AppStatusBadge>
                )}
                {story.audit.penalties.anonymousOnly !== 0 && (
                  <AppStatusBadge size="xs" tone="warn">
                    {`Anonymous only: ${story.audit.penalties.anonymousOnly.toFixed(1)}`}
                  </AppStatusBadge>
                )}
                {story.audit.penalties.promoOrLawfirmWire !== 0 && (
                  <AppStatusBadge size="xs" tone="warn">
                    {`Promo / law firm wire: ${story.audit.penalties.promoOrLawfirmWire.toFixed(1)}`}
                  </AppStatusBadge>
                )}
              </div>
            )}

            {story.audit.appliedCaps.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-medium text-[var(--text-muted)]">
                  Applied caps:
                </span>
                {story.audit.appliedCaps.map((cap) => (
                  <AppStatusBadge key={cap} size="xs" tone="neutral">
                    {cap}
                  </AppStatusBadge>
                ))}
              </div>
            )}

            {story.audit.contributions.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-start text-xs">
                  <thead>
                    <tr className="border-b border-[var(--hairline-border)] text-[var(--text-muted)]">
                      <th className="py-1.5 pe-3 text-start font-medium">Source</th>
                      <th className="py-1.5 pe-3 text-start font-medium">Tier</th>
                      <th className="py-1.5 pe-3 text-end font-medium">Alpha</th>
                      <th className="py-1.5 pe-3 text-end font-medium">Points</th>
                      <th className="py-1.5 text-start font-medium">Independence</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {story.audit.contributions.map((row) => (
                      <tr key={row.articleId} className="text-[var(--text-secondary)]">
                        <td className="py-1.5 pe-3 font-medium text-[var(--text-primary)]">
                          {row.sourceName}
                        </td>
                        <td className="py-1.5 pe-3 whitespace-nowrap">
                          {SOURCE_TIER_LABELS[row.tier]}
                        </td>
                        <td className="py-1.5 pe-3 text-end tabular-nums">
                          {row.alpha.toFixed(2)}
                        </td>
                        <td className="py-1.5 pe-3 text-end font-semibold tabular-nums text-[var(--text-primary)]">
                          {row.pointsAdded >= 0
                            ? `+${row.pointsAdded.toFixed(2)}`
                            : row.pointsAdded.toFixed(2)}
                        </td>
                        <td className="py-1.5 whitespace-nowrap">
                          {INDEPENDENCE_NOTE_LABELS[row.independenceNote]}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SurfaceTile>

          {/* Sources & Verbatim Passages */}
          <section className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              Sources & Verbatim Passages
            </h3>
            <SourceChipsRow sources={story.sources} />
            <div className="space-y-2">
              {story.sources.map((source) => {
                const href = safeExternalHref(source.url);
                return (
                  <SurfaceTile
                    key={`${source.sourceId}:${source.articleId}`}
                    tier="nested"
                    padding="sm"
                    className="space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-semibold text-[var(--text-primary)]">
                          {`[${source.sourceId}] ${source.sourceName}`}
                        </span>
                        <span className="text-xs text-[var(--text-muted)]">
                          {source.domain}
                        </span>
                        <AppStatusBadge
                          size="xs"
                          tone={
                            source.extractionStatus === 'FULL_TEXT'
                              ? 'neutral'
                              : 'warn'
                          }
                        >
                          {source.extractionStatus}
                        </AppStatusBadge>
                      </div>

                      {href && (
                        <a
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={cn(
                            'inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent)] hover:underline',
                            uxFocusRing(),
                          )}
                        >
                          <span>Open original ↗</span>
                          <ExternalLink
                            className="h-3 w-3 shrink-0"
                            aria-hidden="true"
                          />
                        </a>
                      )}
                    </div>
                    {source.verbatimPassage ? (
                      <blockquote className="border-s-2 border-[var(--border-strong)] ps-3 text-xs leading-relaxed text-[var(--text-secondary)]">
                        {source.verbatimPassage}
                      </blockquote>
                    ) : (
                      <p className="text-xs italic text-[var(--text-muted)]">
                        Verbatim passage unavailable for this source.
                      </p>
                    )}
                  </SurfaceTile>
                );
              })}
            </div>
          </section>

          {/* Market Exposure & Timing */}
          <section className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              Market Exposure & Timing
            </h3>

            {story.calmActionFraming && (
              <SurfaceTile tier="well" padding="sm">
                <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                  {story.calmActionFraming}
                </p>
              </SurfaceTile>
            )}

            {story.impacts.length > 0 ? (
              <div className="space-y-2">
                {story.impacts.map((impact) => (
                  <SurfaceTile
                    key={impact.symbol}
                    tier="nested"
                    padding="sm"
                    className="space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            navigate(stockDetailPath(impact.symbol));
                          }}
                          className={cn(
                            'border border-[var(--accent)] bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-bold text-[var(--accent)] hover:brightness-95',
                            uxRadius('pill'),
                            uxMotion('micro'),
                            uxFocusRing(),
                          )}
                        >
                          {impact.symbol}
                        </button>
                        <AppStatusBadge size="xs" tone="neutral">
                          {impact.hopCount === 0
                            ? 'Direct (0-hop)'
                            : `${impact.hopCount}-hop`}
                        </AppStatusBadge>
                        <AppStatusBadge size="xs" tone="neutral">
                          {SESSION_LABELS[impact.marketSession]}
                        </AppStatusBadge>
                        <AppStatusBadge size="xs" tone="neutral">
                          {TIMING_LABELS[impact.timingState]}
                        </AppStatusBadge>
                        {impact.quoteDelayWarning && (
                          <AppStatusBadge size="xs" tone="warn">
                            Delayed Quote
                          </AppStatusBadge>
                        )}
                        {impact.peadWatch && (
                          <AppStatusBadge size="xs" tone="accent">
                            PEAD Watch
                          </AppStatusBadge>
                        )}
                      </div>

                      <div className="flex items-center gap-2 text-xs tabular-nums">
                        {impact.priceNative !== null && impact.priceCurrency && (
                          <span className="font-semibold text-[var(--text-primary)]">
                            {formatCurrency(
                              impact.priceNative,
                              impact.priceCurrency,
                            )}
                          </span>
                        )}
                        {impact.deltaSinceWirePct !== null && (
                          <span className="font-semibold text-[var(--text-secondary)]">
                            {formatSignedPercent(impact.deltaSinceWirePct)}
                          </span>
                        )}
                      </div>
                    </div>

                    {impact.pathLabels.length > 0 && (
                      <p className="text-xs font-medium text-[var(--text-muted)]">
                        {impact.pathLabels.join(' → ')}
                      </p>
                    )}

                    <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                      {impact.mechanismSummary}
                    </p>
                  </SurfaceTile>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[var(--text-muted)]">
                No direct equity exposure mapped for this story.
              </p>
            )}
          </section>
        </div>
      )}
    </AppSheet>
  );
};

StoryDetailDrawer.displayName = 'StoryDetailDrawer';

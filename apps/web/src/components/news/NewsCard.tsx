import React, { useState } from 'react';
import type {
  CatalystType,
  ImpactDirection,
  NewsCluster,
  NewsTriageRecord,
  SurpriseFactor,
  TimeHorizon,
  TriageFeedbackAction,
} from '@meridian/shared';
import {
  BellOff,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Layers,
  Newspaper,
  ShieldAlert,
  Sparkles,
  ThumbsUp,
} from 'lucide-react';
import { GlassButton, GlassOrb } from '../glass';
import { SurfaceTile, cn, uxMotion, uxRadius } from '../../design-system';
import {
  formatDateShort,
  formatRelativeSeconds,
  formatSignedPercent,
  safeExternalHref,
} from '../../lib/format';
import { TABULAR_STYLE } from '../charts/chartUtils';

export interface NewsCardProps {
  cluster?: NewsCluster;
  triage?: NewsTriageRecord;
  onSelectTicker?: (symbol: string) => void;
  onOpenArticle?: (cluster: NewsCluster) => void;
  onFeedback?: (triageId: string, action: TriageFeedbackAction) => void;
  highlighted?: boolean;
  testIdPrefix?: string;
}

function formatImpactDirection(direction: ImpactDirection): string {
  switch (direction) {
    case 'bullish':
      return 'Bullish';
    case 'bearish':
      return 'Bearish';
    case 'mixed':
      return 'Mixed';
    default:
      return 'Uncertain';
  }
}

function formatSurpriseFactor(factor: SurpriseFactor): string | null {
  switch (factor) {
    case 'genuine_surprise':
      return 'Genuine Surprise';
    case 'developing':
      return 'Developing';
    case 'priced_in':
      return 'Priced In';
    default:
      return null;
  }
}

function formatTimeHorizon(horizon: TimeHorizon): string | null {
  switch (horizon) {
    case 'intraday':
      return 'Intraday';
    case 'multi_day':
      return 'Multi-Day Catalyst';
    case 'structural':
      return 'Structural';
    default:
      return null;
  }
}

function formatCatalystType(catalyst: CatalystType): string {
  switch (catalyst) {
    case 'executive_conduct':
      return 'Executive';
    case 'sec_8k_material':
      return 'SEC Form 8-K';
    case 'earnings_shock':
      return 'Earnings';
    case 'regulatory_legal':
      return 'Regulatory';
    case 'supply_chain':
      return 'Supply Chain';
    case 'ma_deal':
      return 'M&A';
    case 'macro_shock':
      return 'Macro';
    case 'price_anomaly':
      return 'Price Anomaly';
    case 'product_launch':
      return 'Product';
    case 'insider_activity':
      return 'Insider Activity';
    default:
      return 'Market News';
  }
}

export const NewsCard: React.FC<NewsCardProps> = ({
  cluster,
  triage,
  onSelectTicker,
  onOpenArticle,
  onFeedback,
  highlighted = false,
  testIdPrefix = 'triage-card',
}) => {
  const [sourcesExpanded, setSourcesExpanded] = useState(false);
  const [detailsExpanded, setDetailsExpanded] = useState(false);

  // Always run hooks before any conditional early returns (Rules of Hooks)
  const sourceCredits = React.useMemo(() => {
    if (!cluster) return [];
    const repArticle = cluster.representativeArticle;
    const items: Array<{
      id: string;
      source: string;
      title: string;
      url: string;
      publishedAt: string;
    }> = [];
    const seenSources = new Set<string>();

    for (const art of cluster.articles ?? []) {
      const key = art.source.trim().toLowerCase();
      seenSources.add(key);
      items.push({
        id: art.id,
        source: art.source,
        title: art.title,
        url: art.url || repArticle.url,
        publishedAt: art.publishedAt,
      });
    }

    for (const src of cluster.sources ?? []) {
      const key = src.trim().toLowerCase();
      if (!seenSources.has(key)) {
        seenSources.add(key);
        items.push({
          id: `${cluster.clusterId}-${key}`,
          source: src,
          title: repArticle.title,
          url: repArticle.url,
          publishedAt: cluster.latestPublishedAt,
        });
      }
    }

    if (items.length === 0) {
      items.push({
        id: repArticle.id,
        source: repArticle.source,
        title: repArticle.title,
        url: repArticle.url,
        publishedAt: repArticle.publishedAt,
      });
    }
    return items;
  }, [cluster]);

  // =========================================================================
  // V2 LIVE AI ANALYSIS PULSE TRIAGE CARD MODE
  // =========================================================================
  if (triage) {
    const isPending = triage.analysisStatus === 'pending';
    const isCritical = triage.severity === 'CRITICAL';
    const showUrgencyMarker = !isPending && isCritical;
    const primaryTicker = triage.affectedTickers[0];
    const extraTickersCount = Math.max(0, triage.affectedTickers.length - 1);
    const priceDeltaPct = triage.priceContext?.dayChangePct;
    const hasPriceDelta =
      typeof priceDeltaPct === 'number' && Number.isFinite(priceDeltaPct);
    const surpriseLabel = formatSurpriseFactor(triage.surpriseFactor);
    const horizonLabel = formatTimeHorizon(triage.timeHorizon);
    const detailsPanelId = `triage-details-${triage.id}`;

    return (
      <SurfaceTile
        as="article"
        tier="card"
        border="hairline"
        tone="neutral"
        padding="md"
        data-testid={`${testIdPrefix}-${triage.id}`}
        data-analysis-status={triage.analysisStatus}
        className={cn(
          uxMotion('fast'),
          highlighted && 'border-[var(--accent)]',
        )}
      >
        <div className="flex items-start gap-3">
          {isPending && (
            <div
              data-testid={`triage-pending-spinner-${triage.id}`}
              className="shrink-0 pt-0.5"
            >
              <GlassOrb
                loading
                size="sm"
                tone="accent"
                loadingLabel="Analyzing with Gemini..."
              >
                <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
              </GlassOrb>
            </div>
          )}

          <div className="min-w-0 flex-1 space-y-2">
            {/* Pending status indicator */}
            {isPending && (
              <div className="text-xs font-medium text-[var(--text-muted)]">
                Analyzing with Gemini…
              </div>
            )}

            {/* Primary Scan Surface: Headline */}
            <div>
              <a
                href={safeExternalHref(triage.url)}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm font-semibold leading-snug text-[var(--text-primary)] hover:text-[var(--accent)] hover:underline sm:text-base"
              >
                {triage.headline}
              </a>
            </div>

            {/* Primary Scan Surface: Concise 1–2 line "Why It Matters" */}
            {triage.whyItMatters && (
              <p className="line-clamp-2 border-s-2 border-[var(--border-subtle)] ps-3 text-xs leading-relaxed text-[var(--text-secondary)]">
                <span className="me-1 font-medium text-[var(--text-primary)]">
                  Why It Matters:
                </span>
                {triage.whyItMatters}
              </p>
            )}

            {/* Primary Scan Surface: One calm, neutral metadata row */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                {primaryTicker &&
                  (onSelectTicker ? (
                    <button
                      type="button"
                      onClick={() => onSelectTicker(primaryTicker)}
                      className={cn(
                        'coarse-hit-target border border-[var(--hairline-border)] bg-[var(--surface-low)] px-2 py-0.5 font-mono text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent)]',
                        uxRadius('pill'),
                      )}
                    >
                      {primaryTicker}
                    </button>
                  ) : (
                    <span
                      className={cn(
                        'border border-[var(--hairline-border)] bg-[var(--surface-low)] px-2 py-0.5 font-mono text-xs font-semibold text-[var(--text-primary)]',
                        uxRadius('pill'),
                      )}
                    >
                      {primaryTicker}
                    </span>
                  ))}

                {extraTickersCount > 0 && (
                  <span
                    className="font-mono text-xs tabular-nums text-[var(--text-muted)]"
                    style={TABULAR_STYLE}
                  >
                    +{extraTickersCount}
                  </span>
                )}

                {hasPriceDelta && (
                  <span
                    className={cn(
                      'font-mono text-xs font-semibold tabular-nums',
                      priceDeltaPct > 0
                        ? 'text-[var(--gain-text)]'
                        : priceDeltaPct < 0
                          ? 'text-[var(--loss-text)]'
                          : 'text-[var(--text-secondary)]',
                    )}
                    style={TABULAR_STYLE}
                  >
                    {formatSignedPercent(priceDeltaPct, { withArrow: true })}
                  </span>
                )}

                <a
                  href={safeExternalHref(triage.url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-[var(--text-secondary)] hover:text-[var(--accent)] hover:underline"
                >
                  <span>{triage.source}</span>
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>

                <span className="text-[var(--text-muted)]" aria-hidden="true">
                  ·
                </span>

                <time
                  dateTime={triage.createdAt}
                  title={formatDateShort(triage.createdAt)}
                  className="font-mono text-xs tabular-nums text-[var(--text-muted)]"
                  style={TABULAR_STYLE}
                >
                  {formatRelativeSeconds(triage.createdAt)}
                </time>

                {showUrgencyMarker && (
                  <span
                    className={cn(
                      'inline-flex items-center border border-[var(--hairline-border)] bg-[var(--surface-low)] px-2 py-0.5 font-mono text-xs font-semibold tracking-wide text-[var(--loss-text)]',
                      uxRadius('badge'),
                    )}
                  >
                    {triage.severity}
                  </span>
                )}
              </div>

              {!isPending && (
                <button
                  type="button"
                  onClick={() => setDetailsExpanded((v) => !v)}
                  aria-expanded={detailsExpanded}
                  aria-controls={detailsPanelId}
                  className={cn(
                    'coarse-hit-target inline-flex items-center gap-1 border border-[var(--hairline-border)] bg-[var(--surface-low)] px-2.5 py-0.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
                    uxRadius('pill'),
                    uxMotion('fast'),
                  )}
                >
                  <span>Details</span>
                  {detailsExpanded ? (
                    <ChevronUp className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-3 w-3" aria-hidden="true" />
                  )}
                </button>
              )}
            </div>

            {/* Secondary Details (tap-to-expand disclosure, quiet neutral styling) */}
            {!isPending && (
              <div
                id={detailsPanelId}
                hidden={!detailsExpanded}
                aria-hidden={!detailsExpanded}
                className="space-y-2 border-t border-[var(--hairline-border)] pt-2.5 text-xs text-[var(--text-secondary)]"
              >
                <div
                  className="flex flex-wrap items-center gap-x-3 gap-y-1.5"
                  style={TABULAR_STYLE}
                >
                  <span className="font-mono font-medium text-[var(--text-primary)]">
                    {Math.round(triage.relevancyScore)}% Match
                  </span>
                  <span className="text-[var(--text-muted)]">
                    {formatImpactDirection(triage.impactDirection)}
                  </span>
                  {surpriseLabel && (
                    <span className="text-[var(--text-secondary)]">
                      {surpriseLabel}
                    </span>
                  )}
                  {horizonLabel && (
                    <span className="text-[var(--text-secondary)]">
                      {horizonLabel}
                    </span>
                  )}
                  <span className="font-mono text-[var(--text-muted)]">
                    {triage.sourceCount}{' '}
                    {triage.sourceCount === 1 ? 'source' : 'sources'}
                  </span>
                  <span className="text-[var(--text-muted)]">
                    {formatCatalystType(triage.catalystType)}
                  </span>
                  {triage.dispatchedToDiscord && (
                    <span className="text-[var(--text-muted)]">
                      Discord Sent
                    </span>
                  )}
                  {triage.modelUsed && (
                    <span className="font-mono text-[var(--text-muted)]">
                      {triage.modelUsed}
                    </span>
                  )}
                </div>

                {triage.marketImpactHypothesis && (
                  <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                    <span className="me-1 font-medium text-[var(--text-primary)]">
                      Expected Effect:
                    </span>
                    {triage.marketImpactHypothesis}
                  </p>
                )}

                {triage.affectedTickers.length > 1 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[var(--text-muted)]">Tickers:</span>
                    {triage.affectedTickers.map((sym) =>
                      onSelectTicker ? (
                        <button
                          key={sym}
                          type="button"
                          onClick={() => onSelectTicker(sym)}
                          className={cn(
                            'border border-[var(--hairline-border)] bg-[var(--surface-low)] px-2 py-0.5 font-mono text-xs text-[var(--text-primary)] hover:border-[var(--accent)]',
                            uxRadius('pill'),
                          )}
                        >
                          {sym}
                        </button>
                      ) : (
                        <span
                          key={sym}
                          className={cn(
                            'border border-[var(--hairline-border)] bg-[var(--surface-low)] px-2 py-0.5 font-mono text-xs text-[var(--text-primary)]',
                            uxRadius('pill'),
                          )}
                        >
                          {sym}
                        </span>
                      ),
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Quiet Feedback Actions */}
            {onFeedback && (
              <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-[var(--hairline-border)] pt-2">
                <GlassButton
                  size="xs"
                  variant="subtle"
                  active={triage.userFeedback === 'useful'}
                  activeTone="accent"
                  onClick={() => onFeedback(triage.id, 'useful')}
                  leftIcon={<ThumbsUp className="h-3 w-3" />}
                >
                  Useful
                </GlassButton>
                <GlassButton
                  size="xs"
                  variant="subtle"
                  active={triage.userFeedback === 'muted'}
                  activeTone="warn"
                  onClick={() => onFeedback(triage.id, 'mute_6h')}
                  leftIcon={<BellOff className="h-3 w-3" />}
                >
                  Mute 6h
                </GlassButton>
                <GlassButton
                  size="xs"
                  variant="subtle"
                  active={triage.userFeedback === 'false_alarm'}
                  activeTone="loss"
                  onClick={() => onFeedback(triage.id, 'false_alarm')}
                  leftIcon={<ShieldAlert className="h-3 w-3" />}
                >
                  False Alarm
                </GlassButton>
              </div>
            )}
          </div>
        </div>
      </SurfaceTile>
    );
  }

  // =========================================================================
  // VERIFIED RSS CLUSTER CARD MODE
  // =========================================================================
  if (!cluster) return null;

  const rep = cluster.representativeArticle;
  const totalSources = Math.max(
    cluster.sourcesCount || 0,
    cluster.sources?.length || 0,
    cluster.articles?.length || 0,
    1,
  );
  const primaryTicker = cluster.tickers[0];
  const extraTickersCount = Math.max(0, cluster.tickers.length - 1);
  const relativeTime = formatRelativeSeconds(cluster.latestPublishedAt);

  return (
    <SurfaceTile
      as="article"
      tier="card"
      border="hairline"
      tone="neutral"
      padding="md"
      id={`news-cluster-${cluster.clusterId}`}
      data-article-id={rep.id}
      className={cn(
        'space-y-2',
        uxMotion('fast'),
        highlighted && 'border-[var(--accent)]',
      )}
    >
      {/* Primary Scan Surface: Headline & Concise Snippet */}
      <div>
        {onOpenArticle ? (
          <button
            type="button"
            onClick={() => onOpenArticle(cluster)}
            className={cn(
              'text-start text-sm font-semibold leading-snug text-[var(--text-primary)] hover:text-[var(--accent)] hover:underline sm:text-base',
              uxMotion('fast'),
            )}
          >
            {rep.title}
          </button>
        ) : (
          <a
            href={safeExternalHref(rep.url)}
            target="_blank"
            rel="noopener noreferrer"
            className="text-sm font-semibold leading-snug text-[var(--text-primary)] hover:text-[var(--accent)] hover:underline sm:text-base"
          >
            {rep.title}
          </a>
        )}

        {rep.snippet && (
          <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-[var(--text-secondary)]">
            {rep.snippet}
          </p>
        )}
      </div>

      {/* Primary Scan Surface: One calm, neutral metadata row */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          {primaryTicker &&
            (onSelectTicker ? (
              <button
                type="button"
                onClick={() => onSelectTicker(primaryTicker)}
                className={cn(
                  'coarse-hit-target border border-[var(--hairline-border)] bg-[var(--surface-low)] px-2 py-0.5 font-mono text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent)]',
                  uxRadius('pill'),
                )}
              >
                {primaryTicker}
              </button>
            ) : (
              <span
                className={cn(
                  'border border-[var(--hairline-border)] bg-[var(--surface-low)] px-2 py-0.5 font-mono text-xs font-semibold text-[var(--text-primary)]',
                  uxRadius('pill'),
                )}
              >
                {primaryTicker}
              </span>
            ))}

          {extraTickersCount > 0 && (
            <span
              className="font-mono text-xs tabular-nums text-[var(--text-muted)]"
              style={TABULAR_STYLE}
            >
              +{extraTickersCount}
            </span>
          )}

          <a
            href={safeExternalHref(rep.url)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-medium text-[var(--text-secondary)] hover:text-[var(--accent)] hover:underline"
          >
            <span>{rep.source}</span>
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>

          <span className="text-[var(--text-muted)]" aria-hidden="true">
            ·
          </span>

          <time
            dateTime={cluster.latestPublishedAt}
            title={formatDateShort(cluster.latestPublishedAt)}
            className="font-mono text-xs tabular-nums text-[var(--text-muted)]"
            style={TABULAR_STYLE}
          >
            {relativeTime}
          </time>

          <span className="text-[var(--text-muted)]" aria-hidden="true">
            ·
          </span>

          <span className="text-[var(--text-muted)]">{cluster.impactTag}</span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {totalSources > 1 && (
            <button
              type="button"
              onClick={() => setSourcesExpanded((v) => !v)}
              aria-expanded={sourcesExpanded}
              className={cn(
                'coarse-hit-target inline-flex items-center gap-1 border border-[var(--hairline-border)] bg-[var(--surface-low)] px-2.5 py-0.5 text-xs font-medium text-[var(--text-secondary)] tabular-nums hover:text-[var(--text-primary)]',
                uxRadius('pill'),
              )}
              style={TABULAR_STYLE}
            >
              <Layers className="h-3 w-3" aria-hidden="true" />
              <span>Reported by {totalSources} sources</span>
              {sourcesExpanded ? (
                <ChevronUp className="h-3 w-3" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3 w-3" aria-hidden="true" />
              )}
            </button>
          )}

          {onOpenArticle && (
            <GlassButton
              size="xs"
              variant="subtle"
              onClick={() => onOpenArticle(cluster)}
            >
              Details
            </GlassButton>
          )}
        </div>
      </div>

      {/* Expandable Multi-Source Outlet Credits (flat 2-layer divider, no card-in-card) */}
      {sourcesExpanded && sourceCredits.length > 0 && (
        <div className="border-t border-[var(--hairline-border)] pt-2.5 text-xs">
          <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            Outlet Coverage ({sourceCredits.length})
          </div>
          <ul className="space-y-1.5">
            {sourceCredits.map((credit) => (
              <li
                key={credit.id}
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <a
                  href={safeExternalHref(credit.url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-w-0 items-center gap-1.5 font-medium text-[var(--accent)] hover:underline"
                >
                  <Newspaper className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="shrink-0 font-semibold">
                    {credit.source}
                  </span>
                  <span className="truncate font-normal text-[var(--text-secondary)]">
                    — {credit.title}
                  </span>
                  <ExternalLink
                    className="h-3 w-3 shrink-0"
                    aria-hidden="true"
                  />
                </a>
                <span
                  className="font-mono text-xs tabular-nums text-[var(--text-muted)]"
                  style={TABULAR_STYLE}
                >
                  {formatRelativeSeconds(credit.publishedAt)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </SurfaceTile>
  );
};

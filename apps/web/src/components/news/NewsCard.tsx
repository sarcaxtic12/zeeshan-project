import React, { useState } from 'react';
import type {
  NewsCluster,
  NewsTriageRecord,
  SentimentLabel,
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
import { GlassBadge, GlassButton, GlassOrb, GlassVessel } from '../glass';
import { formatDateShort, formatRelativeSeconds } from '../../lib/format';
import { TABULAR_STYLE } from '../charts/chartUtils';

export interface NewsCardProps {
  cluster?: NewsCluster;
  triage?: NewsTriageRecord;
  onSelectTicker?: (symbol: string) => void;
  onOpenArticle?: (cluster: NewsCluster) => void;
  onFeedback?: (triageId: string, action: TriageFeedbackAction) => void;
  highlighted?: boolean;
}

function sentimentTone(sentiment: SentimentLabel): {
  label: string;
  arrow: string;
  tone: 'gain' | 'loss' | 'warn';
} {
  if (sentiment === 'bullish') {
    return { label: 'Bullish', arrow: '▲', tone: 'gain' };
  }
  if (sentiment === 'bearish') {
    return { label: 'Bearish', arrow: '▼', tone: 'loss' };
  }
  return { label: 'Neutral', arrow: '•', tone: 'warn' };
}

function formatTimeHorizon(horizon: NewsTriageRecord['timeHorizon']): string {
  switch (horizon) {
    case 'intraday':
      return 'Intraday';
    case 'multi_day':
      return 'Multi-Day';
    case 'structural':
      return 'Structural';
    default:
      return 'Horizon N/A';
  }
}

function formatCatalystType(catalyst: NewsTriageRecord['catalystType']): string {
  return catalyst
    .split('_')
    .map((part) => (part === '8k' ? '8-K' : part === 'ma' ? 'M&A' : part.charAt(0).toUpperCase() + part.slice(1)))
    .join(' ');
}

export const NewsCard: React.FC<NewsCardProps> = ({
  cluster,
  triage,
  onSelectTicker,
  onOpenArticle,
  onFeedback,
  highlighted = false,
}) => {
  const [sourcesExpanded, setSourcesExpanded] = useState(false);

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
    const vesselTone = isCritical
      ? 'loss'
      : triage.severity === 'HIGH'
        ? 'warn'
        : 'neutral';

    return (
      <GlassVessel
        as="article"
        tone={highlighted ? 'accent' : vesselTone}
        padding="md"
        data-testid={`triage-card-${triage.id}`}
        data-analysis-status={triage.analysisStatus}
        className="transition-colors"
      >
        <div className="flex items-start gap-3.5">
          {/* Live AI Analysis Pulse Orb: spins while pending, morphs to score orb on complete */}
          <div className="shrink-0 pt-0.5">
            {isPending ? (
              <GlassOrb
                loading
                size="sm"
                tone="accent"
                loadingLabel="Analyzing with Gemini..."
              >
                <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
              </GlassOrb>
            ) : (
              <GlassOrb
                size="sm"
                progress={triage.relevancyScore}
                tone={
                  isCritical
                    ? 'loss'
                    : triage.severity === 'HIGH'
                      ? 'warn'
                      : triage.impactDirection === 'bullish'
                        ? 'gain'
                        : 'accent'
                }
                label={`${Math.round(triage.relevancyScore)}%`}
                ariaLabel={`Relevancy score ${Math.round(triage.relevancyScore)}%`}
              />
            )}
          </div>

          <div className="min-w-0 flex-1 space-y-2.5">
            {/* Top Status & Scored Intelligence Pills */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {isPending ? (
                  <>
                    <GlassBadge tone="accent" dot pulse size="xs">
                      Analyzing with Gemini…
                    </GlassBadge>
                    <GlassBadge tone="neutral" size="xs">
                      Stage 1 Score {Math.round(triage.localScore)}
                    </GlassBadge>
                  </>
                ) : (
                  <>
                    <GlassBadge
                      variant="severity"
                      value={triage.severity}
                      size="xs"
                    />
                    <GlassBadge
                      variant="impact"
                      value={triage.impactDirection}
                      size="xs"
                    />
                    <GlassBadge
                      variant="relevancy"
                      value={triage.relevancyScore}
                      size="xs"
                    />
                    {triage.surpriseFactor !== 'unknown' && (
                      <GlassBadge
                        variant="surprise"
                        value={triage.surpriseFactor}
                        size="xs"
                      />
                    )}
                    {triage.timeHorizon !== 'unknown' && (
                      <GlassBadge tone="neutral" size="xs">
                        {formatTimeHorizon(triage.timeHorizon)}
                      </GlassBadge>
                    )}
                    <GlassBadge tone="neutral" size="xs">
                      {formatCatalystType(triage.catalystType)}
                    </GlassBadge>
                  </>
                )}

                {triage.sourceCount > 1 && (
                  <GlassBadge tone="accent" size="xs">
                    {triage.sourceCount} sources
                  </GlassBadge>
                )}

                {triage.dispatchedToDiscord && (
                  <GlassBadge tone="gain" size="xs">
                    Discord Sent
                  </GlassBadge>
                )}
              </div>

              <time
                dateTime={triage.createdAt}
                title={formatDateShort(triage.createdAt)}
                className="font-mono text-xs text-[var(--text-secondary)]"
                style={TABULAR_STYLE}
              >
                {formatRelativeSeconds(triage.createdAt)}
              </time>
            </div>

            {/* Headline */}
            <div>
              <a
                href={triage.url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm font-semibold leading-snug text-[var(--text-primary)] hover:text-[var(--accent)] hover:underline sm:text-base"
              >
                {triage.headline}
              </a>
            </div>

            {/* AI "Why It Matters" Calm Reading Well */}
            {triage.whyItMatters && (
              <div className="lg-reading-well rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed text-[var(--text-primary)]">
                <span className="me-1.5 font-semibold text-[var(--accent)]">
                  Why It Matters:
                </span>
                <span>{triage.whyItMatters}</span>
                {triage.marketImpactHypothesis && (
                  <div className="mt-1 text-xs text-[var(--text-secondary)]">
                    Expected Effect: {triage.marketImpactHypothesis}
                  </div>
                )}
              </div>
            )}

            {/* Matched Entity Badges + Affected Tickers */}
            <div className="flex flex-wrap items-center gap-1.5">
              {triage.affectedTickers.map((sym) =>
                onSelectTicker ? (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => onSelectTicker(sym)}
                    className="coarse-hit-target rounded-full border border-[var(--border-subtle)] bg-[var(--surface-low)] px-2.5 py-0.5 font-mono text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent)]"
                  >
                    {sym}
                  </button>
                ) : (
                  <span
                    key={sym}
                    className="rounded-full border border-[var(--border-subtle)] bg-[var(--surface-low)] px-2.5 py-0.5 font-mono text-xs font-semibold"
                  >
                    {sym}
                  </span>
                ),
              )}

              {triage.matchedEntities.map((entity) => (
                <GlassBadge
                  key={entity}
                  variant="entity"
                  value={entity}
                  size="xs"
                />
              ))}
            </div>

            {/* Footer: Source link + Interactive Feedback Actions */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2.5">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <a
                  href={triage.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline"
                >
                  <span>{triage.source}</span>
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
                {triage.modelUsed && (
                  <span className="font-mono text-xs text-[var(--text-muted)]">
                    · {triage.modelUsed}
                  </span>
                )}
              </div>

              {onFeedback && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <GlassButton
                    size="xs"
                    variant={
                      triage.userFeedback === 'useful' ? 'gain' : 'subtle'
                    }
                    aria-pressed={triage.userFeedback === 'useful'}
                    onClick={() => onFeedback(triage.id, 'useful')}
                    leftIcon={<ThumbsUp className="h-3 w-3" />}
                  >
                    Useful
                  </GlassButton>
                  <GlassButton
                    size="xs"
                    variant={
                      triage.userFeedback === 'muted' ? 'warn' : 'subtle'
                    }
                    aria-pressed={triage.userFeedback === 'muted'}
                    onClick={() => onFeedback(triage.id, 'mute_6h')}
                    leftIcon={<BellOff className="h-3 w-3" />}
                  >
                    Mute 6h
                  </GlassButton>
                  <GlassButton
                    size="xs"
                    variant={
                      triage.userFeedback === 'false_alarm' ? 'loss' : 'subtle'
                    }
                    aria-pressed={triage.userFeedback === 'false_alarm'}
                    onClick={() => onFeedback(triage.id, 'false_alarm')}
                    leftIcon={<ShieldAlert className="h-3 w-3" />}
                  >
                    False Alarm
                  </GlassButton>
                </div>
              )}
            </div>
          </div>
        </div>
      </GlassVessel>
    );
  }

  // =========================================================================
  // VERIFIED RSS CLUSTER CARD MODE
  // =========================================================================
  if (!cluster) return null;

  const rep = cluster.representativeArticle;
  const sMeta = sentimentTone(cluster.sentiment);
  const totalSources = Math.max(
    cluster.sourcesCount || 0,
    cluster.sources?.length || 0,
    cluster.articles?.length || 0,
    1,
  );

  const relativeTime = formatRelativeSeconds(cluster.latestPublishedAt);

  return (
    <GlassVessel
      as="article"
      id={`news-cluster-${cluster.clusterId}`}
      data-article-id={rep.id}
      tone={highlighted ? 'accent' : 'neutral'}
      padding="md"
    >
      {/* Top Meta Strip: Impact Tag, Sentiment Pill, Corroboration, Timestamp */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <GlassBadge tone="accent" size="xs">
            {cluster.impactTag}
          </GlassBadge>

          <GlassBadge tone={sMeta.tone} size="xs">
            <span aria-hidden="true">{sMeta.arrow}</span>
            <span>{sMeta.label}</span>
            <span className="opacity-80">
              ({cluster.sentimentScore >= 0 ? '+' : ''}
              {cluster.sentimentScore.toFixed(2)})
            </span>
          </GlassBadge>

          {totalSources > 1 && (
            <button
              type="button"
              onClick={() => setSourcesExpanded((v) => !v)}
              aria-expanded={sourcesExpanded}
              className="coarse-hit-target inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-low)] px-2.5 py-0.5 text-xs font-medium text-[var(--text-primary)]"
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
        </div>

        <time
          dateTime={cluster.latestPublishedAt}
          title={formatDateShort(cluster.latestPublishedAt)}
          className="text-xs text-[var(--text-secondary)]"
          style={TABULAR_STYLE}
        >
          {relativeTime}
        </time>
      </div>

      {/* Headline & Snippet */}
      <div>
        {onOpenArticle ? (
          <button
            type="button"
            onClick={() => onOpenArticle(cluster)}
            className="text-start text-sm font-semibold leading-snug text-[var(--text-primary)] transition-colors hover:text-[var(--accent)] hover:underline sm:text-base"
          >
            {rep.title}
          </button>
        ) : (
          <a
            href={rep.url}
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

      {/* Expandable Multi-Source Outlet Credits */}
      {sourcesExpanded && sourceCredits.length > 0 && (
        <div className="lg-reading-well mt-3 rounded-2xl p-3 text-xs">
          <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            Outlet Coverage ({sourceCredits.length})
          </div>
          <ul className="space-y-1.5">
            {sourceCredits.map((credit) => (
              <li
                key={credit.id}
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <a
                  href={credit.url}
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
                  className="text-xs text-[var(--text-secondary)]"
                  style={TABULAR_STYLE}
                >
                  {formatRelativeSeconds(credit.publishedAt)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Footer: Tickers + Matched Entities + Source Links */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {cluster.tickers.map((sym) =>
            onSelectTicker ? (
              <button
                key={sym}
                type="button"
                onClick={() => onSelectTicker(sym)}
                className="coarse-hit-target rounded-full border border-[var(--border-subtle)] bg-[var(--surface-low)] px-2.5 py-0.5 font-mono text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent)]"
              >
                {sym}
              </button>
            ) : (
              <span
                key={sym}
                className="rounded-full border border-[var(--border-subtle)] bg-[var(--surface-low)] px-2.5 py-0.5 font-mono text-xs font-semibold"
              >
                {sym}
              </span>
            ),
          )}

          {(cluster.matchedEntities ?? []).map((ent) => (
            <GlassBadge key={ent} variant="entity" value={ent} size="xs" />
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <a
            href={rep.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[36px] items-center gap-1 font-medium text-[var(--accent)] hover:underline"
          >
            <span>{rep.source}</span>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>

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
    </GlassVessel>
  );
};

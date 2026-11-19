import React, { useState } from 'react';
import type { NewsCluster, SentimentLabel } from '@meridian/shared';
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Layers,
  Newspaper,
} from 'lucide-react';
import { formatDateShort, formatRelativeSeconds } from '../../lib/format';
import {
  ELEVATED_CARD_STYLE,
  SURFACE_CARD_STYLE,
  TABULAR_STYLE,
} from '../charts/chartUtils';

export interface NewsCardProps {
  cluster: NewsCluster;
  onSelectTicker?: (symbol: string) => void;
  onOpenArticle?: (cluster: NewsCluster) => void;
  highlighted?: boolean;
}

function sentimentMeta(sentiment: SentimentLabel): {
  label: string;
  arrow: string;
  color: string;
  bg: string;
} {
  if (sentiment === 'bullish') {
    return {
      label: 'Bullish',
      arrow: '▲',
      color: 'var(--gain-text, var(--gain))',
      bg: 'var(--gain-soft, rgba(16, 185, 129, 0.14))',
    };
  }
  if (sentiment === 'bearish') {
    return {
      label: 'Bearish',
      arrow: '▼',
      color: 'var(--loss-text, var(--loss))',
      bg: 'var(--loss-soft, rgba(244, 63, 94, 0.14))',
    };
  }
  return {
    label: 'Neutral',
    arrow: '•',
    color: 'var(--warn-text, var(--warn))',
    bg: 'var(--warn-soft, rgba(245, 158, 11, 0.14))',
  };
}

export const NewsCard: React.FC<NewsCardProps> = ({
  cluster,
  onSelectTicker,
  onOpenArticle,
  highlighted = false,
}) => {
  const [sourcesExpanded, setSourcesExpanded] = useState(false);

  const rep = cluster.representativeArticle;
  const sMeta = sentimentMeta(cluster.sentiment);
  const totalSources = Math.max(
    cluster.sourcesCount || 0,
    cluster.sources?.length || 0,
    cluster.articles?.length || 0,
    1,
  );

  // Build deduplicated credit items so every outlet source has a clickable link
  const sourceCredits = React.useMemo(() => {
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
        url: art.url || rep.url,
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
          title: rep.title,
          url: rep.url,
          publishedAt: rep.publishedAt,
        });
      }
    }

    if (items.length === 0) {
      items.push({
        id: rep.id,
        source: rep.source,
        title: rep.title,
        url: rep.url,
        publishedAt: rep.publishedAt,
      });
    }
    return items;
  }, [cluster, rep]);

  const relativeTime = formatRelativeSeconds(cluster.latestPublishedAt);

  return (
    <article
      id={`news-cluster-${cluster.clusterId}`}
      data-article-id={rep.id}
      className="rounded-xl border p-4 transition-colors"
      style={{
        ...SURFACE_CARD_STYLE,
        borderColor: highlighted ? 'var(--accent)' : 'var(--border-subtle)',
        boxShadow: highlighted ? '0 0 0 1px var(--accent)' : undefined,
      }}
    >
      {/* Top Meta Strip: Impact Tag, Sentiment Pill, Timestamp */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className="rounded border px-2 py-0.5 text-[11px] font-semibold"
            style={{
              ...ELEVATED_CARD_STYLE,
              color: 'var(--accent)',
            }}
          >
            {cluster.impactTag}
          </span>

          <span
            className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold"
            style={{
              backgroundColor: sMeta.bg,
              color: sMeta.color,
              ...TABULAR_STYLE,
            }}
          >
            <span aria-hidden="true">{sMeta.arrow}</span>
            <span>{sMeta.label}</span>
            <span className="opacity-80">
              ({cluster.sentimentScore >= 0 ? '+' : ''}
              {cluster.sentimentScore.toFixed(2)})
            </span>
          </span>

          {totalSources > 1 && (
            <button
              type="button"
              onClick={() => setSourcesExpanded((v) => !v)}
              aria-expanded={sourcesExpanded}
              className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium transition-colors"
              style={{
                ...ELEVATED_CARD_STYLE,
                color: 'var(--text-primary)',
                ...TABULAR_STYLE,
              }}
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
          className="text-[11px]"
          style={{ color: 'var(--text-secondary)', ...TABULAR_STYLE }}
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
            className="text-left text-sm font-semibold leading-snug transition-colors hover:underline sm:text-[15px]"
            style={{ color: 'var(--text-primary)' }}
          >
            {rep.title}
          </button>
        ) : (
          <a
            href={rep.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-sm font-semibold leading-snug hover:underline sm:text-[15px]"
            style={{ color: 'var(--text-primary)' }}
          >
            {rep.title}
          </a>
        )}

        {rep.snippet && (
          <p
            className="mt-1.5 line-clamp-2 text-xs leading-relaxed"
            style={{ color: 'var(--text-secondary)' }}
          >
            {rep.snippet}
          </p>
        )}
      </div>

      {/* Expandable Multi-Source Outlet Credits */}
      {sourcesExpanded && sourceCredits.length > 0 && (
        <div
          className="mt-3 rounded-lg border p-2.5 text-xs"
          style={ELEVATED_CARD_STYLE}
        >
          <div
            className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide"
            style={{ color: 'var(--text-secondary)' }}
          >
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
                  className="inline-flex min-w-0 items-center gap-1.5 font-medium hover:underline"
                  style={{ color: 'var(--accent)' }}
                >
                  <Newspaper className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="shrink-0 font-semibold">{credit.source}</span>
                  <span
                    className="truncate font-normal"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    — {credit.title}
                  </span>
                  <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                </a>
                <span
                  className="text-[11px]"
                  style={{ color: 'var(--text-secondary)', ...TABULAR_STYLE }}
                >
                  {formatRelativeSeconds(credit.publishedAt)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Footer: Tickers + Primary Source Credit Links */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {cluster.tickers.map((sym) =>
            onSelectTicker ? (
              <button
                key={sym}
                type="button"
                onClick={() => onSelectTicker(sym)}
                className="rounded border px-2 py-0.5 text-[11px] font-mono font-semibold transition-colors hover:opacity-85"
                style={{
                  ...ELEVATED_CARD_STYLE,
                  color: 'var(--text-primary)',
                }}
              >
                {sym}
              </button>
            ) : (
              <span
                key={sym}
                className="rounded border px-2 py-0.5 text-[11px] font-mono font-semibold"
                style={ELEVATED_CARD_STYLE}
              >
                {sym}
              </span>
            ),
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <a
            href={rep.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[48px] md:min-h-[32px] items-center gap-1 font-medium hover:underline"
            style={{ color: 'var(--accent)' }}
          >
            <span>{rep.source}</span>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>

          {onOpenArticle && (
            <button
              type="button"
              onClick={() => onOpenArticle(cluster)}
              className="min-h-[48px] md:min-h-[32px] rounded border px-2.5 py-1 text-[11px] font-medium"
              style={ELEVATED_CARD_STYLE}
            >
              Details
            </button>
          )}
        </div>
      </div>
    </article>
  );
};

import React, { useMemo } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Activity,
  AlertCircle,
  BarChart3,
  Briefcase,
  Calendar,
  CheckCircle2,
  ExternalLink,
  FileText,
  FileWarning,
  Globe,
  Loader2,
  Newspaper,
  Radio,
  UserCheck,
} from 'lucide-react';
import type { ChatCitation, ChatMessage } from '@meridian/shared';
import { GlassBadge } from '../glass';
import { Sparkline } from '../common/Sparkline';
import { formatSignedPercent } from '../../lib/format';

export interface ChatMessageItemProps {
  message: ChatMessage;
  isStreaming?: boolean;
  onNavigateCitation?: (citation: ChatCitation) => void;
  sparkline?: { label?: string; values: number[] };
}

interface ParsedSparklineBlock {
  label?: string;
  values: number[];
}

function tryParseSparklineJson(raw: string): ParsedSparklineBlock | null {
  try {
    const parsed = JSON.parse(raw.trim()) as {
      label?: unknown;
      values?: unknown;
    };
    if (
      parsed &&
      Array.isArray(parsed.values) &&
      parsed.values.length >= 2 &&
      parsed.values.every((v) => typeof v === 'number' && Number.isFinite(v))
    ) {
      return {
        label: typeof parsed.label === 'string' ? parsed.label : undefined,
        values: parsed.values as number[],
      };
    }
    return null;
  } catch {
    return null;
  }
}

function mapTokenKindToCitationKind(
  tokenKind: string,
): ChatCitation['kind'] | null {
  switch (tokenKind.toLowerCase()) {
    case 'news':
      return 'news';
    case 'triage':
    case 'alert':
      return 'triage';
    case 'sec_8k':
    case '8k':
      return 'sec_8k';
    case 'filing':
    case 'filing_13f':
    case '13f':
      return 'filing_13f';
    case 'insider':
    case 'form4':
      return 'form4';
    case 'chart':
      return 'chart';
    case 'portfolio':
      return 'portfolio';
    case 'calendar':
      return 'calendar';
    case 'web':
      return 'web';
    default:
      return null;
  }
}

function preprocessCitationTokens(
  content: string,
  citations: ChatCitation[],
): string {
  const tokenRegex =
    /\[\[(news|triage|alert|sec_8k|8k|filing|filing_13f|13f|insider|form4|chart|portfolio|calendar|web):([^\]]+)\]\]/gi;

  return content.replace(tokenRegex, (_full, rawKind: string, rawId: string) => {
    const targetId = rawId.trim();
    const mappedKind = mapTokenKindToCitationKind(rawKind);
    const index = citations.findIndex(
      (c) =>
        (c.id === targetId || c.targetId === targetId) &&
        (!mappedKind || c.kind === mappedKind),
    );
    if (index >= 0) {
      return `[${index + 1}](#meridian-citation:${index})`;
    }
    return `\`${rawKind.toUpperCase()}:${targetId}\``;
  });
}

function citationMeta(kind: ChatCitation['kind']): {
  tag: string;
  Icon: React.ComponentType<{ className?: string }>;
} {
  switch (kind) {
    case 'news':
      return { tag: 'News', Icon: Newspaper };
    case 'triage':
      return { tag: 'Triage', Icon: Radio };
    case 'sec_8k':
      return { tag: 'SEC 8-K', Icon: FileWarning };
    case 'filing_13f':
      return { tag: '13F', Icon: FileText };
    case 'form4':
      return { tag: 'Form 4', Icon: UserCheck };
    case 'chart':
      return { tag: 'Chart', Icon: BarChart3 };
    case 'portfolio':
      return { tag: 'Portfolio', Icon: Briefcase };
    case 'calendar':
      return { tag: 'Calendar', Icon: Calendar };
    case 'web':
      return { tag: 'Web', Icon: Globe };
    default:
      return { tag: 'Source', Icon: FileText };
  }
}

const InlineSparklineCard: React.FC<{
  label?: string;
  values: number[];
}> = ({ label, values }) => {
  const first = values[0];
  const last = values[values.length - 1];
  const pct =
    first && Math.abs(first) > 1e-9 ? ((last - first) / first) * 100 : 0;
  const isUp = last >= first;

  return (
    <div className="lg-reading-well my-2 rounded-[16px] p-3">
      <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]">
        <span className="font-medium text-[var(--text-secondary)]">
          {label || 'Price Trend'}
        </span>
        <span
          className={`font-mono font-semibold tabular-nums ${
            isUp ? 'text-[var(--gain-text)]' : 'text-[var(--loss-text)]'
          }`}
        >
          ${last.toFixed(2)} ({formatSignedPercent(pct, { withArrow: true })})
        </span>
      </div>
      <Sparkline
        data={values}
        width={240}
        height={40}
        positive={isUp}
        label={label || 'Inline trend sparkline'}
        className="w-full"
      />
    </div>
  );
};

export const ChatMessageItem: React.FC<ChatMessageItemProps> = ({
  message,
  isStreaming = false,
  onNavigateCitation,
  sparkline,
}) => {
  const isUser = message.role === 'user';
  const citations = message.citations ?? [];
  const toolCalls = message.toolCalls ?? [];

  const processedContent = useMemo(
    () =>
      isUser
        ? message.content
        : preprocessCitationTokens(message.content, citations),
    [isUser, message.content, citations],
  );

  const handleCitationActivate = (citation: ChatCitation): void => {
    if (onNavigateCitation) {
      onNavigateCitation(citation);
      return;
    }
    if (citation.url) {
      window.open(citation.url, '_blank', 'noopener,noreferrer');
    }
  };

  const markdownComponents: Components = useMemo(
    () => ({
      h1: ({ children }) => (
        <h3 className="mt-3 mb-1.5 text-sm font-semibold text-[var(--text-primary)] first:mt-0">
          {children}
        </h3>
      ),
      h2: ({ children }) => (
        <h3 className="mt-3 mb-1.5 text-sm font-semibold text-[var(--text-primary)] first:mt-0">
          {children}
        </h3>
      ),
      h3: ({ children }) => (
        <h4 className="mt-2.5 mb-1 text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)] first:mt-0">
          {children}
        </h4>
      ),
      p: ({ children }) => (
        <p className="my-1.5 text-[13px] leading-relaxed text-[var(--text-primary)] first:mt-0 last:mb-0">
          {children}
        </p>
      ),
      ul: ({ children }) => (
        <ul className="my-1.5 list-disc space-y-1 pl-4 text-[13px] leading-relaxed text-[var(--text-primary)]">
          {children}
        </ul>
      ),
      ol: ({ children }) => (
        <ol className="my-1.5 list-decimal space-y-1 pl-4 text-[13px] leading-relaxed text-[var(--text-primary)]">
          {children}
        </ol>
      ),
      li: ({ children }) => <li className="text-[13px]">{children}</li>,
      blockquote: ({ children }) => (
        <blockquote className="my-2 rounded-[14px] border-l-2 border-[var(--accent)] bg-[var(--glass-fill-subtle)] px-3 py-1.5 text-xs text-[var(--text-secondary)]">
          {children}
        </blockquote>
      ),
      table: ({ children }) => (
        <div className="lg-reading-well my-2 overflow-x-auto rounded-[14px]">
          <table className="w-full border-collapse text-left font-mono text-[11px] tabular-nums">
            {children}
          </table>
        </div>
      ),
      thead: ({ children }) => (
        <thead className="bg-[var(--glass-fill-subtle)] text-[var(--text-secondary)]">
          {children}
        </thead>
      ),
      th: ({ children }) => (
        <th className="border-b border-[var(--border-subtle)] px-2.5 py-1.5 font-semibold">
          {children}
        </th>
      ),
      td: ({ children }) => (
        <td className="border-b border-[var(--border-subtle)] px-2.5 py-1.5 text-[var(--text-primary)]">
          {children}
        </td>
      ),
      a: ({ href, children }) => {
        if (href && href.startsWith('#meridian-citation:')) {
          const idx = Number(href.slice('#meridian-citation:'.length));
          const citation = citations[idx];
          if (citation) {
            return (
              <button
                type="button"
                onClick={() => handleCitationActivate(citation)}
                title={citation.label}
                className="mx-0.5 inline-flex items-center rounded-full border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-1.5 py-0.5 align-baseline font-mono text-[10px] font-semibold text-[var(--accent)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--accent-fg)]"
              >
                [{children}]
              </button>
            );
          }
        }
        return (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-[var(--accent)] underline decoration-[var(--accent)]/50 underline-offset-2 hover:text-[var(--accent-hover)]"
          >
            {children}
          </a>
        );
      },
      code: ({ className, children }) => {
        const rawText = String(children ?? '');
        const matchLang = /language-([^\s]+)/.exec(className ?? '');
        const lang = matchLang?.[1];
        if (lang === 'meridian-sparkline') {
          const parsed = tryParseSparklineJson(rawText);
          if (parsed) {
            return (
              <InlineSparklineCard
                label={parsed.label}
                values={parsed.values}
              />
            );
          }
        }
        const isBlock = Boolean(lang) || rawText.includes('\n');
        if (isBlock) {
          return (
            <pre className="lg-reading-well my-2 overflow-x-auto rounded-[14px] p-2.5 font-mono text-[11px] text-[var(--text-primary)]">
              <code>{rawText}</code>
            </pre>
          );
        }
        return (
          <code className="rounded-full bg-[var(--glass-fill-subtle)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-primary)]">
            {children}
          </code>
        );
      },
    }),
    [citations, onNavigateCitation],
  );

  if (isUser) {
    return (
      <div className="flex justify-end">
        <div className="max-w-[88%] rounded-[22px] rounded-br-[8px] border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-4 py-2.5 text-[13px] leading-relaxed text-[var(--text-primary)]">
          <p className="whitespace-pre-wrap">{message.content}</p>
        </div>
      </div>
    );
  }

  return (
    <article
      className={`rounded-[22px] rounded-bl-[8px] border px-4 py-3 ${
        message.isError
          ? 'border-[var(--loss-border)] bg-[var(--loss-soft)]'
          : 'lg-reading-well'
      }`}
      aria-label="Assistant response"
    >
      {/* Header badge row */}
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
          <Activity
            className="h-3.5 w-3.5 text-[var(--accent)]"
            aria-hidden="true"
          />
          <span>Meridian Research</span>
          {message.deepAnalysis && (
            <GlassBadge size="xs" tone="accent">
              DEEP
            </GlassBadge>
          )}
        </div>
        {isStreaming && (
          <span className="inline-flex items-center gap-1 font-mono text-[10px] text-[var(--accent)]">
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            Streaming
          </span>
        )}
      </div>

      {/* Tool Call Pills */}
      {toolCalls.length > 0 && (
        <div
          className="mb-2.5 flex flex-wrap gap-1.5"
          aria-label="Tools executed"
        >
          {toolCalls.map((tc) => (
            <GlassBadge
              key={tc.id}
              title={tc.summary || tc.name}
              size="xs"
              tone={
                tc.status === 'error'
                  ? 'loss'
                  : tc.status === 'running'
                    ? 'accent'
                    : 'neutral'
              }
              icon={
                tc.status === 'running' ? (
                  <Loader2 className="h-2.5 w-2.5 animate-spin" />
                ) : tc.status === 'error' ? (
                  <AlertCircle className="h-2.5 w-2.5" />
                ) : (
                  <CheckCircle2 className="h-2.5 w-2.5 text-[var(--gain-text)]" />
                )
              }
            >
              <span className="font-mono text-[10px]">{tc.name}</span>
            </GlassBadge>
          ))}
        </div>
      )}

      {/* Markdown Body */}
      <div className="min-w-0 break-words">
        {processedContent.trim().length > 0 ? (
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            components={markdownComponents}
          >
            {processedContent}
          </ReactMarkdown>
        ) : isStreaming ? (
          <div className="space-y-1.5 py-1">
            <div className="skeleton-shimmer h-3 w-4/5 rounded-full" />
            <div className="skeleton-shimmer h-3 w-3/5 rounded-full" />
          </div>
        ) : null}
      </div>

      {/* Programmatic inline sparkline if supplied */}
      {sparkline && sparkline.values.length >= 2 && (
        <InlineSparklineCard
          label={sparkline.label}
          values={sparkline.values}
        />
      )}

      {/* Clickable Citation Chips */}
      {citations.length > 0 && (
        <div className="mt-3 border-t border-[var(--border-subtle)] pt-2">
          <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Grounded Sources ({citations.length})
          </div>
          <div className="flex flex-wrap gap-1.5">
            {citations.map((citation, idx) => {
              const { tag, Icon } = citationMeta(citation.kind);
              return (
                <button
                  key={`${citation.kind}:${citation.id}:${idx}`}
                  type="button"
                  onClick={() => handleCitationActivate(citation)}
                  className="lg-surface lg-surface-subtle inline-flex min-h-[34px] max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-left text-[11px] text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
                >
                  <span className="font-mono text-[10px] font-semibold text-[var(--accent)]">
                    [{idx + 1}]
                  </span>
                  <Icon
                    className="h-3 w-3 shrink-0 text-[var(--text-muted)]"
                    aria-hidden="true"
                  />
                  <span className="shrink-0 font-mono text-[10px] uppercase text-[var(--text-muted)]">
                    {tag}
                  </span>
                  <span className="truncate">{citation.label}</span>
                  {citation.url && !onNavigateCitation && (
                    <ExternalLink
                      className="h-2.5 w-2.5 shrink-0 text-[var(--text-muted)]"
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </article>
  );
};

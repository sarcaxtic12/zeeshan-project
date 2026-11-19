import React, { useMemo } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Activity,
  BarChart3,
  CheckCircle2,
  ExternalLink,
  FileText,
  Globe,
  Landmark,
  Loader2,
  Newspaper,
  TrendingUp,
  UserCheck,
  AlertCircle,
} from 'lucide-react';
import type { ChatCitation, ChatMessage } from '@meridian/shared';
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
    case 'filing':
    case 'filing_13f':
    case '13f':
      return 'filing_13f';
    case 'insider':
    case 'form4':
      return 'form4';
    case 'congress':
      return 'congress';
    case 'chart':
      return 'chart';
    case 'projection':
      return 'projection';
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
    /\[\[(news|filing|filing_13f|13f|insider|form4|congress|chart|projection|web):([^\]]+)\]\]/gi;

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
    case 'filing_13f':
      return { tag: '13F', Icon: FileText };
    case 'form4':
      return { tag: 'Form 4', Icon: UserCheck };
    case 'congress':
      return { tag: 'Congress', Icon: Landmark };
    case 'chart':
      return { tag: 'Chart', Icon: BarChart3 };
    case 'projection':
      return { tag: 'Projection', Icon: TrendingUp };
    case 'web':
      return { tag: 'Web', Icon: Globe };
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
    <div className="my-2 rounded-md border border-subtle bg-elevated p-2.5">
      <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]">
        <span className="font-medium text-secondary">
          {label || 'Price Trend'}
        </span>
        <span
          className={`font-mono tabular-nums font-semibold ${
            isUp ? 'text-gain-text' : 'text-loss-text'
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
        <h3 className="mt-3 mb-1.5 text-sm font-semibold text-primary first:mt-0">
          {children}
        </h3>
      ),
      h2: ({ children }) => (
        <h3 className="mt-3 mb-1.5 text-sm font-semibold text-primary first:mt-0">
          {children}
        </h3>
      ),
      h3: ({ children }) => (
        <h4 className="mt-2.5 mb-1 text-xs font-semibold uppercase tracking-wide text-secondary first:mt-0">
          {children}
        </h4>
      ),
      p: ({ children }) => (
        <p className="my-1.5 text-[13px] leading-relaxed text-primary first:mt-0 last:mb-0">
          {children}
        </p>
      ),
      ul: ({ children }) => (
        <ul className="my-1.5 list-disc space-y-1 pl-4 text-[13px] leading-relaxed text-primary">
          {children}
        </ul>
      ),
      ol: ({ children }) => (
        <ol className="my-1.5 list-decimal space-y-1 pl-4 text-[13px] leading-relaxed text-primary">
          {children}
        </ol>
      ),
      li: ({ children }) => <li className="text-[13px]">{children}</li>,
      blockquote: ({ children }) => (
        <blockquote className="my-2 rounded-r border-l-2 border-accent bg-elevated/80 px-2.5 py-1.5 text-xs text-secondary">
          {children}
        </blockquote>
      ),
      table: ({ children }) => (
        <div className="my-2 overflow-x-auto rounded-md border border-subtle">
          <table className="w-full border-collapse text-left font-mono text-[11px] tabular-nums">
            {children}
          </table>
        </div>
      ),
      thead: ({ children }) => (
        <thead className="bg-elevated text-secondary">{children}</thead>
      ),
      th: ({ children }) => (
        <th className="border-b border-subtle px-2.5 py-1.5 font-semibold">
          {children}
        </th>
      ),
      td: ({ children }) => (
        <td className="border-b border-subtle/60 px-2.5 py-1.5 text-primary">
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
                className="mx-0.5 inline-flex items-center rounded border border-accent/40 bg-accent-soft px-1.5 py-0.5 align-baseline font-mono text-[10px] font-semibold text-accent transition-colors hover:bg-accent hover:text-white"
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
            className="font-medium text-accent underline decoration-accent/50 underline-offset-2 hover:text-accent-hover"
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
            <pre className="my-2 overflow-x-auto rounded-md border border-subtle bg-input p-2.5 font-mono text-[11px] text-primary">
              <code>{rawText}</code>
            </pre>
          );
        }
        return (
          <code className="rounded bg-elevated px-1 py-0.5 font-mono text-[11px] text-primary">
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
        <div className="max-w-[88%] rounded-lg border border-accent/30 bg-accent-soft px-3.5 py-2.5 text-[13px] leading-relaxed text-primary">
          <p className="whitespace-pre-wrap">{message.content}</p>
        </div>
      </div>
    );
  }

  return (
    <article
      className={`rounded-lg border px-3.5 py-3 ${
        message.isError
          ? 'border-loss/40 bg-loss-soft/40'
          : 'border-subtle bg-surface'
      }`}
      aria-label="Assistant response"
    >
      {/* Header badge row */}
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-secondary">
          <Activity className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
          <span>Meridian Research</span>
          {message.deepAnalysis && (
            <span className="rounded border border-accent/40 bg-accent-soft px-1.5 py-0.5 font-mono text-[10px] font-semibold text-accent">
              DEEP
            </span>
          )}
        </div>
        {isStreaming && (
          <span className="inline-flex items-center gap-1 font-mono text-[10px] text-accent">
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
            <span
              key={tc.id}
              title={tc.summary || tc.name}
              className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[10px] ${
                tc.status === 'error'
                  ? 'border-loss/40 bg-loss-soft text-loss-text'
                  : tc.status === 'running'
                    ? 'border-accent/40 bg-accent-soft text-accent'
                    : 'border-subtle bg-elevated text-secondary'
              }`}
            >
              {tc.status === 'running' ? (
                <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
              ) : tc.status === 'error' ? (
                <AlertCircle className="h-2.5 w-2.5" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="h-2.5 w-2.5 text-gain-text" aria-hidden="true" />
              )}
              <span>{tc.name}</span>
            </span>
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
            <div className="skeleton-shimmer h-3 w-4/5" />
            <div className="skeleton-shimmer h-3 w-3/5" />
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
        <div className="mt-3 border-t border-subtle pt-2">
          <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted">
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
                  className="inline-flex min-h-[48px] max-w-full items-center gap-1.5 rounded-md border border-subtle bg-elevated px-2 py-1 text-left text-[11px] text-secondary transition-colors hover:border-accent hover:bg-hover hover:text-primary md:min-h-[32px]"
                >
                  <span className="font-mono text-[10px] font-semibold text-accent">
                    [{idx + 1}]
                  </span>
                  <Icon className="h-3 w-3 shrink-0 text-muted" aria-hidden="true" />
                  <span className="shrink-0 font-mono text-[10px] uppercase text-muted">
                    {tag}
                  </span>
                  <span className="truncate">{citation.label}</span>
                  {citation.url && !onNavigateCitation && (
                    <ExternalLink className="h-2.5 w-2.5 shrink-0 text-muted" aria-hidden="true" />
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

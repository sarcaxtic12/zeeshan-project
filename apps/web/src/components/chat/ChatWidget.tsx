import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  Cpu,
  Globe,
  MessageSquare,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type {
  ChatCitation,
  ChatMessage,
  ChatRequest,
  ChatStreamEvent,
  ChatWidgetProps,
  ScreenContextSnapshot,
} from '@meridian/shared';
import { GlassBadge, GlassButton } from '../glass';
import {
  getChatSuggestions,
  streamChat,
} from '../../lib/api';
import { formatDualPrice, formatSignedPercent } from '../../lib/format';
import { DisclaimerNote } from '../common/DisclaimerNote';
import { ChatMessageItem } from './ChatMessageItem';

const STORAGE_MESSAGES_KEY = 'meridian:chat:messages:v1';
const STORAGE_SESSION_KEY = 'meridian:chat:sessionId:v1';

function buildLocalFallbackSuggestions(
  context: ScreenContextSnapshot,
): string[] {
  const sym = context.activeSymbol?.trim().toUpperCase();
  if (sym) {
    const range = context.chartRange ?? '5Y';
    const chg = context.quote?.changePct ?? 0;
    const first =
      chg <= -0.75
        ? `Why did ${sym} dip today?`
        : chg >= 0.75
          ? `What is driving ${sym}'s move today?`
          : `Summarize today's key catalysts and price action for ${sym}.`;
    return [
      first,
      `Any recent SEC 8-K filings or Form 4 insider buys on ${sym}?`,
      `How does today's move compare to ${sym}'s ${range} trend?`,
      `Summarize top institutional 13F stakes in ${sym}.`,
    ];
  }

  const route = context.route || '/';
  if (route.startsWith('/smart-money')) {
    return [
      'Which stocks filed critical SEC 8-K events recently?',
      'Which stocks show Form 4 insider cluster buying?',
      'What are the largest recent 13F institutional position changes?',
      'Which tracked funds hold the biggest NVDA and MSFT stakes?',
    ];
  }
  if (route.startsWith('/portfolio')) {
    return [
      'Break down my portfolio concentration and top CAD/USD movers today.',
      'Are there any critical news alerts affecting my holdings?',
      'Which upcoming earnings or macro dates impact my portfolio?',
      'Compare my largest holding against the S&P 500 (^GSPC).',
    ];
  }
  if (route.startsWith('/news')) {
    return [
      'What are the highest-severity critical catalysts today?',
      'Any executive governance or supply-chain alerts on my watchlist?',
      'Summarize today’s breaking SEC 8-K disclosures.',
      'How is the macro strip (^GSPC, ^VIX, US10Y, USD/CAD) moving?',
    ];
  }
  return [
    'Give me a live market pulse: S&P 500, VIX, top movers, and USD/CAD FX.',
    'What critical news catalysts hit the Top 12 bellwethers today?',
    'Summarize my portfolio P&L and any upcoming earnings countdowns.',
    'Compare NVDA, MSFT, and AAPL over the 5Y range.',
  ];
}

function buildContextChipText(context: ScreenContextSnapshot): string {
  if (context.contextChipLabel && context.contextChipLabel.trim().length > 0) {
    return context.contextChipLabel.startsWith('Viewing:')
      ? context.contextChipLabel
      : `Viewing: ${context.contextChipLabel}`;
  }

  if (context.activeSymbol) {
    const parts = [context.activeSymbol.toUpperCase()];
    if (context.chartRange) {
      parts.push(`${context.chartRange} chart`);
    }
    if (context.visibleNews && context.visibleNews.length > 0) {
      parts.push(
        `${context.visibleNews.length} news ${
          context.visibleNews.length === 1 ? 'item' : 'items'
        }`,
      );
    } else if (
      typeof context.visibleFilingsCount === 'number' &&
      context.visibleFilingsCount > 0
    ) {
      parts.push(`${context.visibleFilingsCount} filings`);
    }
    return `Viewing: ${parts.join(' · ')}`;
  }

  const route = context.route || '/';
  if (route.startsWith('/news')) return 'Viewing: Critical News Radar';
  if (route.startsWith('/portfolio')) return 'Viewing: Personal Portfolio';
  if (route.startsWith('/funds/') || route.startsWith('/smart-money/funds/')) {
    return 'Viewing: 13F Fund Profile';
  }
  if (route.startsWith('/smart-money')) return 'Viewing: SEC Smart Money';
  if (route.startsWith('/watchlist')) return 'Viewing: Watchlist & Alerts';
  if (route.startsWith('/settings')) return 'Viewing: Settings & Telemetry';
  return 'Viewing: Command Center';
}

function makeMessageId(prefix: string): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function loadSavedMessages(): ChatMessage[] {
  try {
    if (typeof sessionStorage === 'undefined') return [];
    const raw = sessionStorage.getItem(STORAGE_MESSAGES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ChatMessage[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function getOrCreateSessionId(): string {
  try {
    if (typeof sessionStorage === 'undefined') return makeMessageId('sess');
    const existing = sessionStorage.getItem(STORAGE_SESSION_KEY);
    if (existing && existing.trim().length > 0) return existing;
    const created = makeMessageId('sess');
    sessionStorage.setItem(STORAGE_SESSION_KEY, created);
    return created;
  } catch {
    return makeMessageId('sess');
  }
}

export const ChatWidget: React.FC<ChatWidgetProps> = ({
  screenContext,
  isOpen: controlledOpen,
  onOpenChange,
  onNavigateCitation,
  suggestedQuestions: propSuggestions,
}) => {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const isOpen =
    controlledOpen !== undefined ? controlledOpen : uncontrolledOpen;

  const setOpen = useCallback(
    (next: boolean) => {
      if (controlledOpen === undefined) {
        setUncontrolledOpen(next);
      }
      onOpenChange?.(next);
    },
    [controlledOpen, onOpenChange],
  );

  const [messages, setMessages] = useState<ChatMessage[]>(() =>
    loadSavedMessages(),
  );
  const [input, setInput] = useState('');
  const [deepAnalysis, setDeepAnalysis] = useState(false);
  const [enableGoogleSearch, setEnableGoogleSearch] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [remoteSuggestions, setRemoteSuggestions] = useState<string[] | null>(
    null,
  );
  const [footerDisclaimer, setFooterDisclaimer] = useState(
    'Not financial advice. Grounded strictly in verified live Meridian feeds & Gemini Free Tier.',
  );

  const sessionIdRef = useRef<string>(getOrCreateSessionId());
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem(
          STORAGE_MESSAGES_KEY,
          JSON.stringify(messages.slice(-40)),
        );
      }
    } catch {
      // ignore sessionStorage quota errors
    }
  }, [messages]);

  useEffect(() => {
    if (!isOpen) return;
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, isOpen, isStreaming]);

  useEffect(() => {
    if (isOpen) {
      const timer = setTimeout(() => {
        inputRef.current?.focus();
      }, 120);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, setOpen]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const contextKey = `${screenContext.route}|${screenContext.activeSymbol ?? ''}|${screenContext.chartRange ?? ''}|${screenContext.visibleNews?.length ?? 0}`;

  useEffect(() => {
    if (propSuggestions && propSuggestions.length > 0) {
      return;
    }
    let cancelled = false;
    const controller = new AbortController();

    getChatSuggestions(screenContext, controller.signal)
      .then((suggestions) => {
        if (!cancelled && suggestions.length > 0) {
          setRemoteSuggestions(suggestions);
        }
      })
      .catch(() => {
        // Keep local context-aware suggestions when offline
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [contextKey, propSuggestions]);

  const activeSuggestions = useMemo(() => {
    if (propSuggestions && propSuggestions.length > 0) {
      return propSuggestions;
    }
    if (remoteSuggestions && remoteSuggestions.length > 0) {
      return remoteSuggestions;
    }
    return buildLocalFallbackSuggestions(screenContext);
  }, [propSuggestions, remoteSuggestions, screenContext]);

  const contextChipText = useMemo(
    () => buildContextChipText(screenContext),
    [screenContext],
  );

  const stopGeneration = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsStreaming(false);
  }, []);

  const streamConversation = useCallback(
    async (conversationHistory: ChatMessage[]) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const assistantId = makeMessageId('asst');
      const placeholderAssistant: ChatMessage = {
        id: assistantId,
        role: 'assistant',
        content: '',
        createdAt: new Date().toISOString(),
        deepAnalysis,
        toolCalls: [],
        citations: [],
      };

      setMessages([...conversationHistory, placeholderAssistant]);
      setIsStreaming(true);

      const payload: ChatRequest = {
        sessionId: sessionIdRef.current,
        messages: conversationHistory
          .filter(
            (m): m is ChatMessage & { role: 'user' | 'assistant' } =>
              (m.role === 'user' || m.role === 'assistant') &&
              m.content.trim().length > 0 &&
              !m.isError,
          )
          .slice(-14)
          .map((m) => ({ role: m.role, content: m.content })),
        context: screenContext,
        deepAnalysis,
        enableGoogleSearch,
      };

      const applyEvent = (event: ChatStreamEvent): void => {
        switch (event.type) {
          case 'token':
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, content: m.content + event.delta }
                  : m,
              ),
            );
            break;
          case 'tool_call':
          case 'tool_result':
            setMessages((prev) =>
              prev.map((m) => {
                if (m.id !== assistantId) return m;
                const existing = m.toolCalls ?? [];
                const idx = existing.findIndex(
                  (t) => t.id === event.toolCall.id,
                );
                const nextCalls =
                  idx >= 0
                    ? existing.map((t, i) => (i === idx ? event.toolCall : t))
                    : [...existing, event.toolCall];
                return { ...m, toolCalls: nextCalls };
              }),
            );
            break;
          case 'citations':
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, citations: event.citations } : m,
              ),
            );
            break;
          case 'suggested_questions':
            if (event.questions.length > 0) {
              setRemoteSuggestions(event.questions);
            }
            break;
          case 'done':
            if (event.disclaimer) {
              setFooterDisclaimer(event.disclaimer);
            }
            break;
          case 'error':
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      isError: true,
                      content:
                        m.content.trim().length > 0
                          ? `${m.content}\n\n> **Error:** ${event.error}`
                          : event.error,
                    }
                  : m,
              ),
            );
            break;
        }
      };

      try {
        await streamChat(payload, {
          onEvent: applyEvent,
          signal: controller.signal,
        });
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }
        const msg =
          err instanceof Error
            ? err.message
            : 'Unable to reach Meridian AI endpoint.';
        applyEvent({ type: 'error', error: msg });
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        setIsStreaming(false);
      }
    },
    [deepAnalysis, enableGoogleSearch, screenContext],
  );

  const sendMessage = useCallback(
    async (textOverride?: string) => {
      const trimmed = (textOverride ?? input).trim();
      if (!trimmed || isStreaming) {
        return;
      }
      if (!textOverride) {
        setInput('');
      }
      const userMessage: ChatMessage = {
        id: makeMessageId('usr'),
        role: 'user',
        content: trimmed,
        createdAt: new Date().toISOString(),
      };
      const nextHistory = [...messages, userMessage];
      await streamConversation(nextHistory);
    },
    [input, isStreaming, messages, streamConversation],
  );

  const handleRegenerate = useCallback(async () => {
    if (isStreaming || messages.length === 0) return;
    const lastUserIndex = messages
      .map((m, idx) => (m.role === 'user' ? idx : -1))
      .filter((idx) => idx >= 0)
      .pop();
    if (lastUserIndex === undefined) return;
    const baseHistory = messages.slice(0, lastUserIndex + 1);
    await streamConversation(baseHistory);
  }, [isStreaming, messages, streamConversation]);

  const handleClear = useCallback(() => {
    stopGeneration();
    setMessages([]);
    try {
      sessionStorage.removeItem(STORAGE_MESSAGES_KEY);
    } catch {
      // ignore
    }
  }, [stopGeneration]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendMessage();
    }
  };

  const handleCitation = (citation: ChatCitation): void => {
    if (onNavigateCitation) {
      onNavigateCitation(citation);
      if (typeof window !== 'undefined' && window.innerWidth < 768) {
        setOpen(false);
      }
      return;
    }
    if (citation.url) {
      window.open(citation.url, '_blank', 'noopener,noreferrer');
    }
  };

  const quotePreview = screenContext.quote
    ? formatDualPrice(
        screenContext.quote.priceUsd,
        screenContext.quote.fxRate,
        screenContext.primaryCurrency ?? 'USD',
      )
    : null;

  const quota = screenContext.quotaRemaining;
  const canRegenerate =
    !isStreaming && messages.some((m) => m.role === 'user');

  return (
    <>
      {/* Desktop Floating Liquid Glass Launcher Capsule */}
      {!isOpen && (
        <GlassButton
          variant="primary"
          size="md"
          onClick={() => setOpen(true)}
          aria-label="Open Meridian AI Research Assistant"
          data-testid="chat-launcher-button"
          leftIcon={<MessageSquare className="h-4 w-4" aria-hidden="true" />}
          className="fixed bottom-6 right-6 z-40 hidden shadow-dock lg:inline-flex"
        >
          Research AI
        </GlassButton>
      )}

      {/* Floating Liquid Glass Side Sheet (Desktop) / Bottom Sheet (Mobile) */}
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-end p-2 md:items-stretch md:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Meridian AI Research Assistant"
          data-testid="chat-widget-panel"
        >
          <div
            className="fixed inset-0 bg-[var(--glass-scrim)] backdrop-blur-md transition-opacity"
            onClick={() => setOpen(false)}
            aria-hidden="true"
          />

          <section className="lg-surface lg-surface-elevated animate-enter relative z-10 flex h-[88vh] w-full flex-col overflow-hidden rounded-[32px] shadow-overlay md:h-full md:w-[448px] lg:w-[480px]">
            <span
              aria-hidden="true"
              className="lg-specular-layer rounded-[32px]"
            />
            <span
              aria-hidden="true"
              className="lg-specular-rim rounded-[32px]"
            />

            {/* Mobile pill handle */}
            <div
              className="relative z-10 flex justify-center pt-2 md:hidden"
              aria-hidden="true"
            >
              <div className="h-1 w-10 rounded-full bg-[var(--border-strong)]" />
            </div>

            {/* Header */}
            <header className="relative z-10 flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--accent)]/35 bg-[var(--accent-soft)] text-[var(--accent)]">
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h2 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                    Meridian Research AI
                  </h2>
                  <p className="truncate font-mono text-[10px] text-[var(--text-secondary)]">
                    {deepAnalysis
                      ? 'Deep Analysis · Gemini Flash'
                      : 'Fast Mode · Gemini Free Tier'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                {messages.length > 0 && (
                  <GlassButton
                    size="xs"
                    shape="circle"
                    variant="subtle"
                    onClick={handleClear}
                    aria-label="Clear chat history"
                    title="Clear chat history"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </GlassButton>
                )}
                <GlassButton
                  size="xs"
                  shape="circle"
                  variant="subtle"
                  onClick={() => setOpen(false)}
                  aria-label="Close AI Research Assistant"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </GlassButton>
              </div>
            </header>

            {/* Context Chip + Quota Pill + Model Controls */}
            <div className="relative z-10 space-y-2 border-b border-[var(--border-subtle)] px-4 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  data-testid="chat-context-chip"
                  className="lg-surface lg-surface-subtle inline-flex max-w-full items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium text-[var(--text-primary)]"
                >
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]"
                    aria-hidden="true"
                  />
                  <span className="truncate">{contextChipText}</span>
                </div>

                {screenContext.quote && quotePreview && (
                  <div className="flex items-center gap-1.5 font-mono text-[11px] tabular-nums">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {quotePreview.primary}
                    </span>
                    <span className="text-[var(--text-muted)]">
                      ({quotePreview.secondary})
                    </span>
                    <span
                      className={
                        screenContext.quote.changePct > 0
                          ? 'text-[var(--gain-text)]'
                          : screenContext.quote.changePct < 0
                            ? 'text-[var(--loss-text)]'
                            : 'text-[var(--text-secondary)]'
                      }
                    >
                      {formatSignedPercent(screenContext.quote.changePct, {
                        withArrow: true,
                      })}
                    </span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  className="lg-surface lg-surface-subtle inline-flex rounded-full p-0.5 text-[11px]"
                  role="group"
                  aria-label="Analysis depth mode"
                >
                  <button
                    type="button"
                    onClick={() => setDeepAnalysis(false)}
                    aria-pressed={!deepAnalysis}
                    className={`inline-flex min-h-[30px] items-center gap-1 rounded-full px-2.5 font-medium transition-colors ${
                      !deepAnalysis
                        ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Zap className="h-3 w-3" aria-hidden="true" />
                    <span>Fast</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeepAnalysis(true)}
                    aria-pressed={deepAnalysis}
                    className={`inline-flex min-h-[30px] items-center gap-1 rounded-full px-2.5 font-medium transition-colors ${
                      deepAnalysis
                        ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Cpu className="h-3 w-3" aria-hidden="true" />
                    <span>Deep Analysis</span>
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setEnableGoogleSearch((v) => !v)}
                    aria-pressed={enableGoogleSearch}
                    className={`inline-flex min-h-[30px] items-center gap-1.5 rounded-full border px-3 text-[11px] font-medium transition-colors ${
                      enableGoogleSearch
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border-subtle)] bg-[var(--glass-fill-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Web Search</span>
                  </button>

                  {quota && (
                    <GlassBadge
                      size="xs"
                      tone={
                        quota.chatPaused
                          ? 'loss'
                          : quota.chatRemaining < 20
                            ? 'warn'
                            : 'gain'
                      }
                      data-testid="chat-quota-pill"
                    >
                      {quota.chatPaused
                        ? 'Paused (70/30 Guard)'
                        : `${quota.chatRemaining}/${quota.chatCapDaily} left`}
                    </GlassBadge>
                  )}
                </div>
              </div>
            </div>

            {/* Messages Thread */}
            <div
              ref={scrollRef}
              className="relative z-10 flex-1 space-y-3 overflow-y-auto px-4 py-3.5"
            >
              {messages.length === 0 ? (
                <div className="space-y-4">
                  <div className="lg-reading-well rounded-[20px] p-4">
                    <div className="mb-1 text-xs font-semibold text-[var(--text-primary)]">
                      Context-Aware Equity, Portfolio &amp; Catalyst Research
                    </div>
                    <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                      Ask about live USD/CAD moves, your portfolio P&amp;L,
                      breaking Gemini-triaged critical news, SEC 8-K
                      disclosures, Form 4 insider clusters, or 13F fund moves.
                    </p>
                  </div>

                  <div>
                    <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Suggested Prompts
                    </div>
                    <div className="flex flex-col gap-2">
                      {activeSuggestions.map((question) => (
                        <button
                          key={question}
                          type="button"
                          onClick={() => void sendMessage(question)}
                          className="lg-surface lg-surface-subtle min-h-[44px] w-full rounded-[18px] px-3.5 py-2 text-left text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--bg-hover)]"
                        >
                          {question}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  {messages.map((msg, idx) => (
                    <ChatMessageItem
                      key={msg.id}
                      message={msg}
                      isStreaming={
                        isStreaming &&
                        idx === messages.length - 1 &&
                        msg.role === 'assistant'
                      }
                      onNavigateCitation={handleCitation}
                    />
                  ))}

                  {!isStreaming && activeSuggestions.length > 0 && (
                    <div className="pt-1">
                      <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                        Suggested Follow-Ups
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {activeSuggestions.slice(0, 3).map((question) => (
                          <button
                            key={question}
                            type="button"
                            onClick={() => void sendMessage(question)}
                            className="lg-surface lg-surface-subtle rounded-full px-3 py-1.5 text-left text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
                          >
                            {question}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Composer Footer */}
            <footer className="relative z-10 border-t border-[var(--border-subtle)] px-4 py-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                {isStreaming ? (
                  <GlassButton
                    size="xs"
                    variant="loss"
                    onClick={stopGeneration}
                    leftIcon={<Square className="h-3 w-3" aria-hidden="true" />}
                  >
                    Stop Generating
                  </GlassButton>
                ) : canRegenerate ? (
                  <GlassButton
                    size="xs"
                    variant="subtle"
                    onClick={() => void handleRegenerate()}
                    leftIcon={
                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    }
                  >
                    Regenerate
                  </GlassButton>
                ) : (
                  <span />
                )}

                <DisclaimerNote text={footerDisclaimer} />
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendMessage();
                }}
                className="flex items-end gap-2"
              >
                <textarea
                  ref={inputRef}
                  rows={1}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      setOpen(false);
                      return;
                    }
                    handleKeyDown(e);
                  }}
                  placeholder="Ask about quotes, 8-K, or portfolio…"
                  aria-label="Ask Meridian Research AI"
                  className="max-h-28 min-h-[44px] flex-1 resize-none rounded-[22px] border border-[var(--border-strong)] bg-[var(--bg-input)] px-3.5 py-2.5 text-xs leading-snug text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                />

                <GlassButton
                  type="submit"
                  variant="primary"
                  shape="circle"
                  size="md"
                  disabled={isStreaming || input.trim().length === 0}
                  aria-label="Send message"
                >
                  <ArrowUp className="h-4 w-4" aria-hidden="true" />
                </GlassButton>
              </form>
            </footer>
          </section>
        </div>
      )}
    </>
  );
};

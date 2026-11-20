import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  Cpu,
  Globe,
  MessageSquare,
  RotateCcw,
  Square,
  Terminal,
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
import { apiPost, buildApiUrl, getClientHeaders } from '../../lib/api';
import { formatDualPrice, formatSignedPercent } from '../../lib/format';
import { DisclaimerNote } from '../common/DisclaimerNote';
import { ChatMessageItem } from './ChatMessageItem';

const STORAGE_MESSAGES_KEY = 'meridian:chat:messages:v1';
const STORAGE_SESSION_KEY = 'meridian:chat:sessionId:v1';

function buildLocalFallbackSuggestions(context: ScreenContextSnapshot): string[] {
  const sym = context.activeSymbol?.trim().toUpperCase();
  if (sym) {
    const range = context.chartRange ?? '5Y';
    const chg = context.quote?.changePct ?? 0;
    const first =
      chg <= -0.75
        ? `Why did ${sym} dip today?`
        : chg >= 0.75
          ? `What is driving ${sym}'s move today?`
          : `Summarize today's key news and price action for ${sym}.`;
    return [
      first,
      `Summarize the latest 13F institutional moves on ${sym}.`,
      `How does today's trajectory compare to ${sym}'s ${range} trend?`,
      `Have any insiders or politicians traded ${sym} recently?`,
    ];
  }

  const route = context.route || '/';
  if (route.startsWith('/smart-money')) {
    return [
      'Which stocks have notable Form 4 insider cluster buying recently?',
      'Summarize the latest congressional STOCK Act trades.',
      'What are the largest recent 13F institutional position changes?',
      'Which funds hold the largest mega-cap tech stakes?',
    ];
  }
  if (route.startsWith('/news')) {
    return [
      'What are the biggest market-moving news catalysts today?',
      'Which Top 100 stocks have the largest sentiment swings right now?',
      'Summarize today’s earnings and analyst rating headlines.',
      'How is the S&P 500 (^GSPC) performing today?',
    ];
  }
  return [
    'Give me a live market overview: S&P 500, top gainers, and USD/CAD FX.',
    'Which Top 100 stocks have the biggest sentiment movers today?',
    'Have any insiders or politicians made notable trades recently?',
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
  if (route.startsWith('/news')) return 'Viewing: Live News Feed';
  if (route.startsWith('/smart-money/funds/')) return 'Viewing: 13F Fund Profile';
  if (route.startsWith('/smart-money')) return 'Viewing: Smart Money';
  if (route.startsWith('/watchlist')) return 'Viewing: Watchlist & Alerts';
  if (route.startsWith('/settings')) return 'Viewing: Settings';
  return 'Viewing: Market Overview';
}

function makeMessageId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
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
  const isOpen = controlledOpen !== undefined ? controlledOpen : uncontrolledOpen;

  const setOpen = useCallback(
    (next: boolean) => {
      if (controlledOpen === undefined) {
        setUncontrolledOpen(next);
      }
      onOpenChange?.(next);
    },
    [controlledOpen, onOpenChange],
  );

  const [messages, setMessages] = useState<ChatMessage[]>(() => loadSavedMessages());
  const [input, setInput] = useState('');
  const [deepAnalysis, setDeepAnalysis] = useState(false);
  const [enableGoogleSearch, setEnableGoogleSearch] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [remoteSuggestions, setRemoteSuggestions] = useState<string[] | null>(
    null,
  );
  const [footerDisclaimer, setFooterDisclaimer] = useState(
    'Not financial advice. Grounded in Meridian live feeds.',
  );

  const sessionIdRef = useRef<string>(getOrCreateSessionId());
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  // Persist session chat messages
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

  // Auto-scroll to bottom on message updates
  useEffect(() => {
    if (!isOpen) return;
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, isOpen, isStreaming]);

  // Focus input when opened
  useEffect(() => {
    if (isOpen) {
      const timer = setTimeout(() => {
        inputRef.current?.focus();
      }, 120);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [isOpen]);

  // Escape key closes drawer/sheet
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

  // Abort active stream on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // Fetch context-aware suggestions when screen context key attributes change
  const contextKey = `${screenContext.route}|${screenContext.activeSymbol ?? ''}|${screenContext.chartRange ?? ''}|${screenContext.visibleNews?.length ?? 0}`;

  useEffect(() => {
    if (propSuggestions && propSuggestions.length > 0) {
      return;
    }
    let cancelled = false;
    const controller = new AbortController();

    apiPost<{ suggestions: string[] }>(
      '/api/chat/suggestions',
      { screenContext },
      { signal: controller.signal },
    )
      .then((res) => {
        if (!cancelled && Array.isArray(res?.suggestions) && res.suggestions.length > 0) {
          setRemoteSuggestions(res.suggestions);
        }
      })
      .catch(() => {
        // Silently keep local context-aware suggestions when offline or unmounted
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
          case 'token': {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, content: m.content + event.delta }
                  : m,
              ),
            );
            break;
          }
          case 'tool_call': {
            setMessages((prev) =>
              prev.map((m) => {
                if (m.id !== assistantId) return m;
                const existing = m.toolCalls ?? [];
                const idx = existing.findIndex((t) => t.id === event.toolCall.id);
                const nextCalls =
                  idx >= 0
                    ? existing.map((t, i) => (i === idx ? event.toolCall : t))
                    : [...existing, event.toolCall];
                return { ...m, toolCalls: nextCalls };
              }),
            );
            break;
          }
          case 'tool_result': {
            setMessages((prev) =>
              prev.map((m) => {
                if (m.id !== assistantId) return m;
                const existing = m.toolCalls ?? [];
                const idx = existing.findIndex((t) => t.id === event.toolCall.id);
                const nextCalls =
                  idx >= 0
                    ? existing.map((t, i) => (i === idx ? event.toolCall : t))
                    : [...existing, event.toolCall];
                return { ...m, toolCalls: nextCalls };
              }),
            );
            break;
          }
          case 'citations': {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, citations: event.citations } : m,
              ),
            );
            break;
          }
          case 'suggested_questions': {
            if (event.questions.length > 0) {
              setRemoteSuggestions(event.questions);
            }
            break;
          }
          case 'done': {
            if (event.disclaimer) {
              setFooterDisclaimer(event.disclaimer);
            }
            break;
          }
          case 'error': {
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
        }
      };

      try {
        const res = await fetch(buildApiUrl('/api/chat/stream'), {
          method: 'POST',
          headers: getClientHeaders({
            Accept: 'text/event-stream',
            'Content-Type': 'application/json',
          }),
          body: JSON.stringify(payload),
          signal: controller.signal,
        });

        if (!res.ok) {
          let errMsg = `AI service unavailable (HTTP ${res.status})`;
          try {
            const body = (await res.json()) as { error?: string };
            if (body?.error) errMsg = body.error;
          } catch {
            // ignore non-json error response
          }
          applyEvent({ type: 'error', error: errMsg });
          return;
        }

        if (!res.body) {
          const text = await res.text();
          for (const block of text.split('\n\n')) {
            const line = block.trim();
            if (line.startsWith('data:')) {
              try {
                applyEvent(JSON.parse(line.slice(5).trim()) as ChatStreamEvent);
              } catch {
                // ignore malformed SSE line
              }
            }
          }
          return;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const blocks = buffer.split('\n\n');
          buffer = blocks.pop() ?? '';

          for (const block of blocks) {
            const lines = block
              .split('\n')
              .map((l) => l.trim())
              .filter((l) => l.startsWith('data:'));
            for (const line of lines) {
              const rawJson = line.slice(5).trim();
              if (!rawJson) continue;
              try {
                const evt = JSON.parse(rawJson) as ChatStreamEvent;
                applyEvent(evt);
              } catch {
                // ignore partial/malformed SSE JSON
              }
            }
          }
        }

        if (buffer.trim().startsWith('data:')) {
          try {
            const evt = JSON.parse(
              buffer.trim().slice(5).trim(),
            ) as ChatStreamEvent;
            applyEvent(evt);
          } catch {
            // ignore trailing fragment
          }
        }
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

  const canRegenerate =
    !isStreaming && messages.some((m) => m.role === 'user');

  return (
    <>
      {/* Desktop Floating Launcher Button (mobile uses opaque top-bar Research AI button to prevent table row overlap) */}
      {!isOpen && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open Meridian AI Research Assistant"
          data-testid="chat-launcher-button"
          className="fixed bottom-6 right-6 z-40 hidden items-center gap-2 rounded-md border border-accent bg-accent px-3.5 py-2.5 text-xs font-semibold text-accent-fg shadow-overlay transition-colors hover:bg-accent-hover lg:inline-flex"
        >
          <MessageSquare className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Research AI</span>
        </button>
      )}

      {/* Backdrop + Side Panel (Desktop) / Bottom Sheet (Mobile) */}
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-end md:items-stretch"
          role="dialog"
          aria-modal="true"
          aria-label="Meridian AI Research Assistant"
          data-testid="chat-widget-panel"
        >
          {/* Dimmed backdrop */}
          <div
            className="fixed inset-0 bg-black/55 transition-opacity"
            onClick={() => setOpen(false)}
            aria-hidden="true"
          />

          {/* Panel Container */}
          <section className="animate-enter relative z-10 flex h-[88vh] w-full flex-col rounded-t-md border-t border-strong bg-canvas shadow-overlay md:h-full md:w-[440px] md:rounded-none md:border-l md:border-t-0 lg:w-[468px]">
            {/* Mobile drag handle indicator */}
            <div className="flex justify-center pt-1.5 md:hidden" aria-hidden="true">
              <div className="h-1 w-10 rounded-sm bg-strong" />
            </div>

            {/* Header */}
            <header className="flex items-center justify-between gap-2 border-b border-subtle bg-surface px-3.5 py-2 md:px-4 md:py-3">
              <div className="flex min-w-0 items-center gap-2">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-accent/40 bg-accent-soft text-accent md:h-8 md:w-8">
                  <Terminal className="h-4 w-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h2 className="truncate text-sm font-semibold text-primary">
                    Meridian Research AI
                  </h2>
                  <p className="truncate font-mono text-[10px] text-secondary">
                    {deepAnalysis
                      ? 'Deep Analysis · Gemini Pro'
                      : 'Fast Mode · Gemini Flash'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1">
                {messages.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClear}
                    aria-label="Clear chat history"
                    title="Clear chat history"
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded border border-transparent text-secondary transition-colors hover:border-subtle hover:bg-hover hover:text-primary md:min-h-[38px] md:min-w-[38px]"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close AI Research Assistant"
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded border border-subtle bg-elevated text-secondary transition-colors hover:border-strong hover:text-primary md:min-h-[38px] md:min-w-[38px]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </header>

            {/* Context Chip + Model & Grounding Controls (opaque) */}
            <div className="space-y-1.5 border-b border-subtle bg-surface px-3.5 py-2 md:space-y-2 md:px-4 md:py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  data-testid="chat-context-chip"
                  className="inline-flex max-w-full items-center gap-1.5 rounded border border-subtle bg-elevated px-2.5 py-1 text-[11px] font-medium text-primary"
                >
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent"
                    aria-hidden="true"
                  />
                  <span className="truncate">{contextChipText}</span>
                </div>

                {screenContext.quote && quotePreview && (
                  <div className="flex items-center gap-1.5 font-mono text-[11px] tabular-nums">
                    <span className="font-semibold text-primary">
                      {quotePreview.primary}
                    </span>
                    <span className="text-muted">({quotePreview.secondary})</span>
                    <span
                      className={
                        screenContext.quote.changePct > 0
                          ? 'text-gain-text'
                          : screenContext.quote.changePct < 0
                            ? 'text-loss-text'
                            : 'text-secondary'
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
                {/* Fast vs Deep Analysis Segmented Toggle */}
                <div
                  className="inline-flex rounded border border-subtle bg-elevated p-0.5 text-[11px]"
                  role="group"
                  aria-label="Analysis depth mode"
                >
                  <button
                    type="button"
                    onClick={() => setDeepAnalysis(false)}
                    aria-pressed={!deepAnalysis}
                    className={`inline-flex min-h-[36px] items-center gap-1 rounded-sm px-2.5 font-medium transition-colors md:min-h-[30px] ${
                      !deepAnalysis
                        ? 'bg-accent text-accent-fg'
                        : 'text-secondary hover:text-primary'
                    }`}
                  >
                    <Zap className="h-3 w-3" aria-hidden="true" />
                    <span>Fast</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeepAnalysis(true)}
                    aria-pressed={deepAnalysis}
                    className={`inline-flex min-h-[36px] items-center gap-1 rounded-sm px-2.5 font-medium transition-colors md:min-h-[30px] ${
                      deepAnalysis
                        ? 'bg-accent text-accent-fg'
                        : 'text-secondary hover:text-primary'
                    }`}
                  >
                    <Cpu className="h-3 w-3" aria-hidden="true" />
                    <span>Deep Analysis</span>
                  </button>
                </div>

                {/* Google Search Grounding Toggle */}
                <button
                  type="button"
                  onClick={() => setEnableGoogleSearch((v) => !v)}
                  aria-pressed={enableGoogleSearch}
                  className={`inline-flex min-h-[36px] items-center gap-1.5 rounded border px-2.5 text-[11px] font-medium transition-colors md:min-h-[32px] ${
                    enableGoogleSearch
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-subtle bg-elevated text-secondary hover:border-strong hover:text-primary'
                  }`}
                >
                  <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Web Search</span>
                </button>
              </div>
            </div>

            {/* Messages Thread */}
            <div
              ref={scrollRef}
              className="flex-1 space-y-3 overflow-y-auto px-3.5 py-3 md:px-4 md:py-4"
            >
              {messages.length === 0 ? (
                <div className="space-y-4">
                  <div className="rounded border border-subtle bg-surface p-3.5">
                    <div className="mb-1 text-xs font-semibold text-primary">
                      Context-Aware Equity &amp; Filing Research
                    </div>
                    <p className="text-xs leading-relaxed text-secondary">
                      Ask about live USD/CAD moves, 5Y drawdown profiles, news
                      catalysts, Wall Street consensus vs. P10/P50/P90 models,
                      or SEC 13F, Form 4, and congressional activity.
                    </p>
                  </div>

                  <div>
                    <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted">
                      Suggested Prompts
                    </div>
                    <div className="flex flex-col gap-2">
                      {activeSuggestions.map((question) => (
                        <button
                          key={question}
                          type="button"
                          onClick={() => void sendMessage(question)}
                          className="min-h-[48px] w-full rounded-md border border-subtle bg-surface px-3 py-2 text-left text-xs font-medium text-primary transition-colors hover:border-accent hover:bg-hover md:min-h-[44px]"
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

                  {/* Compact horizontal suggested follow-up chips */}
                  {!isStreaming && activeSuggestions.length > 0 && (
                    <div className="pt-1">
                      <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted">
                        Suggested Follow-Ups
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {activeSuggestions.slice(0, 3).map((question) => (
                          <button
                            key={question}
                            type="button"
                            onClick={() => void sendMessage(question)}
                            className="min-h-[48px] rounded-md border border-subtle bg-elevated px-2.5 py-1 text-left text-[11px] text-secondary transition-colors hover:border-accent hover:bg-hover hover:text-primary md:min-h-[34px]"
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

            {/* Composer & Controls Footer */}
            <footer
              className="border-t border-subtle bg-surface px-4 py-3"
              style={{ paddingBottom: 'calc(0.75rem + var(--safe-bottom))' }}
            >
              {/* Stop / Regenerate action bar */}
              {(isStreaming || canRegenerate) && (
                <div className="mb-2 flex items-center justify-end gap-2">
                  {isStreaming && (
                    <button
                      type="button"
                      onClick={stopGeneration}
                      className="inline-flex min-h-[48px] items-center gap-1.5 rounded-md border border-loss/40 bg-loss-soft px-2.5 py-1 text-[11px] font-semibold text-loss-text transition-colors hover:border-loss md:min-h-[36px]"
                    >
                      <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                      <span>Stop Generating</span>
                    </button>
                  )}
                  {canRegenerate && (
                    <button
                      type="button"
                      onClick={() => void handleRegenerate()}
                      className="inline-flex min-h-[48px] items-center gap-1.5 rounded-md border border-subtle bg-elevated px-2.5 py-1 text-[11px] font-medium text-secondary transition-colors hover:border-strong hover:text-primary md:min-h-[36px]"
                    >
                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                      <span>Regenerate</span>
                    </button>
                  )}
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendMessage();
                }}
                className="flex items-end gap-2"
              >
                <label htmlFor="meridian-chat-input" className="sr-only">
                  Ask Meridian Research AI
                </label>
                <textarea
                  ref={inputRef}
                  id="meridian-chat-input"
                  rows={2}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder={
                    screenContext.activeSymbol
                      ? `Ask about ${screenContext.activeSymbol} news, 13F, insiders, or trend…`
                      : 'Ask about markets, stocks, news, or Smart Money…'
                  }
                  className="min-h-[48px] max-h-28 flex-1 resize-none rounded-md border border-subtle bg-input px-3 py-2 text-[13px] text-primary placeholder:text-muted focus:border-accent focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={isStreaming || input.trim().length === 0}
                  aria-label="Send message"
                  className="touch-target inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded bg-accent text-accent-fg transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <ArrowUp className="h-4 w-4" aria-hidden="true" />
                </button>
              </form>

              <div className="mt-2">
                <DisclaimerNote text={footerDisclaimer} />
              </div>
            </footer>
          </section>
        </div>
      )}
    </>
  );
};

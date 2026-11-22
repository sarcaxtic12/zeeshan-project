// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import React from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ChatCitation,
  ChatMessage,
  ChatStreamEvent,
  ScreenContextSnapshot,
} from '@meridian/shared';
import { ChatMessageItem } from '../components/chat/ChatMessageItem';
import { ChatWidget } from '../components/chat/ChatWidget';

function makeSseResponse(events: ChatStreamEvent[]): Response {
  const payload = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(payload));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

function ensureWebStorage(): void {
  if (typeof globalThis.localStorage?.clear !== 'function') {
    const ls = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: ls,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(window, 'localStorage', {
      value: ls,
      configurable: true,
      writable: true,
    });
  }
  if (typeof globalThis.sessionStorage?.clear !== 'function') {
    const ss = createMemoryStorage();
    Object.defineProperty(globalThis, 'sessionStorage', {
      value: ss,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(window, 'sessionStorage', {
      value: ss,
      configurable: true,
      writable: true,
    });
  }
}

describe('ChatMessageItem & ChatWidget (Meridian V2)', () => {
  beforeEach(() => {
    ensureWebStorage();
    sessionStorage.clear();
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders GFM markdown table, tool call badges, inline sparkline, and V2 clickable citations', () => {
    const onNavigateCitation = vi.fn();
    const citations: ChatCitation[] = [
      {
        id: 'art-nvda-1',
        kind: 'news',
        label: 'CNBC: Blackwell ramp update',
        symbol: 'NVDA',
        targetId: 'art-nvda-1',
        route: '/stock/NVDA?tab=news&article=art-nvda-1',
      },
      {
        id: '8k-nvda-1',
        kind: 'sec_8k',
        label: 'NVDA Form 8-K Item 5.02',
        symbol: 'NVDA',
        targetId: '8k-nvda-1',
        route: '/smart-money?tab=SEC_8K',
      },
    ];

    const message: ChatMessage = {
      id: 'msg-1',
      role: 'assistant',
      createdAt: '2026-11-18T20:00:00.000Z',
      deepAnalysis: true,
      toolCalls: [
        {
          id: 'tc1',
          name: 'get_quote_and_fx',
          args: { symbol: 'NVDA' },
          status: 'completed',
          summary: '$138.50',
        },
        {
          id: 'tc2',
          name: 'get_sec_8k_events',
          args: { symbol: 'NVDA' },
          status: 'completed',
        },
      ],
      citations,
      content: [
        'NVDA moved following supply headlines [[news:art-nvda-1]] and filing [[sec_8k:8k-nvda-1]].',
        '',
        '| Metric | Value |',
        '|---|---|',
        '| Price USD | $138.50 |',
        '',
        '```meridian-sparkline',
        '{"label":"NVDA 5D","values":[134.0,136.2,135.8,138.5]}',
        '```',
      ].join('\n'),
    };

    render(
      <ChatMessageItem
        message={message}
        onNavigateCitation={onNavigateCitation}
      />,
    );

    expect(screen.getByText('DEEP')).toBeInTheDocument();
    expect(screen.getByText('get_quote_and_fx')).toBeInTheDocument();
    expect(screen.getByText('get_sec_8k_events')).toBeInTheDocument();
    expect(screen.getByText('Price USD')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'NVDA 5D' })).toBeInTheDocument();

    const inlineBtn = screen.getByRole('button', { name: '[1]' });
    fireEvent.click(inlineBtn);
    expect(onNavigateCitation).toHaveBeenCalledWith(citations[0]);

    const chipBtn = screen.getByText('NVDA Form 8-K Item 5.02');
    fireEvent.click(chipBtn);
    expect(onNavigateCitation).toHaveBeenCalledWith(citations[1]);
  });

  it('opens from launcher, shows context chip & Gemini quota pill, streams SSE events, supports Regenerate, and persists history', async () => {
    const context: ScreenContextSnapshot = {
      route: '/stock/NVDA',
      activeSymbol: 'NVDA',
      chartRange: '5Y',
      primaryCurrency: 'USD',
      quote: {
        symbol: 'NVDA',
        priceUsd: 138.5,
        priceCad: 191.68,
        changePct: -2.26,
        fxRate: 1.384,
        isStale: false,
        provenance: 'live',
      },
      quotaRemaining: {
        chatRemaining: 142,
        chatCapDaily: 150,
        triageRemaining: 380,
        triageCapDaily: 400,
        chatPaused: false,
      },
      visibleNews: [
        {
          id: 'art-nvda-1',
          title: 'Nvidia Blackwell Demand Remains Strong',
          source: 'CNBC',
          sentiment: 'bullish',
          impactTag: 'Product',
          publishedAt: '2026-11-18T18:00:00.000Z',
        },
      ],
    };

    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.endsWith('/api/chat/suggestions')) {
          return new Response(
            JSON.stringify({
              suggestions: [
                'Why did NVDA dip today?',
                'Summarize 13F moves on NVDA.',
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (url.endsWith('/api/chat/stream')) {
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            deepAnalysis?: boolean;
            enableGoogleSearch?: boolean;
          };
          return makeSseResponse([
            {
              type: 'tool_call',
              toolCall: {
                id: 'tc-1',
                name: 'get_quote_and_fx',
                args: { symbol: 'NVDA' },
                status: 'running',
              },
            },
            {
              type: 'tool_result',
              toolCall: {
                id: 'tc-1',
                name: 'get_quote_and_fx',
                args: { symbol: 'NVDA' },
                status: 'completed',
                summary: 'NVDA $138.50 USD',
              },
            },
            {
              type: 'token',
              delta: `Live summary (deep=${String(body.deepAnalysis)}, web=${String(body.enableGoogleSearch)}) [[news:art-nvda-1]].`,
            },
            {
              type: 'citations',
              citations: [
                {
                  id: 'art-nvda-1',
                  kind: 'news',
                  label: 'CNBC: Blackwell Demand',
                  symbol: 'NVDA',
                  targetId: 'art-nvda-1',
                  route: '/stock/NVDA',
                },
              ],
            },
            {
              type: 'done',
              messageId: 'done-1',
              disclaimer: 'Not financial advice. Meridian research summary.',
            },
          ]);
        }

        throw new Error(`Unexpected URL: ${url}`);
      },
    );
    vi.stubGlobal('fetch', fetchMock);

    const onNavigateCitation = vi.fn();
    render(
      <ChatWidget
        screenContext={context}
        onNavigateCitation={onNavigateCitation}
      />,
    );

    const launcher = screen.getByTestId('chat-launcher-button');
    fireEvent.click(launcher);

    expect(screen.getByTestId('chat-widget-panel')).toBeInTheDocument();
    expect(screen.getByTestId('chat-context-chip')).toHaveTextContent(
      'Viewing: NVDA · 5Y chart · 1 news item',
    );
    expect(screen.getByTestId('chat-quota-pill')).toHaveTextContent(
      '142/150 left',
    );
    expect(screen.getByText(/Not financial advice/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Deep Analysis' }));
    fireEvent.click(screen.getByRole('button', { name: 'Web Search' }));

    const suggestionBtn = await screen.findByRole('button', {
      name: 'Why did NVDA dip today?',
    });
    fireEvent.click(suggestionBtn);

    await waitFor(() => {
      expect(
        screen.getByText(/Live summary \(deep=true, web=true\)/),
      ).toBeInTheDocument();
    });

    expect(screen.getByText('CNBC: Blackwell Demand')).toBeInTheDocument();

    const regenBtn = screen.getByRole('button', { name: 'Regenerate' });
    fireEvent.click(regenBtn);

    await waitFor(() => {
      const streamCalls = fetchMock.mock.calls.filter(([u]) =>
        String(u).endsWith('/api/chat/stream'),
      );
      expect(streamCalls).toHaveLength(2);
    });

    const saved = JSON.parse(
      sessionStorage.getItem('meridian:chat:messages:v1') ?? '[]',
    ) as ChatMessage[];
    expect(saved.length).toBeGreaterThanOrEqual(2);
    expect(saved[0].role).toBe('user');
  });

  it('allows aborting an in-flight stream with Stop Generating', async () => {
    const context: ScreenContextSnapshot = { route: '/' };
    let capturedSignal: AbortSignal | undefined;

    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.endsWith('/api/chat/suggestions')) {
          return new Response(
            JSON.stringify({ suggestions: ['Market overview?'] }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            },
          );
        }
        capturedSignal = init?.signal ?? undefined;
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('The user aborted a request.');
            err.name = 'AbortError';
            reject(err);
          });
        });
      },
    );
    vi.stubGlobal('fetch', fetchMock);

    render(<ChatWidget screenContext={context} isOpen={true} />);

    const textarea = screen.getByLabelText('Ask Meridian Research AI');
    fireEvent.change(textarea, { target: { value: 'Market summary' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));

    const stopBtn = await screen.findByRole('button', {
      name: 'Stop Generating',
    });
    fireEvent.click(stopBtn);

    await waitFor(() => {
      expect(capturedSignal?.aborted).toBe(true);
      expect(
        screen.queryByRole('button', { name: 'Stop Generating' }),
      ).not.toBeInTheDocument();
    });
  });
});

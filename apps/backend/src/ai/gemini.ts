import crypto from 'node:crypto';
import {
  GoogleGenAI,
  type Content,
  type FunctionCall,
  type Part,
  type Tool,
} from '@google/genai';
import {
  TICKERS,
  getTickerProfile,
  type ChartRange,
  type ChatCitation,
  type ChatRequest,
  type ChatStreamEvent,
} from '@meridian/shared';
import type { AppConfig } from '../config.js';
import {
  NON_FINANCIAL_ADVICE_NOTE,
  buildSystemInstruction,
  generateSuggestedQuestions,
  serializeScreenContext,
} from './prompt.js';
import {
  CHAT_TOOL_DECLARATIONS,
  createToolExecutor,
  type ToolDeps,
  type ToolExecutor,
} from './tools.js';

export interface GeminiClientLike {
  models: {
    generateContentStream: (params: {
      model: string;
      contents: Content[];
      config?: Record<string, unknown>;
    }) => Promise<AsyncIterable<{
      text?: string;
      functionCalls?: FunctionCall[];
      candidates?: Array<{
        content?: { parts?: Part[] };
        groundingMetadata?: {
          groundingChunks?: Array<{
            web?: { uri?: string; title?: string; domain?: string };
          }>;
        };
      }>;
    }>>;
  };
}

export interface RunGeminiChatDeps extends ToolDeps {
  config: AppConfig;
  createClient?: (apiKey: string) => GeminiClientLike;
}

const MAX_TOOL_ROUNDS = 5;

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) {
    return true;
  }
  if (err instanceof Error) {
    return (
      err.name === 'AbortError' ||
      err.message.toLowerCase().includes('aborted') ||
      err.message.toLowerCase().includes('abort')
    );
  }
  return false;
}

function classifyGeminiError(
  err: unknown,
): 'rate_limited' | 'auth_error' | 'search_tool_conflict' | 'api_error' {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();
  if (
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('rate limit') ||
    lower.includes('quota')
  ) {
    return 'rate_limited';
  }
  if (
    lower.includes('401') ||
    lower.includes('403') ||
    lower.includes('api key') ||
    lower.includes('api_key_invalid') ||
    lower.includes('permission_denied')
  ) {
    return 'auth_error';
  }
  if (
    lower.includes('google_search') ||
    lower.includes('tool use with function calling') ||
    lower.includes('multiple tools')
  ) {
    return 'search_tool_conflict';
  }
  return 'api_error';
}

function needsFinancialAdviceReminder(
  userQuery: string,
  assistantText: string,
): boolean {
  const lowerResponse = assistantText.toLowerCase();
  if (
    lowerResponse.includes('not financial advice') ||
    lowerResponse.includes('not investment advice')
  ) {
    return false;
  }
  const combined = `${userQuery} ${assistantText}`.toLowerCase();
  return /\b(buy|sell|hold|target|projection|projections|outlook|forecast|trajectory|upside|downside|recommend|invest|worth)\b/.test(
    combined,
  );
}

function extractMentionedTickers(text: string, fallbackSymbol?: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const add = (sym: string): void => {
    const upper = sym.toUpperCase();
    if (!seen.has(upper)) {
      seen.add(upper);
      found.push(upper);
    }
  };

  if (/\^GSPC|S&P\s*500/i.test(text)) {
    add('^GSPC');
  }

  const dollarMatches = text.matchAll(/\$([A-Za-z]{1,5}(?:\.[A-Za-z])?)/g);
  for (const m of dollarMatches) {
    const profile = getTickerProfile(m[1]);
    if (profile) {
      add(profile.symbol);
    }
  }

  const wordMatches = text.matchAll(/\b([A-Z]{2,5}(?:\.[A-Z])?)\b/g);
  for (const m of wordMatches) {
    const profile = getTickerProfile(m[1]);
    if (profile) {
      add(profile.symbol);
    }
  }

  const lower = text.toLowerCase();
  for (const t of TICKERS) {
    if (
      lower.includes(t.name.toLowerCase()) ||
      t.aliases.some((alias) => alias.length >= 4 && lower.includes(alias.toLowerCase()))
    ) {
      add(t.symbol);
    }
  }

  if (found.length === 0 && fallbackSymbol) {
    add(fallbackSymbol);
  }

  return found.slice(0, 4);
}

function buildGeminiContents(request: ChatRequest): Content[] {
  const contents: Content[] = [];
  const contextText = serializeScreenContext(request.context);
  const messages = request.messages;

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    const isLastUserMessage =
      msg.role === 'user' &&
      i ===
        messages
          .map((m, idx) => (m.role === 'user' ? idx : -1))
          .filter((idx) => idx >= 0)
          .pop();

    const text = isLastUserMessage
      ? `${contextText}\n\n[USER QUERY]\n${msg.content}`
      : msg.content;

    contents.push({
      role: msg.role === 'assistant' ? 'model' : 'user',
      parts: [{ text }],
    });
  }

  return contents;
}

function emitChunkedTokens(
  text: string,
  onEvent: (event: ChatStreamEvent) => void,
  signal?: AbortSignal,
): void {
  // Emit line/word-sized chunks so SSE consumers always observe incremental streaming.
  const parts = text.match(/(\S+\s*|\n+)/g) ?? [text];
  let buffer = '';
  for (const part of parts) {
    if (signal?.aborted) {
      return;
    }
    buffer += part;
    if (buffer.length >= 18 || part.includes('\n')) {
      onEvent({ type: 'token', delta: buffer });
      buffer = '';
    }
  }
  if (buffer.length > 0 && !signal?.aborted) {
    onEvent({ type: 'token', delta: buffer });
  }
}

function mergeCitations(
  referenced: ChatCitation[],
  collected: ChatCitation[],
): ChatCitation[] {
  const merged: ChatCitation[] = [];
  const seen = new Set<string>();
  for (const c of [...referenced, ...collected]) {
    const key = `${c.kind}:${c.id}`;
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(c);
    }
    if (merged.length >= 12) {
      break;
    }
  }
  return merged;
}

async function runGroundedFallback(
  request: ChatRequest,
  toolExecutor: ToolExecutor,
  onEvent: (event: ChatStreamEvent) => void,
  reason: 'missing_key' | 'rate_limited' | 'auth_error' | 'api_error',
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) {
    return;
  }

  const lastUserMsg =
    [...request.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
  const lower = lastUserMsg.toLowerCase();
  const tickers = extractMentionedTickers(
    lastUserMsg,
    request.context.activeSymbol,
  );
  const primarySymbol = tickers[0];

  const statusLine = (() => {
    switch (reason) {
      case 'missing_key':
        return '> **Live Data Mode:** `GEMINI_API_KEY` is not configured on the server. Below is a grounded summary assembled directly from Meridian’s live market, news, and filing tools.';
      case 'rate_limited':
        return '> **Rate-Limit Fallback:** Gemini API rate limits were reached. Below is a grounded summary assembled directly from Meridian’s live data feeds.';
      case 'auth_error':
        return '> **Live Data Fallback:** Gemini API authentication failed on the server. Below is a grounded summary assembled directly from Meridian’s live data feeds.';
      default:
        return '> **Live Data Fallback:** Gemini synthesis encountered a temporary upstream issue. Below is a grounded summary assembled directly from Meridian’s live data feeds.';
    }
  })();

  const sections: string[] = [statusLine, ''];

  if (/\b(should i buy|should i sell|buy or sell|tell me what to buy|recommend)\b/i.test(lower)) {
    sections.push(
      'I cannot issue personalized buy or sell commands. Instead, here is the objective market, news, and smart-money context from live platform data:',
      '',
    );
  }

  const wantsCompare =
    tickers.length >= 2 && /\b(compare|vs|versus|against|outperform)\b/i.test(lower);
  const wantsOverview =
    !primarySymbol ||
    /\b(overview|market|gainers|losers|sector|s&p|fx|cad|rate)\b/i.test(lower);
  const wantsNews =
    /\b(news|why|dip|drop|fall|surge|rally|gain|move|driver|catalyst|headline|earnings)\b/i.test(
      lower,
    ) || Boolean(primarySymbol);
  const wantsHistory =
    /\b(history|trend|5y|1y|6m|1m|5d|1d|ytd|max|drawdown|cagr|volatility|chart|trajectory|compare)\b/i.test(
      lower,
    );
  const wantsSentiment =
    /\b(sentiment|reddit|stocktwits|social|retail|reaction|bullish|bearish)\b/i.test(
      lower,
    );
  const wantsProjections =
    /\b(projection|projections|target|analyst|consensus|forecast|trajectory|outlook|p10|p50|p90|buy|sell|worth)\b/i.test(
      lower,
    );
  const wants13F =
    /\b(13f|institutional|institution|fund|hedge|berkshire|blackrock|vanguard|smart money|holders)\b/i.test(
      lower,
    );
  const wantsInsiders =
    /\b(insider|insiders|form 4|executive|ceo|cfo|cluster|smart money)\b/i.test(
      lower,
    );
  const wantsCongress =
    /\b(congress|congressional|politician|politicians|senate|house|stock act|pelosi|smart money)\b/i.test(
      lower,
    );

  // Execute relevant live tools in parallel where safe
  if (wantsOverview) {
    const overviewOut = await toolExecutor.execute('getMarketOverview', {}, onEvent);
    if (signal?.aborted) return;
    const data = overviewOut.result;
    if (!data.error) {
      const bench = data.benchmark as Record<string, unknown> | undefined;
      const fx = data.fx as Record<string, unknown> | undefined;
      const status = data.marketStatus as Record<string, unknown> | undefined;
      const gainers = (data.topGainers as Array<Record<string, unknown>> | undefined) ?? [];
      const losers = (data.topLosers as Array<Record<string, unknown>> | undefined) ?? [];

      sections.push('### Market Overview');
      if (bench && fx) {
        const bChg = Number(bench.changePct ?? 0);
        sections.push(
          `- **S&P 500 (^GSPC):** $${Number(bench.priceUsd ?? 0).toFixed(2)} (${bChg >= 0 ? '+' : ''}${bChg.toFixed(2)}%) · Market Status: **${String(status?.label ?? 'N/A')}**`,
        );
        sections.push(
          `- **USD/CAD FX:** 1 USD = ${Number(fx.rate ?? 1.38).toFixed(4)} CAD`,
        );
      }
      if (gainers.length > 0) {
        sections.push(
          `- **Top Gainers:** ${gainers
            .slice(0, 3)
            .map(
              (g) =>
                `${String(g.symbol)} (+${Number(g.changePct ?? 0).toFixed(2)}% at $${Number(g.priceUsd ?? 0).toFixed(2)} USD)`,
            )
            .join(', ')}`,
        );
      }
      if (losers.length > 0) {
        sections.push(
          `- **Top Losers:** ${losers
            .slice(0, 3)
            .map(
              (l) =>
                `${String(l.symbol)} (${Number(l.changePct ?? 0).toFixed(2)}% at $${Number(l.priceUsd ?? 0).toFixed(2)} USD)`,
            )
            .join(', ')}`,
        );
      }
      sections.push('');
    }
  }

  if (wantsCompare) {
    const range: ChartRange = request.context.chartRange ?? '1Y';
    const cmpOut = await toolExecutor.execute(
      'compareTickers',
      { symbols: tickers, range },
      onEvent,
    );
    if (signal?.aborted) return;
    const series = (cmpOut.result.series as Array<Record<string, unknown>> | undefined) ?? [];
    if (series.length > 0) {
      sections.push(`### Performance Comparison (${range})`);
      sections.push('| Ticker | Name | Total Return |');
      sections.push('|---|---|---|');
      for (const s of series) {
        const ret = Number(s.totalReturnPct ?? 0);
        sections.push(
          `| ${String(s.symbol)} | ${String(s.name)} | ${ret >= 0 ? '+' : ''}${ret.toFixed(2)}% |`,
        );
      }
      sections.push('');
    }
  }

  if (primarySymbol) {
    const quoteOut = await toolExecutor.execute(
      'getQuote',
      { symbol: primarySymbol },
      onEvent,
    );
    if (signal?.aborted) return;
    const q = quoteOut.result;
    if (!q.error) {
      const chg = Number(q.changePct ?? 0);
      sections.push(`### ${primarySymbol} Live Snapshot`);
      sections.push(
        `- **Price:** $${Number(q.priceUsd ?? 0).toFixed(2)} USD / C$${Number(q.priceCad ?? 0).toFixed(2)} CAD (${chg >= 0 ? '+' : ''}${chg.toFixed(2)}% · FX ${Number(q.fxRate ?? 1.38).toFixed(4)})${q.isStale ? ' · *Delayed*' : ''}`,
      );
      sections.push(
        `- **Day Range:** $${Number(q.lowUsd ?? 0).toFixed(2)} – $${Number(q.highUsd ?? 0).toFixed(2)} USD · **52W:** $${Number(q.fiftyTwoWeekLow ?? 0).toFixed(2)} – $${Number(q.fiftyTwoWeekHigh ?? 0).toFixed(2)} USD`,
      );
      sections.push('');
    }
  }

  if (primarySymbol && wantsHistory) {
    const rangeMatch = lastUserMsg.match(/\b(1D|5D|1M|6M|YTD|1Y|5Y|MAX)\b/i);
    const range = ((rangeMatch?.[1]?.toUpperCase() as ChartRange | undefined) ??
      request.context.chartRange ??
      '5Y');
    const histOut = await toolExecutor.execute(
      'getHistory',
      { symbol: primarySymbol, range },
      onEvent,
    );
    if (signal?.aborted) return;
    const stats = histOut.result.stats as Record<string, unknown> | undefined;
    const recentCloses = histOut.result.recentCloses as number[] | undefined;
    if (stats) {
      const ret = Number(stats.totalReturnPct ?? 0);
      const dd = stats.maxDrawdown as Record<string, unknown> | undefined;
      sections.push(`### ${primarySymbol} Historical Profile (${range})`);
      sections.push(
        `- **Total Return:** ${ret >= 0 ? '+' : ''}${ret.toFixed(2)}%` +
          (typeof stats.cagrPct === 'number'
            ? ` · **CAGR:** ${stats.cagrPct.toFixed(2)}%`
            : '') +
          (dd
            ? ` · **Max Drawdown:** ${Number(dd.maxDrawdownPct ?? 0).toFixed(2)}% (${String(dd.peakDate ?? '')} to ${String(dd.troughDate ?? '')})`
            : '') +
          ` · **Annualized Vol:** ${Number(stats.volatilityAnnualizedPct ?? 0).toFixed(2)}%`,
      );
      if (recentCloses && recentCloses.length >= 2) {
        sections.push(
          '```meridian-sparkline\n' +
            JSON.stringify({
              label: `${primarySymbol} ${range} Recent Closes`,
              values: recentCloses,
            }) +
            '\n```',
        );
      }
      sections.push('');
    }
  }

  if (wantsNews) {
    const newsOut = await toolExecutor.execute(
      'getNews',
      { symbol: primarySymbol || undefined, limit: 5 },
      onEvent,
    );
    if (signal?.aborted) return;
    const articles =
      (newsOut.result.articles as Array<Record<string, unknown>> | undefined) ?? [];
    if (articles.length > 0) {
      sections.push(
        `### Recent News Catalysts${primarySymbol ? ` (${primarySymbol})` : ''}`,
      );
      for (const a of articles.slice(0, 5)) {
        sections.push(
          `- **${String(a.title)}** — *${String(a.source)}* (${String(a.sentiment)}, ${String(a.impactTag)}) ${String(a.citationToken)}`,
        );
      }
      sections.push('');
    }
  }

  if (primarySymbol && wantsSentiment) {
    const sentOut = await toolExecutor.execute(
      'getSentiment',
      { symbol: primarySymbol },
      onEvent,
    );
    if (signal?.aborted) return;
    if (!sentOut.result.error) {
      sections.push(`### ${primarySymbol} Sentiment Overview`);
      sections.push(
        `- **Overall:** ${String(sentOut.result.overallLabel)} (score ${Number(sentOut.result.overallScore ?? 0).toFixed(2)}, ${Number(sentOut.result.mentionCount24h ?? 0)} mentions in 24h)`,
      );
      sections.push('');
    }
  }

  if (primarySymbol && wantsProjections) {
    const projOut = await toolExecutor.execute(
      'getProjections',
      { symbol: primarySymbol },
      onEvent,
    );
    if (signal?.aborted) return;
    const shortTerm = projOut.result.shortTerm as Record<string, unknown> | undefined;
    const consensus = projOut.result.analystConsensus as Record<string, unknown> | undefined;
    if (shortTerm || consensus) {
      sections.push(`### ${primarySymbol} Trajectory & Analyst Consensus`);
      if (shortTerm) {
        const expMove = Number(shortTerm.expectedMovePct ?? 0);
        sections.push(
          `- **Short-Term Trajectory (${Number(shortTerm.horizonDays ?? 5)}D):** ${String(shortTerm.direction)} (${expMove >= 0 ? '+' : ''}${expMove.toFixed(2)}% modeled move) — ${String(shortTerm.driversSummary ?? '')}`,
        );
      }
      if (consensus) {
        sections.push(
          `- **Wall Street 12M Consensus:** **${String(consensus.consensusLabel)}** · Mean Target $${Number(consensus.targetMeanUsd ?? 0).toFixed(2)} USD (Low $${Number(consensus.targetLowUsd ?? 0).toFixed(2)} / High $${Number(consensus.targetHighUsd ?? 0).toFixed(2)}) across ${Number(consensus.totalAnalysts ?? 0)} analysts`,
        );
      }
      sections.push('');
    }
  }

  if (wants13F) {
    const f13Out = await toolExecutor.execute(
      'get13F',
      primarySymbol ? { symbol: primarySymbol } : {},
      onEvent,
    );
    if (signal?.aborted) return;
    const holdings =
      (f13Out.result.holdings as Array<Record<string, unknown>> | undefined) ?? [];
    if (holdings.length > 0) {
      sections.push(
        `### Institutional 13F Activity${primarySymbol ? ` (${primarySymbol})` : ''}`,
      );
      sections.push(
        '*Note: SEC Form 13F filings are delayed up to 45 days after quarter-end.*',
      );
      sections.push('| Fund | Action | Shares | Portfolio % | Ref |');
      sections.push('|---|---|---|---|---|');
      for (const h of holdings.slice(0, 6)) {
        sections.push(
          `| ${String(h.fundName)} | ${String(h.action)} | ${Number(h.shares ?? 0).toLocaleString('en-US')} | ${Number(h.portfolioPct ?? 0).toFixed(2)}% | ${String(h.citationToken)} |`,
        );
      }
      sections.push('');
    }
  }

  if (wantsInsiders) {
    const insOut = await toolExecutor.execute(
      'getInsiderTrades',
      { symbol: primarySymbol || undefined, limit: 6 },
      onEvent,
    );
    if (signal?.aborted) return;
    const trades =
      (insOut.result.trades as Array<Record<string, unknown>> | undefined) ?? [];
    if (trades.length > 0) {
      sections.push(
        `### Form 4 Insider Transactions${primarySymbol ? ` (${primarySymbol})` : ''}`,
      );
      for (const t of trades.slice(0, 5)) {
        sections.push(
          `- **${String(t.insiderName)}** (${String(t.role)}): ${String(t.transactionType)} ${Number(t.shares ?? 0).toLocaleString('en-US')} shares of ${String(t.symbol)} ($${Number(t.totalValueUsd ?? 0).toLocaleString('en-US')} USD) on ${String(t.transactionDate)} ${String(t.citationToken)}`,
        );
      }
      sections.push('');
    }
  }

  if (wantsCongress) {
    const congOut = await toolExecutor.execute(
      'getCongressTrades',
      { symbol: primarySymbol || undefined, limit: 6 },
      onEvent,
    );
    if (signal?.aborted) return;
    const trades =
      (congOut.result.trades as Array<Record<string, unknown>> | undefined) ?? [];
    if (trades.length > 0) {
      sections.push(
        `### Congressional STOCK Act Disclosures${primarySymbol ? ` (${primarySymbol})` : ''}`,
      );
      for (const t of trades.slice(0, 5)) {
        sections.push(
          `- **${String(t.politician)}** (${String(t.chamber)}-${String(t.party)}): ${String(t.transactionType)} ${String(t.symbol)} (${String(t.amountRange)}) traded ${String(t.tradeDate)} / disclosed ${String(t.disclosureDate)} ${String(t.citationToken)}`,
        );
      }
      sections.push('');
    }
  }

  sections.push(
    `*${NON_FINANCIAL_ADVICE_NOTE}*`,
  );

  const fullText = sections.join('\n');
  emitChunkedTokens(fullText, onEvent, signal);
  if (signal?.aborted) return;

  const citations = mergeCitations(
    toolExecutor.extractReferencedCitations(fullText),
    toolExecutor.getCitations(),
  );
  if (citations.length > 0) {
    onEvent({ type: 'citations', citations });
  }
  onEvent({
    type: 'suggested_questions',
    questions: generateSuggestedQuestions(request.context),
  });
  onEvent({
    type: 'done',
    messageId: crypto.randomUUID(),
    disclaimer: NON_FINANCIAL_ADVICE_NOTE,
  });
}

export async function runGeminiChat(
  request: ChatRequest,
  deps: RunGeminiChatDeps,
  onEvent: (event: ChatStreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) {
    return;
  }

  const toolExecutor = createToolExecutor(deps, request.context);
  const apiKey = deps.config.gemini.apiKey?.trim();

  if (!apiKey) {
    await runGroundedFallback(
      request,
      toolExecutor,
      onEvent,
      'missing_key',
      signal,
    );
    return;
  }

  const ai: GeminiClientLike = deps.createClient
    ? deps.createClient(apiKey)
    : (new GoogleGenAI({ apiKey }) as unknown as GeminiClientLike);

  const modelName = request.deepAnalysis
    ? deps.config.gemini.modelDeep
    : deps.config.gemini.modelFast;

  const systemInstruction = buildSystemInstruction(request.context);
  const contents = buildGeminiContents(request);
  const functionTool: Tool = { functionDeclarations: CHAT_TOOL_DECLARATIONS };
  let includeGoogleSearch = Boolean(request.enableGoogleSearch);

  let accumulatedText = '';
  const lastUserQuery =
    [...request.messages].reverse().find((m) => m.role === 'user')?.content ?? '';

  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      if (signal?.aborted) {
        return;
      }

      const tools: Tool[] = includeGoogleSearch
        ? [functionTool, { googleSearch: {} }]
        : [functionTool];

      let stream: AsyncIterable<{
        text?: string;
        functionCalls?: FunctionCall[];
        candidates?: Array<{
          content?: { parts?: Part[] };
          groundingMetadata?: {
            groundingChunks?: Array<{
              web?: { uri?: string; title?: string; domain?: string };
            }>;
          };
        }>;
      }>;

      try {
        stream = await ai.models.generateContentStream({
          model: modelName,
          contents,
          config: {
            systemInstruction,
            tools,
            abortSignal: signal,
            temperature: request.deepAnalysis ? 0.3 : 0.4,
            maxOutputTokens: 2048,
          },
        });
      } catch (err) {
        if (isAbortError(err, signal)) {
          return;
        }
        if (
          includeGoogleSearch &&
          classifyGeminiError(err) === 'search_tool_conflict'
        ) {
          includeGoogleSearch = false;
          stream = await ai.models.generateContentStream({
            model: modelName,
            contents,
            config: {
              systemInstruction,
              tools: [functionTool],
              abortSignal: signal,
              temperature: request.deepAnalysis ? 0.3 : 0.4,
              maxOutputTokens: 2048,
            },
          });
        } else {
          throw err;
        }
      }

      const roundFunctionCalls: FunctionCall[] = [];
      const modelParts: Part[] = [];
      let roundText = '';

      for await (const chunk of stream) {
        if (signal?.aborted) {
          return;
        }

        const candidate = chunk.candidates?.[0];
        if (candidate?.content?.parts) {
          for (const part of candidate.content.parts) {
            if (part.functionCall || part.thought) {
              modelParts.push(part);
            }
          }
        }

        const webChunks = candidate?.groundingMetadata?.groundingChunks;
        if (webChunks && webChunks.length > 0) {
          for (const wc of webChunks) {
            if (wc.web?.uri) {
              toolExecutor.registerCitation({
                id: `web:${wc.web.uri}`,
                kind: 'web',
                label: wc.web.title || wc.web.domain || 'Web Source',
                url: wc.web.uri,
              });
            }
          }
        }

        if (chunk.functionCalls && chunk.functionCalls.length > 0) {
          for (const fc of chunk.functionCalls) {
            roundFunctionCalls.push(fc);
            if (
              !modelParts.some(
                (p) =>
                  p.functionCall &&
                  p.functionCall.name === fc.name &&
                  p.functionCall.id === fc.id,
              )
            ) {
              modelParts.push({ functionCall: fc });
            }
          }
        }

        if (typeof chunk.text === 'string' && chunk.text.length > 0) {
          roundText += chunk.text;
          accumulatedText += chunk.text;
          onEvent({ type: 'token', delta: chunk.text });
        }
      }

      if (roundFunctionCalls.length === 0) {
        break;
      }

      if (roundText.length > 0 && !modelParts.some((p) => typeof p.text === 'string')) {
        modelParts.unshift({ text: roundText });
      }

      contents.push({
        role: 'model',
        parts: modelParts,
      });

      const responseParts: Part[] = [];
      for (const fc of roundFunctionCalls) {
        if (signal?.aborted) {
          return;
        }
        const callName = fc.name ?? 'unknown';
        const outcome = await toolExecutor.execute(
          callName,
          fc.args ?? {},
          onEvent,
        );
        responseParts.push({
          functionResponse: {
            id: fc.id,
            name: callName,
            response: { output: outcome.result },
          },
        });
      }

      contents.push({
        role: 'user',
        parts: responseParts,
      });
    }

    if (signal?.aborted) {
      return;
    }

    if (
      accumulatedText.trim().length > 0 &&
      needsFinancialAdviceReminder(lastUserQuery, accumulatedText)
    ) {
      const disclaimerSuffix = `\n\n*${NON_FINANCIAL_ADVICE_NOTE}*`;
      accumulatedText += disclaimerSuffix;
      onEvent({ type: 'token', delta: disclaimerSuffix });
    }

    const citations = mergeCitations(
      toolExecutor.extractReferencedCitations(accumulatedText),
      toolExecutor.getCitations(),
    );
    if (citations.length > 0) {
      onEvent({ type: 'citations', citations });
    }

    onEvent({
      type: 'suggested_questions',
      questions: generateSuggestedQuestions(request.context),
    });

    onEvent({
      type: 'done',
      messageId: crypto.randomUUID(),
      disclaimer: NON_FINANCIAL_ADVICE_NOTE,
    });
  } catch (err) {
    if (isAbortError(err, signal)) {
      return;
    }

    // If streaming already started outputting partial model text, preserve cleanly and append fallback or error gracefully.
    const errKind = classifyGeminiError(err);
    const fallbackReason =
      errKind === 'rate_limited'
        ? 'rate_limited'
        : errKind === 'auth_error'
          ? 'auth_error'
          : 'api_error';

    if (accumulatedText.trim().length === 0) {
      await runGroundedFallback(
        request,
        toolExecutor,
        onEvent,
        fallbackReason,
        signal,
      );
      return;
    }

    onEvent({
      type: 'error',
      error:
        fallbackReason === 'rate_limited'
          ? 'Gemini API rate limit reached mid-response. Please try regenerating in a moment.'
          : 'Gemini response stream interrupted. Please try regenerating.',
      code: fallbackReason.toUpperCase(),
    });
  }
}

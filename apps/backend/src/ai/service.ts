import { GoogleGenAI } from '@google/genai';
import {
  normalizeTickerSymbol,
  type ChatRequest,
  type ChatStreamEvent,
  type ScreenContextSnapshot,
} from '@meridian/shared';
import type { AppConfig } from '../config.js';
import type {
  CalendarService,
  ChatService,
  MarketService,
  NewsService,
  OwnerStateService,
  SmartMoneyService,
  TriageService,
} from '../types/container.js';
import {
  checkQuotaAllowed,
  recordQuotaRequest,
  runGeminiChat,
  type ChatQuotaGovernorLike,
  type GeminiClientLike,
} from './gemini.js';
import { generateSuggestedQuestions } from './prompt.js';

export interface CreateChatServiceDeps {
  config: AppConfig;
  market: MarketService;
  news: NewsService;
  smartMoney: SmartMoneyService;
  ownerState?: OwnerStateService;
  triage?: TriageService;
  calendar?: CalendarService;
  quotaGovernor?: ChatQuotaGovernorLike;
  createClient?: (apiKey: string) => GeminiClientLike;
}

export function createChatService(deps: CreateChatServiceDeps): ChatService {
  const callConciseGemini = async (
    prompt: string,
    bucket: 'discord_cmd',
  ): Promise<{ text: string; modelUsed: string } | null> => {
    const apiKey = deps.config.gemini.apiKey?.trim();
    if (!apiKey) return null;

    const quotaCheck = await checkQuotaAllowed(deps.quotaGovernor, bucket);
    if (!quotaCheck.allowed) return null;

    const modelName =
      deps.config.gemini.chatModel || deps.config.gemini.triageModel;
    try {
      const ai = deps.createClient
        ? deps.createClient(apiKey)
        : (new GoogleGenAI({ apiKey }) as unknown as GeminiClientLike);

      let text = '';
      if (ai.models.generateContent) {
        const res = await ai.models.generateContent({
          model: modelName,
          contents: prompt,
          config: {
            temperature: 0.25,
            maxOutputTokens: 600,
          },
        });
        text = res.text?.trim() ?? '';
      } else {
        const stream = await ai.models.generateContentStream({
          model: modelName,
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          config: {
            temperature: 0.25,
            maxOutputTokens: 600,
          },
        });
        for await (const chunk of stream) {
          if (chunk.text) text += chunk.text;
        }
        text = text.trim();
      }

      await recordQuotaRequest(deps.quotaGovernor, {
        bucket,
        model: modelName,
      });

      return text ? { text, modelUsed: modelName } : null;
    } catch (err) {
      const msg = err instanceof Error ? err.message.toLowerCase() : '';
      if (msg.includes('429') || msg.includes('quota')) {
        await recordQuotaRequest(deps.quotaGovernor, {
          bucket,
          model: modelName,
          hadRateLimitError: true,
        });
      }
      return null;
    }
  };

  return {
    async streamChat(
      request: ChatRequest,
      onEvent: (event: ChatStreamEvent) => void,
      signal?: AbortSignal,
    ): Promise<void> {
      await runGeminiChat(request, deps, onEvent, signal);
    },

    async getSuggestions(context: ScreenContextSnapshot): Promise<string[]> {
      return generateSuggestedQuestions(context);
    },

    async explainSymbolCatalyst(rawSymbol: string): Promise<{
      symbol: string;
      summary: string;
      bullets?: string[];
      modelUsed: string;
      citations?: string[];
    }> {
      const symbol = normalizeTickerSymbol(rawSymbol);
      const [quote, newsFeed, sec8k, triageFeed] = await Promise.all([
        deps.market.getQuote(symbol).catch(() => null),
        deps.news.getTickerNews(symbol, 6).catch(() => ({ clusters: [] })),
        deps.smartMoney.getRecent8kEvents({ symbol, limit: 4 }).catch(() => []),
        deps.triage
          ? deps.triage
              .getFeed({ symbol, limit: 5 })
              .catch(() => ({ items: [] }))
          : Promise.resolve({ items: [] }),
      ]);

      const quoteLine = quote
        ? `${symbol} is at $${quote.priceUsd.toFixed(2)} USD / C$${quote.priceCad.toFixed(2)} CAD (${quote.changePct >= 0 ? '+' : ''}${quote.changePct.toFixed(2)}%).`
        : `${symbol} live quote is currently unavailable.`;

      const evidenceLines: string[] = [];
      const citations: string[] = [];

      for (const item of triageFeed.items.slice(0, 3)) {
        evidenceLines.push(
          `[Triage ${item.severity}] ${item.headline}${item.whyItMatters ? ` — ${item.whyItMatters}` : ''}`,
        );
        if (item.url) citations.push(item.url);
      }
      for (const ev of sec8k.slice(0, 3)) {
        const labelText =
          ev.summary ||
          `${ev.companyName}: ${ev.itemLabels.join('; ')}`;
        evidenceLines.push(
          `[SEC 8-K ${ev.filingDate}] ${labelText} (Items: ${ev.itemCodes.join(', ')})`,
        );
        citations.push(ev.edgarUrl);
      }
      for (const c of newsFeed.clusters.slice(0, 4)) {
        evidenceLines.push(
          `[News ${c.representativeArticle.source}] ${c.representativeArticle.title}`,
        );
        if (c.representativeArticle.url) {
          citations.push(c.representativeArticle.url);
        }
      }

      if (evidenceLines.length === 0) {
        return {
          symbol,
          summary: `${quoteLine} No verified recent news headlines, critical alerts, or SEC 8-K filings were found for ${symbol} in Meridian's database right now.`,
          bullets: [quoteLine],
          modelUsed: 'grounded-fallback',
          citations,
        };
      }

      const aiResult = await callConciseGemini(
        [
          `You are Meridian AI. In 3 concise bullet points (under 900 chars total), explain what is moving ${symbol} based ONLY on the verified real data below. Never invent facts or give buy/sell advice.`,
          `Quote: ${quoteLine}`,
          'Verified Evidence:',
          ...evidenceLines.map((line) => `- ${line}`),
        ].join('\n'),
        'discord_cmd',
      );

      if (aiResult) {
        return {
          symbol,
          summary: aiResult.text,
          bullets: evidenceLines.slice(0, 3),
          modelUsed: aiResult.modelUsed,
          citations: Array.from(new Set(citations)).slice(0, 5),
        };
      }

      const fallbackSummary = [
        quoteLine,
        ...evidenceLines.slice(0, 4).map((l) => `• ${l}`),
      ].join('\n');

      return {
        symbol,
        summary: fallbackSummary,
        bullets: evidenceLines.slice(0, 4),
        modelUsed: 'grounded-fallback',
        citations: Array.from(new Set(citations)).slice(0, 5),
      };
    },

    async generateDigest(hours = 24): Promise<{
      summary: string;
      itemsCount: number;
      modelUsed: string;
    }> {
      const clampedHours = Math.max(1, Math.min(168, Math.round(hours)));
      const cutoffMs = Date.now() - clampedHours * 60 * 60 * 1000;

      const [triageFeed, macro] = await Promise.all([
        deps.triage
          ? deps.triage
              .getFeed({ severity: ['CRITICAL', 'HIGH'], limit: 20 })
              .catch(() => ({ items: [] }))
          : Promise.resolve({ items: [] }),
        deps.market.getMacroPulse().catch(() => null),
      ]);

      const recentItems = triageFeed.items.filter(
        (item) => new Date(item.createdAt).getTime() >= cutoffMs,
      );

      const macroLine =
        macro && macro.quotes.length > 0
          ? macro.quotes
              .slice(0, 5)
              .map(
                (m) =>
                  `${m.label} ${m.changePct >= 0 ? '+' : ''}${m.changePct.toFixed(2)}%`,
              )
              .join(' | ')
          : 'Macro quotes currently unavailable';

      if (recentItems.length === 0) {
        return {
          summary: `No CRITICAL or HIGH alerts recorded in the last ${clampedHours}h.\nMacro snapshot: ${macroLine}`,
          itemsCount: 0,
          modelUsed: 'grounded-fallback',
        };
      }

      const bullets = recentItems.slice(0, 8).map(
        (item) =>
          `[${item.severity}] (${item.affectedTickers.join(',') || 'MACRO'}) ${item.headline}${item.whyItMatters ? ` — ${item.whyItMatters}` : ''}`,
      );

      const aiResult = await callConciseGemini(
        [
          `You are Meridian AI. Write a crisp executive briefing covering the last ${clampedHours} hours (under 1,200 chars, grouped by severity/theme) using ONLY the verified alerts and macro snapshot below. Never invent facts or issue buy/sell recommendations.`,
          `Macro Pulse: ${macroLine}`,
          'Verified Alerts:',
          ...bullets.map((b) => `- ${b}`),
        ].join('\n'),
        'discord_cmd',
      );

      if (aiResult) {
        return {
          summary: aiResult.text,
          itemsCount: recentItems.length,
          modelUsed: aiResult.modelUsed,
        };
      }

      return {
        summary: [
          `Last ${clampedHours}h Digest (${recentItems.length} material alerts):`,
          `Macro: ${macroLine}`,
          ...bullets.slice(0, 6).map((b) => `• ${b}`),
        ].join('\n'),
        itemsCount: recentItems.length,
        modelUsed: 'grounded-fallback',
      };
    },
  };
}

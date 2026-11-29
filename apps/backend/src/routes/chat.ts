import { Router, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { ChatRequest, ScreenContextSnapshot } from '@meridian/shared';
import type {
  ChatService,
  MarketService,
  NewsService,
  SmartMoneyService,
  StorageAdapter,
} from '../types/container.js';
import { generateSuggestedQuestions } from '../ai/prompt.js';
import { getRequestClientIp } from '../utils/security.js';

export interface ChatRouterDeps {
  chat: ChatService;
  market: MarketService;
  news: NewsService;
  smartMoney: SmartMoneyService;
  storage?: StorageAdapter;
}

export interface ChatRouterOptions {
  rateLimitPerMinute?: number;
}

const chartRangeSchema = z.enum([
  '1D',
  '5D',
  '1M',
  '6M',
  'YTD',
  '1Y',
  '5Y',
  'MAX',
]);

const sentimentSchema = z.enum(['bullish', 'neutral', 'bearish']);

const impactTagSchema = z.enum([
  'Earnings',
  'Product',
  'Legal',
  'M&A',
  'Macro',
  'Smart Money',
  'Guidance',
  'Executive',
  'Supply Chain',
  'Regulatory',
  'Anomaly',
]);

const provenanceSchema = z.enum(['live', 'cached', 'unavailable']);

const screenContextSchema = z.object({
  route: z.string().min(1).max(300).optional().default('/'),
  activeSymbol: z.string().min(1).max(20).optional(),
  chartRange: chartRangeSchema.optional(),
  primaryCurrency: z.enum(['USD', 'CAD']).optional(),
  quote: z
    .object({
      symbol: z.string(),
      priceUsd: z.number(),
      priceCad: z.number(),
      changePct: z.number(),
      fxRate: z.number(),
      isStale: z.boolean(),
      provenance: provenanceSchema.optional().default('live'),
    })
    .optional(),
  chartSummary: z
    .object({
      totalReturnPct: z.number(),
      maxDrawdownPct: z.number().optional(),
      volatilityAnnualizedPct: z.number().optional(),
      startDate: z.string().optional(),
      endDate: z.string().optional(),
    })
    .optional(),
  portfolioSummary: z
    .object({
      totalMarketValueUsd: z.number(),
      totalMarketValueCad: z.number(),
      totalUnrealizedGainPct: z.number(),
      totalDayChangePct: z.number(),
      positionsCount: z.number(),
      activeSymbolShares: z.number().optional(),
      activeSymbolUnrealizedPct: z.number().nullable().optional(),
    })
    .optional(),
  macroSummary: z
    .array(
      z.object({
        symbol: z.string(),
        label: z.string(),
        price: z.number(),
        changePct: z.number(),
      }),
    )
    .max(20)
    .optional(),
  criticalAlertsSummary: z
    .array(
      z.object({
        id: z.string(),
        symbol: z.string().optional(),
        severity: z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'NOISE']),
        headline: z.string(),
        catalystType: z.enum([
          'executive_conduct',
          'sec_8k_material',
          'earnings_shock',
          'regulatory_legal',
          'supply_chain',
          'ma_deal',
          'macro_shock',
          'price_anomaly',
          'product_launch',
          'insider_activity',
          'general_news',
        ]),
        whyItMatters: z.string().nullable().optional(),
        createdAt: z.string(),
      }),
    )
    .max(20)
    .optional(),
  visibleNews: z
    .array(
      z.object({
        id: z.string(),
        title: z.string(),
        source: z.string(),
        sentiment: sentimentSchema,
        impactTag: impactTagSchema,
        publishedAt: z.string(),
      }),
    )
    .max(30)
    .optional(),
  sentimentSummary: z
    .object({
      overallScore: z.number(),
      overallLabel: sentimentSchema,
      mentionCount24h: z.number(),
    })
    .optional(),
  smartMoneySummary: z
    .object({
      sec8kCount: z.number().optional(),
      institutionalCount: z.number(),
      insiderCount: z.number(),
      notableHighlights: z.array(z.string()).optional(),
    })
    .optional(),
  quotaRemaining: z
    .object({
      chatRemaining: z.number(),
      chatCapDaily: z.number(),
      triageRemaining: z.number(),
      triageCapDaily: z.number(),
      chatPaused: z.boolean(),
    })
    .optional(),
  visibleFilingsCount: z.number().int().nonnegative().optional(),
  contextChipLabel: z.string().max(160).optional(),
});

const chatStreamRequestSchema = z.object({
  sessionId: z.string().max(128).optional(),
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().trim().min(1).max(16000),
      }),
    )
    .min(1)
    .max(50),
  context: screenContextSchema,
  deepAnalysis: z.boolean().optional(),
  enableGoogleSearch: z.boolean().optional(),
  enableWebSearch: z.boolean().optional(),
});

const suggestionsRequestSchema = z.union([
  z.object({ screenContext: screenContextSchema }),
  z.object({ context: screenContextSchema }),
]);

export function createChatRouter(
  deps: ChatRouterDeps,
  options?: ChatRouterOptions,
): Router {
  const router = Router();

  const chatRateLimiter = rateLimit({
    windowMs: 60_000,
    limit: options?.rateLimitPerMinute ?? 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    validate: { xForwardedForHeader: false, trustProxy: false },
    keyGenerator: (req) => req.ip || 'owner',
    message: {
      error:
        'Rate limit exceeded for AI chat. Please wait a minute before trying again.',
      code: 'RATE_LIMITED',
    },
  });

  router.post(
    '/stream',
    chatRateLimiter,
    async (req: Request, res: Response): Promise<void> => {
      const parsed = chatStreamRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid chat stream request',
          details: parsed.error.flatten(),
        });
        return;
      }

      const payload = parsed.data;
      const chatRequest: ChatRequest = {
        sessionId: payload.sessionId,
        messages: payload.messages,
        context: payload.context,
        deepAnalysis: payload.deepAnalysis,
        enableGoogleSearch:
          payload.enableGoogleSearch ?? payload.enableWebSearch ?? false,
      };

      if (deps.storage) {
        void deps.storage
          .recordActivityLog({
            eventType: 'chat_request',
            userId: req.user?.id ?? null,
            username: req.user?.username ?? null,
            ip: getRequestClientIp(req),
            route: `${req.method} ${req.originalUrl || req.path}`,
            statusCode: 200,
            metadata: {
              activeSymbol: payload.context.activeSymbol ?? null,
              route: payload.context.route,
              messageCount: payload.messages.length,
              deepAnalysis: Boolean(payload.deepAnalysis),
            },
          })
          .catch(() => {
            // Non-fatal
          });
      }

      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      const abortController = new AbortController();
      const onClose = (): void => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      };
      res.on('close', onClose);

      try {
        await deps.chat.streamChat(
          chatRequest,
          (event) => {
            if (!res.writableEnded && !abortController.signal.aborted) {
              res.write(`data: ${JSON.stringify(event)}\n\n`);
            }
          },
          abortController.signal,
        );
      } catch {
        if (!res.writableEnded && !abortController.signal.aborted) {
          res.write(
            `data: ${JSON.stringify({
              type: 'error',
              error:
                'Chat stream encountered an unexpected error. Please try again.',
              code: 'STREAM_ERROR',
            })}\n\n`,
          );
        }
      } finally {
        res.off('close', onClose);
        if (!res.writableEnded) {
          res.end();
        }
      }
    },
  );

  router.post(
    '/suggestions',
    async (req: Request, res: Response): Promise<void> => {
      const parsed = suggestionsRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid suggestions request',
          details: parsed.error.flatten(),
        });
        return;
      }

      let screenContext: ScreenContextSnapshot =
        'screenContext' in parsed.data
          ? parsed.data.screenContext
          : parsed.data.context;

      if (screenContext.activeSymbol && !screenContext.quote) {
        try {
          const quote = await deps.market.getQuote(screenContext.activeSymbol);
          if (quote) {
            screenContext = {
              ...screenContext,
              quote: {
                symbol: quote.symbol,
                priceUsd: quote.priceUsd,
                priceCad: quote.priceCad,
                changePct: quote.changePct,
                fxRate: quote.fxRate,
                isStale: quote.isStale,
                provenance: quote.provenance,
              },
            };
          }
        } catch {
          // Non-fatal
        }
      }

      const questions = deps.chat.getSuggestions
        ? await deps.chat.getSuggestions(screenContext)
        : generateSuggestedQuestions(screenContext);

      res.json({ questions, suggestions: questions });
    },
  );

  return router;
}

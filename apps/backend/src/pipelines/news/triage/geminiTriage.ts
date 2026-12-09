import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import {
  normalizeTickerSymbol,
  type CatalystType,
  type CriticalSeverity,
  type ImpactDirection,
  type NewsTriageRecord,
  type PendingTriageCard,
  type SurpriseFactor,
  type TimeHorizon,
  type TriagePriceContext,
  type TriageResult,
  type WsServerMessage,
} from '@meridian/shared';
import {
  GEMINI_CALL_TIMEOUT_MS,
  withGeminiTimeout,
} from '../../../ai/geminiTimeout.js';
import type { GeminiQuotaGovernor } from '../../../ai/quotaGovernor.js';
import type { Stage1PreScoreResult } from './preScorer.js';

export const TriageBatchItemSchema = z.object({
  id: z.string(),
  severity: z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'NOISE']),
  relevancyScore: z.number().min(0).max(100).optional(),
  surpriseFactor: z
    .enum(['genuine_surprise', 'developing', 'priced_in', 'unknown'])
    .optional(),
  timeHorizon: z
    .enum(['intraday', 'multi_day', 'structural', 'unknown'])
    .optional(),
  catalystType: z
    .enum([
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
    ])
    .optional(),
  impactDirection: z
    .enum(['bullish', 'bearish', 'mixed', 'uncertain'])
    .optional(),
  confidence: z.number().min(0).max(1).optional(),
  affectedTickers: z.array(z.string()).optional(),
  whyItMatters: z.string().min(4),
  marketImpactHypothesis: z.string().optional(),
});

export const TriageBatchResponseSchema = z.union([
  z.array(TriageBatchItemSchema),
  z.object({
    items: z.array(TriageBatchItemSchema),
  }),
]);

export interface Stage2CandidateEnvelope {
  triageId: string;
  articleId: string;
  clusterKey: string;
  headline: string;
  snippet: string;
  source: string;
  url: string;
  publishedAt: string;
  sourceCount: number;
  sources: string[];
  preScore: Stage1PreScoreResult;
  priceContext: TriagePriceContext | null;
  pendingRecord: PendingTriageCard;
}

export interface GeminiTriageClientLike {
  models: {
    generateContent: (params: {
      model: string;
      contents: string;
      config?: Record<string, unknown>;
    }) => Promise<{ text?: string }>;
  };
}

/**
 * Deterministic Heuristic Safety Net (Stage 3 fallback when Gemini quota is cooling or
 * `GEMINI_API_KEY` is unset). Guarantees genuine crises (Stage 1 score >= 75, executive
 * governance probes, SEC 8-K 5.02/4.02/1.05, price anomalies) NEVER silently drop.
 */
export function buildHeuristicTriageResult(
  candidate: Stage2CandidateEnvelope,
  options: { quotaCooling?: boolean } = {},
): TriageResult {
  const { preScore, headline, sourceCount } = candidate;
  let severity: CriticalSeverity = preScore.preliminarySeverity;

  if (
    preScore.localScore >= 75 ||
    preScore.secItemCodes.some((c) => ['5.02', '4.02', '1.05'].includes(c)) ||
    (preScore.catalystType === 'executive_conduct' && preScore.localScore >= 60)
  ) {
    severity = 'CRITICAL';
  } else if (preScore.localScore >= 55) {
    severity = severity === 'CRITICAL' ? 'CRITICAL' : 'HIGH';
  } else if (preScore.localScore >= 40) {
    severity =
      severity === 'CRITICAL' || severity === 'HIGH' ? severity : 'MEDIUM';
  }

  const tickersLabel =
    preScore.affectedTickers.length > 0
      ? preScore.affectedTickers.join(', ')
      : 'broad market equities';
  const entityNote =
    preScore.matchedEntities.length > 0
      ? ` involving ${preScore.matchedEntities.slice(0, 2).join(' and ')}`
      : '';
  const sourceNote =
    sourceCount > 1
      ? ` across ${sourceCount} corroborating outlets`
      : ` reported by ${candidate.source}`;

  let coreExplanation = '';
  switch (preScore.catalystType) {
    case 'executive_conduct':
      coreExplanation = `Executive leadership or governance developments${entityNote} introduce immediate key-man and oversight risk for ${tickersLabel}${sourceNote}.`;
      break;
    case 'sec_8k_material':
      coreExplanation = `Official SEC Form 8-K material disclosure (${preScore.secItemCodes.length > 0 ? `Items ${preScore.secItemCodes.join(', ')}` : 'corporate event'}) directly impacts ${tickersLabel} fundamentals and institutional positioning.`;
      break;
    case 'earnings_shock':
      coreExplanation = `Material earnings or forward guidance revision for ${tickersLabel}${sourceNote} shifts near-term street expectations and valuation multiples.`;
      break;
    case 'regulatory_legal':
      coreExplanation = `Regulatory, antitrust, or legal enforcement action${entityNote} creates structural headline and compliance risk for ${tickersLabel}.`;
      break;
    case 'supply_chain':
      coreExplanation = `Upstream supply-chain development${entityNote} directly affects hardware/production capacity and delivery timelines for ${tickersLabel}.`;
      break;
    case 'ma_deal':
      coreExplanation = `Strategic M&A transaction news involving ${tickersLabel}${sourceNote} alters sector consolidation and capital allocation dynamics.`;
      break;
    case 'macro_shock':
      coreExplanation = `Macroeconomic policy or inflation surprise${entityNote} shifts discount rates and cross-asset risk appetite for ${tickersLabel}.`;
      break;
    case 'price_anomaly':
      coreExplanation = `Sudden intraday price and volume anomaly detected on ${tickersLabel} signaling active institutional order flow or breaking news absorption.`;
      break;
    default:
      coreExplanation = `High-signal catalyst for ${tickersLabel}${entityNote}${sourceNote}: "${headline.slice(0, 120)}".`;
      break;
  }

  const prefix = options.quotaCooling
    ? '[Heuristic Alert — AI quota cooling] '
    : '';

  return {
    id: candidate.triageId,
    severity,
    relevancyScore: preScore.relevancyScore,
    surpriseFactor: preScore.surpriseFactor,
    timeHorizon: preScore.timeHorizon,
    catalystType: preScore.catalystType,
    impactDirection: preScore.impactDirection,
    confidence: preScore.confidence,
    affectedTickers: preScore.affectedTickers,
    matchedEntities: preScore.matchedEntities,
    whyItMatters: `${prefix}${coreExplanation}`,
    marketImpactHypothesis: `${preScore.catalystType.replace(/_/g, ' ')} (${preScore.impactDirection})`,
    modelUsed: 'heuristic',
  };
}

export interface Stage2ClassifierOptions {
  apiKey?: string;
  triageModel?: string;
  fallbackModel?: string;
  debounceMs?: number;
  maxBatchSize?: number;
  timeoutMs?: number;
  quotaGovernor?: GeminiQuotaGovernor;
  createClient?: (apiKey: string) => GeminiTriageClientLike;
  onTriagePending?: (card: PendingTriageCard) => Promise<void> | void;
  onTriageComplete?: (record: NewsTriageRecord) => Promise<void> | void;
  realtime?: {
    broadcast: (message: WsServerMessage) => void;
  };
}

/**
 * Stage 2 — Micro-Batched Gemini Free-Tier Classifier + Live AI Analysis Pulse broadcaster.
 * - Immediately emits `triage_pending` (`analysisStatus: 'pending'`) when a candidate enters the queue.
 * - Debounces for `debounceMs` (default 6,000ms) up to `maxBatchSize` (default 6 candidates -> 1 single API call).
 * - Prioritizes owner's Portfolio & Watchlist candidates first in the batch.
 * - Falls back cleanly from `gemini-2.5-flash-lite` -> `gemini-2.5-flash` -> deterministic `heuristic` safety net.
 */
export class Stage2GeminiTriageClassifier {
  private readonly apiKey?: string;
  private readonly triageModel: string;
  private readonly fallbackModel: string;
  private readonly debounceMs: number;
  private readonly maxBatchSize: number;
  private readonly timeoutMs: number;
  private readonly quotaGovernor?: GeminiQuotaGovernor;
  private readonly createClient?: (apiKey: string) => GeminiTriageClientLike;
  private readonly onTriagePending?: (
    card: PendingTriageCard,
  ) => Promise<void> | void;
  private readonly onTriageComplete?: (
    record: NewsTriageRecord,
  ) => Promise<void> | void;
  private readonly realtime?: {
    broadcast: (message: WsServerMessage) => void;
  };

  private queue: Array<{
    candidate: Stage2CandidateEnvelope;
    resolve: (record: NewsTriageRecord) => void;
  }> = [];
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private activeFlushPromise: Promise<NewsTriageRecord[]> | null = null;

  constructor(options: Stage2ClassifierOptions = {}) {
    this.apiKey = options.apiKey?.trim() || undefined;
    this.triageModel = options.triageModel?.trim() || 'gemini-2.5-flash-lite';
    this.fallbackModel = options.fallbackModel?.trim() || 'gemini-2.5-flash';
    this.debounceMs = options.debounceMs ?? 6000;
    this.maxBatchSize = Math.max(1, Math.min(10, options.maxBatchSize ?? 6));
    this.timeoutMs = options.timeoutMs ?? GEMINI_CALL_TIMEOUT_MS;
    this.quotaGovernor = options.quotaGovernor;
    this.createClient = options.createClient;
    this.onTriagePending = options.onTriagePending;
    this.onTriageComplete = options.onTriageComplete;
    this.realtime = options.realtime;
  }

  /**
   * Create a `PendingTriageCard` (`analysisStatus: 'pending'`), persist/broadcast `triage_pending`
   * immediately so open Web UI clients render the circular loading spinner,
   * and enqueue the candidate into the Stage 2 micro-batch buffer.
   */
  async enqueueCandidate(
    input: {
      triageId?: string;
      articleId: string;
      clusterKey: string;
      headline: string;
      snippet?: string;
      source: string;
      url: string;
      publishedAt?: string;
      sourceCount: number;
      sources?: string[];
      preScore: Stage1PreScoreResult;
      priceContext?: TriagePriceContext | null;
      now?: Date;
    },
    options: { flushImmediately?: boolean } = {},
  ): Promise<NewsTriageRecord> {
    const nowIso = (input.now ?? new Date()).toISOString();
    const triageId =
      input.triageId ??
      `tr_${crypto.randomBytes(6).toString('hex')}`;

    const pendingRecord: PendingTriageCard = {
      id: triageId,
      clusterKey: input.clusterKey,
      articleId: input.articleId,
      headline: input.headline,
      source: input.source,
      url: input.url,
      analysisStatus: 'pending',
      stageReached: 1,
      localScore: input.preScore.localScore,
      severity: input.preScore.preliminarySeverity,
      relevancyScore: input.preScore.relevancyScore,
      surpriseFactor: input.preScore.surpriseFactor,
      timeHorizon: input.preScore.timeHorizon,
      sourceCount: input.sourceCount,
      catalystType: input.preScore.catalystType,
      impactDirection: input.preScore.impactDirection,
      confidence: input.preScore.confidence,
      affectedTickers: input.preScore.affectedTickers,
      matchedEntities: input.preScore.matchedEntities,
      whyItMatters: null,
      marketImpactHypothesis: null,
      priceContext: input.priceContext ?? null,
      modelUsed: null,
      dispatchedToDiscord: false,
      userFeedback: null,
      createdAt: nowIso,
    };

    const envelope: Stage2CandidateEnvelope = {
      triageId,
      articleId: input.articleId,
      clusterKey: input.clusterKey,
      headline: input.headline,
      snippet: input.snippet ?? input.headline,
      source: input.source,
      url: input.url,
      publishedAt: input.publishedAt ?? nowIso,
      sourceCount: input.sourceCount,
      sources: input.sources ?? [input.source],
      preScore: input.preScore,
      priceContext: input.priceContext ?? null,
      pendingRecord,
    };

    // 1. Enqueue synchronously BEFORE any await so immediate batch flushes never miss this candidate
    const completionPromise = new Promise<NewsTriageRecord>((resolve) => {
      this.queue.push({ candidate: envelope, resolve });
    });

    // 2. Immediately notify persistence & WebSocket listeners of `triage_pending`
    if (this.onTriagePending) {
      await this.onTriagePending(pendingRecord);
    }
    this.realtime?.broadcast({
      type: 'triage_pending',
      timestamp: nowIso,
      data: pendingRecord,
    });

    if (
      options.flushImmediately ||
      this.debounceMs <= 0 ||
      this.queue.length >= this.maxBatchSize
    ) {
      await this.flushPendingBatch();
    } else if (!this.debounceTimer) {
      this.debounceTimer = setTimeout(() => {
        this.debounceTimer = null;
        void this.flushPendingBatch();
      }, this.debounceMs);
      this.debounceTimer.unref?.();
    }

    return completionPromise;
  }

  /**
   * Immediately flush all queued Stage-2 candidates in micro-batches of up to `maxBatchSize` (6).
   */
  async flushPendingBatch(): Promise<NewsTriageRecord[]> {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    if (this.activeFlushPromise) {
      await this.activeFlushPromise;
    }

    if (this.queue.length === 0) {
      return [];
    }

    this.activeFlushPromise = (async () => {
      const completedAll: NewsTriageRecord[] = [];

      while (this.queue.length > 0) {
        // Prioritize Portfolio & Watchlist matches first in the queue
        this.queue.sort((a, b) => {
          const aPort = a.candidate.preScore.matchedPortfolioTickers.length > 0 ? 1 : 0;
          const bPort = b.candidate.preScore.matchedPortfolioTickers.length > 0 ? 1 : 0;
          if (aPort !== bPort) return bPort - aPort;

          const aWatch = a.candidate.preScore.matchedWatchlistTickers.length > 0 ? 1 : 0;
          const bWatch = b.candidate.preScore.matchedWatchlistTickers.length > 0 ? 1 : 0;
          if (aWatch !== bWatch) return bWatch - aWatch;

          return b.candidate.preScore.localScore - a.candidate.preScore.localScore;
        });

        const batchEntries = this.queue.splice(0, this.maxBatchSize);
        const batchCandidates = batchEntries.map((e) => e.candidate);
        const resultsById = await this.classifyBatch(batchCandidates);

        for (const entry of batchEntries) {
          const { candidate, resolve } = entry;
          const result =
            resultsById.get(candidate.triageId) ??
            buildHeuristicTriageResult(candidate);

          const isHeuristic = result.modelUsed === 'heuristic';
          const mergedTickers = Array.from(
            new Set([
              ...candidate.preScore.affectedTickers,
              ...(result.affectedTickers ?? []).map((t) =>
                normalizeTickerSymbol(t),
              ),
            ]),
          ).filter(Boolean);

          const completedRecord: NewsTriageRecord = {
            ...candidate.pendingRecord,
            analysisStatus: 'complete',
            stageReached: isHeuristic ? 3 : 2,
            severity: result.severity,
            relevancyScore: result.relevancyScore,
            surpriseFactor: result.surpriseFactor,
            timeHorizon: result.timeHorizon,
            sourceCount: candidate.sourceCount,
            catalystType: result.catalystType,
            impactDirection: result.impactDirection,
            confidence: result.confidence,
            affectedTickers: mergedTickers,
            matchedEntities:
              result.matchedEntities.length > 0
                ? result.matchedEntities
                : candidate.preScore.matchedEntities,
            whyItMatters: result.whyItMatters,
            marketImpactHypothesis: result.marketImpactHypothesis ?? null,
            modelUsed: result.modelUsed,
          };

          if (this.onTriageComplete) {
            await this.onTriageComplete(completedRecord);
          }
          this.realtime?.broadcast({
            type: 'triage_complete',
            timestamp: new Date().toISOString(),
            data: completedRecord,
          });

          completedAll.push(completedRecord);
          resolve(completedRecord);
        }
      }

      return completedAll;
    })();

    try {
      return await this.activeFlushPromise;
    } finally {
      this.activeFlushPromise = null;
    }
  }

  private async classifyBatch(
    candidates: readonly Stage2CandidateEnvelope[],
  ): Promise<Map<string, TriageResult>> {
    const out = new Map<string, TriageResult>();
    if (candidates.length === 0) return out;

    // Check API key & Quota Governor
    if (!this.apiKey) {
      for (const c of candidates) {
        out.set(c.triageId, buildHeuristicTriageResult(c));
      }
      return out;
    }

    if (this.quotaGovernor) {
      const check = await this.quotaGovernor.checkAndConsume('triage', {
        model: this.triageModel,
        requests: 1,
      });
      if (!check.allowed) {
        for (const c of candidates) {
          out.set(
            c.triageId,
            buildHeuristicTriageResult(c, { quotaCooling: true }),
          );
        }
        return out;
      }
    }

    const client: GeminiTriageClientLike = this.createClient
      ? this.createClient(this.apiKey)
      : (new GoogleGenAI({ apiKey: this.apiKey }) as unknown as GeminiTriageClientLike);

    const promptPayload = candidates.map((c) => ({
      id: c.triageId,
      headline: c.headline,
      snippet: c.snippet.slice(0, 260),
      source: c.source,
      sourceCount: c.sourceCount,
      localScore: c.preScore.localScore,
      relevancyHint: c.preScore.relevancyScore,
      detectedTickers: c.preScore.affectedTickers,
      matchedEntities: c.preScore.matchedEntities,
      secItemCodes: c.preScore.secItemCodes,
      preliminaryCatalyst: c.preScore.catalystType,
    }));

    const prompt = [
      'You are Meridian V2 Critical News Sentinel, an institutional market-intelligence triage classifier.',
      'Classify each candidate news/filing item for a single-owner equity sentinel.',
      'Rules:',
      '- CRITICAL: Executive scandals/personal conduct/departures affecting a stock (e.g. Jensen Huang board/governance/affair probe -> NVDA), SEC Form 8-K Item 5.02/4.02/1.05/1.01, surprise earnings/guidance shocks, DOJ/FDA bombshells, major supply-chain halts (TSMC/ASML/SK Hynix), or sudden intraday anomalies.',
      '- HIGH: Material product launches, M&A deals, supply-chain disruptions, or significant regulatory developments on tracked stocks.',
      '- MEDIUM: Routine company developments or sector updates.',
      '- NOISE: Clickbait, generic commentary, or retrospective filler.',
      '- whyItMatters: <= 2 crisp, factual sentences explaining the concrete stock/fundamental impact (zero fluff).',
      '',
      `Candidates JSON:\n${JSON.stringify(promptPayload)}`,
      '',
      'Return ONLY a JSON array matching:',
      '[{"id":"...","severity":"CRITICAL"|"HIGH"|"MEDIUM"|"LOW"|"NOISE","relevancyScore":0..100,"surpriseFactor":"genuine_surprise"|"developing"|"priced_in"|"unknown","timeHorizon":"intraday"|"multi_day"|"structural"|"unknown","catalystType":"executive_conduct"|"sec_8k_material"|"earnings_shock"|"regulatory_legal"|"supply_chain"|"ma_deal"|"macro_shock"|"price_anomaly"|"product_launch"|"insider_activity"|"general_news","impactDirection":"bullish"|"bearish"|"mixed"|"uncertain","confidence":0..1,"affectedTickers":["SYM"],"whyItMatters":"...","marketImpactHypothesis":"..."}]',
    ].join('\n');

    const tryModel = async (
      modelName: string,
    ): Promise<z.infer<typeof TriageBatchItemSchema>[] | null> => {
      const response = await withGeminiTimeout(
        (abortSignal) =>
          client.models.generateContent({
            model: modelName,
            contents: prompt,
            config: {
              responseMimeType: 'application/json',
              temperature: 0.1,
              maxOutputTokens: 1200,
              abortSignal,
            },
          }),
        this.timeoutMs,
      );
      const rawText = response.text?.trim();
      if (!rawText) return null;
      const parsedJson = JSON.parse(rawText) as unknown;
      const validated = TriageBatchResponseSchema.safeParse(parsedJson);
      if (!validated.success) return null;
      return Array.isArray(validated.data)
        ? validated.data
        : validated.data.items;
    };

    let items: z.infer<typeof TriageBatchItemSchema>[] | null = null;
    let usedModel = this.triageModel;

    try {
      items = await tryModel(this.triageModel);
    } catch (err) {
      const msg = err instanceof Error ? err.message.toLowerCase() : '';
      if (msg.includes('429') || msg.includes('quota') || msg.includes('rate')) {
        await this.quotaGovernor?.recordRateLimitError('triage', this.triageModel);
      }
      // Fallback to gemini-2.5-flash once, strictly governed by GeminiQuotaGovernor
      if (this.fallbackModel && this.fallbackModel !== this.triageModel) {
        const fallbackCheck = this.quotaGovernor
          ? await this.quotaGovernor.checkAndConsume('triage', {
              model: this.fallbackModel,
              requests: 1,
            })
          : { allowed: true };
        if (fallbackCheck.allowed) {
          try {
            usedModel = this.fallbackModel;
            items = await tryModel(this.fallbackModel);
          } catch (fallbackErr) {
            const fbMsg =
              fallbackErr instanceof Error
                ? fallbackErr.message.toLowerCase()
                : '';
            if (
              fbMsg.includes('429') ||
              fbMsg.includes('quota') ||
              fbMsg.includes('rate')
            ) {
              await this.quotaGovernor?.recordRateLimitError(
                'triage',
                this.fallbackModel,
              );
            }
            items = null;
          }
        }
      }
    }

    if (!items) {
      for (const c of candidates) {
        out.set(
          c.triageId,
          buildHeuristicTriageResult(c, { quotaCooling: true }),
        );
      }
      return out;
    }

    const byId = new Map(items.map((item) => [item.id, item]));
    for (const c of candidates) {
      const aiItem = byId.get(c.triageId);
      if (!aiItem) {
        out.set(c.triageId, buildHeuristicTriageResult(c));
        continue;
      }

      const mergedTickers = Array.from(
        new Set([
          ...c.preScore.affectedTickers,
          ...(aiItem.affectedTickers ?? []).map((t) =>
            normalizeTickerSymbol(t),
          ),
        ]),
      ).filter(Boolean);

      out.set(c.triageId, {
        id: c.triageId,
        severity: aiItem.severity as CriticalSeverity,
        relevancyScore: Math.round(
          aiItem.relevancyScore ?? c.preScore.relevancyScore,
        ),
        surpriseFactor: (aiItem.surpriseFactor ??
          c.preScore.surpriseFactor) as SurpriseFactor,
        timeHorizon: (aiItem.timeHorizon ??
          c.preScore.timeHorizon) as TimeHorizon,
        catalystType: (aiItem.catalystType ??
          c.preScore.catalystType) as CatalystType,
        impactDirection: (aiItem.impactDirection ??
          c.preScore.impactDirection) as ImpactDirection,
        confidence: aiItem.confidence ?? c.preScore.confidence,
        affectedTickers: mergedTickers,
        matchedEntities: c.preScore.matchedEntities,
        whyItMatters: aiItem.whyItMatters.trim(),
        marketImpactHypothesis: aiItem.marketImpactHypothesis?.trim(),
        modelUsed: usedModel,
      });
    }

    return out;
  }
}

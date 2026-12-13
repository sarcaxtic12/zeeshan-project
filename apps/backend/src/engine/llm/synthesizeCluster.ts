import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import type {
  ClusterSourceChip,
  ExposureImpactCard,
  SourceTier,
  TimingState,
  VerificationAuditJson,
} from '@meridian/shared';
import { z } from 'zod';
import { config } from '../../config.js';

export const ConfirmedFactSchema = z.strictObject({
  statement: z.string().min(10).max(280),
  sourceIds: z.array(z.string().regex(/^S\d+$/)).min(1).max(6),
});

export const UnverifiedClaimSchema = z.strictObject({
  statement: z.string().min(10).max(280),
  sourceIds: z.array(z.string().regex(/^S\d+$/)).max(6),
  forceDemotedReason: z.string().max(200).nullable().optional(),
});

export const ImpactMechanismSchema = z.strictObject({
  symbol: z.string().min(1).max(12),
  mechanism: z.string().min(10).max(240),
});

export const ClusterSynthesisSchema = z.strictObject({
  headline: z.string().min(8).max(180),
  confirmedFacts: z.array(ConfirmedFactSchema).max(6),
  unverifiedOrSpeculativeClaims: z.array(UnverifiedClaimSchema).max(6),
  impactMechanisms: z.array(ImpactMechanismSchema).max(8),
  calmActionFraming: z.string().min(20).max(400),
});

export type ConfirmedFact = z.infer<typeof ConfirmedFactSchema>;
export type UnverifiedClaim = z.infer<typeof UnverifiedClaimSchema>;
export type ImpactMechanism = z.infer<typeof ImpactMechanismSchema>;
export type ClusterSynthesis = z.infer<typeof ClusterSynthesisSchema>;

export type AiDisclosure = 'ai_synthesized' | 'deterministic_extractive';

export interface PostLlmGateContext {
  sources: ClusterSourceChip[];
  audit: VerificationAuditJson;
  primaryTimingState: TimingState;
}

export interface SynthesizeClusterInput {
  headline: string;
  sources: ClusterSourceChip[];
  audit: VerificationAuditJson;
  impacts: ExposureImpactCard[];
  primaryTimingState: TimingState;
  maxAbsZScore?: number;
}

export interface GenerateJsonRequest {
  model: string;
  thinkingLevel: 'MINIMAL' | 'LOW';
  prompt: string;
  systemInstruction: string;
  jsonSchema: unknown;
}

export interface SynthesizeClusterOptions {
  apiKey?: string;
  liteModel?: string;
  strongModel?: string;
  quotaAllowed?: boolean;
  timeoutMs?: number;
  generateJson?: (req: GenerateJsonRequest) => Promise<string>;
}

export interface SynthesizeClusterResult {
  synthesis: ClusterSynthesis;
  aiDisclosure: AiDisclosure;
  modelUsed: string | null;
}

export const CALM_FRAMING_TEMPLATES: Record<TimingState, string> = {
  HALTED_PENDING_NEWS:
    'Trading is currently halted pending official news dissemination. Monitor exchange notices and primary filings calmly rather than reacting to reopening volatility.',
  MARKET_CLOSED_PENDING_OPEN:
    'Regular market sessions are closed and price discovery is pending the next open. Review primary disclosures and cross-source corroboration before drawing conclusions from thin extended-hours quotes.',
  UNVERIFIED_RUMOR_OVERREACTION:
    'Observed price movement appears tied to unverified or disputed claims. Treat social chatter and single-outlet rumors with skepticism until primary regulatory or issuer confirmation arrives.',
  EARLY_UNPRICED:
    'Corroborated reporting has emerged with limited observed market reaction so far. Verify primary filings, exposure pathways, and quote freshness carefully before assuming the catalyst is overlooked.',
  ACTIVELY_REACTING:
    'The market is actively repricing this catalyst with elevated intraday movement. Allow initial order-flow volatility to settle and focus on confirmed fundamentals over short-term tape noise.',
  LIKELY_PRICED_IN:
    'Significant price and volume adjustment has already occurred since the initial wire anchor. Assume headline details are largely reflected in current pricing and monitor for follow-through disclosures.',
  NO_MATERIAL_REACTION_OR_PRICED_PRIOR:
    'Market pricing shows minimal material reaction since the wire anchor, suggesting the development was either anticipated or immaterial to valuation. Continue routine monitoring without forcing a thesis.',
};

export const ADVICE_BLOCKER_RE =
  /\b(?:strong buy|buy now|sell immediately|short this|load up on|guaranteed gain|price target of|must buy|dump your shares|buy\s+[A-Z]{1,5}\s+now)\b/i;

const ABSOLUTE_CERTAINTY_RE =
  /\b(?:confirmed|officially|announced definitively|proved|proves|will definitely|guarantees|eliminates|causes|will force|will cause)\b/i;

const STRONG_CAUSAL_RE =
  /\b(?:causes|will force|guarantees|confirms|proves|eliminates|will cause|officially)\b/i;

const HEDGING_RE =
  /\b(?:may|could|might|reportedly|allegedly|considering|people familiar|sources say|potential|rumor)\b/i;

const TIER_PRIORITY: Record<SourceTier, number> = {
  PRIMARY_REGULATORY: 0,
  ISSUER_WIRE: 1,
  EDITORIAL_T1: 2,
  EDITORIAL_T2: 3,
  SECONDARY_TRADE: 4,
  UNVERIFIED_SOCIAL: 5,
};

const DEFAULT_TIMEOUT_MS = 20_000;

const SYSTEM_INSTRUCTION = [
  'You are Meridian, a strict financial news verification and market-impact analyst.',
  'Follow these epistemic rules without exception:',
  '1. Closed-world grounding: Cite ONLY source IDs (S1..Sk) provided in the prompt. Never invent facts, numbers, or citations.',
  '2. ForceBench calibration: Place a claim in confirmedFacts ONLY if it is directly supported by authoritative provided sources. Preserve hedging ("reportedly", "according to sources") when source text is hedged. Never upgrade rumors or anonymous leaks to absolute certainty.',
  '3. Zero investment advice: Never output buy/sell/short directives, price targets, or guaranteed return language. Keep calmActionFraming strictly neutral, factual, and monitoring-oriented.',
  '4. Return valid JSON conforming strictly to the provided schema.',
].join('\n');

function truncateText(text: string, maxLen: number): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 3).trimEnd()}...`;
}

function clampStatement(text: string, fallback: string): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  const base = cleaned.length >= 10 ? cleaned : fallback;
  return truncateText(base, 280);
}

function neutralizeMechanism(symbol: string): string {
  return truncateText(
    `Direct or supply-chain exposure to ${symbol}; monitor official disclosures for fundamental impact.`,
    240,
  );
}

export function applyPostLlmGates(
  raw: ClusterSynthesis,
  context: PostLlmGateContext,
): ClusterSynthesis {
  const sourceById = new Map<string, ClusterSourceChip>();
  for (const source of context.sources) {
    sourceById.set(source.sourceId, source);
  }

  const hasPrimaryOrWire =
    context.audit.regulatoryPoints > 0 ||
    context.audit.wirePoints > 0 ||
    context.sources.some(
      (s) => s.tier === 'PRIMARY_REGULATORY' || s.tier === 'ISSUER_WIRE',
    );

  const confirmedFacts: ConfirmedFact[] = [];
  const unverifiedOrSpeculativeClaims: UnverifiedClaim[] = [];

  for (const fact of raw.confirmedFacts) {
    const validIds = Array.from(
      new Set(fact.sourceIds.filter((id) => sourceById.has(id))),
    ).slice(0, 6);

    if (validIds.length === 0) {
      continue;
    }

    const citedSources = validIds.map((id) => sourceById.get(id)!);
    const allLowTier = citedSources.every(
      (s) => s.tier === 'UNVERIFIED_SOCIAL' || s.tier === 'SECONDARY_TRADE',
    );
    const allPassagesHedged = citedSources.every((s) =>
      HEDGING_RE.test(s.verbatimPassage ?? ''),
    );

    let demoteReason: string | null = null;
    if (allLowTier) {
      demoteReason =
        'Demoted: cited sources are limited to secondary trade or unverified social outlets.';
    } else if (!hasPrimaryOrWire && ABSOLUTE_CERTAINTY_RE.test(fact.statement)) {
      demoteReason =
        'Demoted: absolute certainty language without primary regulatory or issuer wire confirmation.';
    } else if (STRONG_CAUSAL_RE.test(fact.statement) && allPassagesHedged) {
      demoteReason =
        'Demoted: strong causal or certainty language while all cited passages contain hedging.';
    }

    if (demoteReason) {
      unverifiedOrSpeculativeClaims.push({
        statement: fact.statement,
        sourceIds: validIds,
        forceDemotedReason: demoteReason,
      });
    } else {
      confirmedFacts.push({
        statement: fact.statement,
        sourceIds: validIds,
      });
    }
  }

  for (const claim of raw.unverifiedOrSpeculativeClaims) {
    const validIds = Array.from(
      new Set(claim.sourceIds.filter((id) => sourceById.has(id))),
    ).slice(0, 6);
    unverifiedOrSpeculativeClaims.push({
      statement: claim.statement,
      sourceIds: validIds,
      forceDemotedReason: claim.forceDemotedReason ?? null,
    });
  }

  const impactMechanisms: ImpactMechanism[] = raw.impactMechanisms
    .slice(0, 8)
    .map((item) => ({
      symbol: item.symbol,
      mechanism: ADVICE_BLOCKER_RE.test(item.mechanism)
        ? neutralizeMechanism(item.symbol)
        : item.mechanism,
    }));

  const calmActionFraming = ADVICE_BLOCKER_RE.test(raw.calmActionFraming)
    ? CALM_FRAMING_TEMPLATES[context.primaryTimingState]
    : raw.calmActionFraming;

  const safeConfirmedFacts = confirmedFacts
    .filter((f) => !ADVICE_BLOCKER_RE.test(f.statement))
    .slice(0, 6);

  return {
    headline: ADVICE_BLOCKER_RE.test(raw.headline)
      ? 'Developing market event under verification'
      : raw.headline,
    confirmedFacts: safeConfirmedFacts,
    unverifiedOrSpeculativeClaims: unverifiedOrSpeculativeClaims.slice(0, 6),
    impactMechanisms,
    calmActionFraming,
  };
}

export function buildDeterministicFallbackSynthesis(
  input: SynthesizeClusterInput,
): SynthesizeClusterResult {
  const sortedSources = [...input.sources].sort(
    (a, b) => TIER_PRIORITY[a.tier] - TIER_PRIORITY[b.tier],
  );

  const confirmedFacts: ConfirmedFact[] = [];
  const unverifiedOrSpeculativeClaims: UnverifiedClaim[] = [];

  const allowConfirmed =
    input.audit.tier === 'confirmed' || input.audit.tier === 'corroborated';

  for (const source of sortedSources) {
    const excerpt = source.verbatimPassage?.trim();
    const rawStatement = excerpt
      ? `${source.sourceName}: ${excerpt}`
      : `${source.sourceName} reported on ${input.headline}.`;
    const statement = clampStatement(
      rawStatement,
      `${source.sourceName} published coverage regarding this event.`,
    );

    const isAuthoritative =
      source.tier === 'PRIMARY_REGULATORY' ||
      source.tier === 'ISSUER_WIRE' ||
      source.tier === 'EDITORIAL_T1' ||
      source.tier === 'EDITORIAL_T2';

    if (allowConfirmed && isAuthoritative && confirmedFacts.length < 4) {
      confirmedFacts.push({
        statement,
        sourceIds: [source.sourceId],
      });
    } else if (unverifiedOrSpeculativeClaims.length < 4) {
      unverifiedOrSpeculativeClaims.push({
        statement,
        sourceIds: [source.sourceId],
        forceDemotedReason: null,
      });
    }
  }

  const impactMechanisms: ImpactMechanism[] = input.impacts
    .slice(0, 8)
    .map((impact) => {
      const candidate =
        impact.mechanismSummary?.trim() ||
        (impact.pathLabels.length > 0
          ? `Exposure path: ${impact.pathLabels.join(' -> ')}.`
          : neutralizeMechanism(impact.symbol));
      const mechanism =
        candidate.length >= 10
          ? truncateText(candidate, 240)
          : neutralizeMechanism(impact.symbol);
      return {
        symbol: impact.symbol,
        mechanism,
      };
    });

  const headline =
    input.headline.trim().length >= 8
      ? truncateText(input.headline, 180)
      : 'Developing market story under verification';

  const rawSynthesis: ClusterSynthesis = {
    headline,
    confirmedFacts,
    unverifiedOrSpeculativeClaims,
    impactMechanisms,
    calmActionFraming: CALM_FRAMING_TEMPLATES[input.primaryTimingState],
  };

  const gated = applyPostLlmGates(rawSynthesis, {
    sources: input.sources,
    audit: input.audit,
    primaryTimingState: input.primaryTimingState,
  });

  return {
    synthesis: gated,
    aiDisclosure: 'deterministic_extractive',
    modelUsed: null,
  };
}

function buildSynthesisPrompt(input: SynthesizeClusterInput): string {
  const sourceLines = input.sources.map((s) => {
    const passage = s.verbatimPassage
      ? truncateText(s.verbatimPassage, 420)
      : '(no verbatim excerpt available)';
    return `- [${s.sourceId}] ${s.sourceName} (${s.domain}, tier=${s.tier}, status=${s.extractionStatus}, published=${s.publishedAt}): ${passage}`;
  });

  const impactLines = input.impacts.slice(0, 8).map((imp) => {
    const zStr =
      imp.intradayZScore !== null ? `z=${imp.intradayZScore.toFixed(2)}` : 'z=n/a';
    const deltaStr =
      imp.deltaSinceWirePct !== null
        ? `delta=${imp.deltaSinceWirePct.toFixed(2)}%`
        : 'delta=n/a';
    return `- ${imp.symbol} (hop=${imp.hopCount}, timing=${imp.timingState}, ${deltaStr}, ${zStr}): ${imp.mechanismSummary || imp.pathLabels.join(' -> ')}`;
  });

  return [
    `Cluster Headline: ${input.headline}`,
    `Verification Score: ${input.audit.finalScore.toFixed(2)}/10 (tier=${input.audit.tier}, paywallLimited=${input.audit.paywallLimited}, independentCount=${input.audit.independentCount})`,
    `Primary Timing State: ${input.primaryTimingState}`,
    '',
    'Sources (cite ONLY these IDs):',
    ...(sourceLines.length > 0 ? sourceLines : ['- (no sources provided)']),
    '',
    'Exposed Tickers:',
    ...(impactLines.length > 0 ? impactLines : ['- (none identified)']),
    '',
    'Synthesize a concise, factual JSON response adhering strictly to the schema.',
  ].join('\n');
}

function computeMaxAbsZScore(input: SynthesizeClusterInput): number {
  if (
    typeof input.maxAbsZScore === 'number' &&
    Number.isFinite(input.maxAbsZScore)
  ) {
    return Math.abs(input.maxAbsZScore);
  }
  let maxZ = 0;
  for (const impact of input.impacts) {
    if (
      typeof impact.intradayZScore === 'number' &&
      Number.isFinite(impact.intradayZScore)
    ) {
      const absZ = Math.abs(impact.intradayZScore);
      if (absZ > maxZ) maxZ = absZ;
    }
  }
  return maxZ;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Gemini synthesis timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export async function synthesizeCluster(
  input: SynthesizeClusterInput,
  options?: SynthesizeClusterOptions,
): Promise<SynthesizeClusterResult> {
  if (options?.quotaAllowed === false) {
    return buildDeterministicFallbackSynthesis(input);
  }

  const liteModel = options?.liteModel ?? config.gemini.liteModel;
  const strongModel = options?.strongModel ?? config.gemini.strongModel;
  const maxAbsZScore = computeMaxAbsZScore(input);

  const shouldEscalate =
    input.audit.finalScore >= 7.0 && maxAbsZScore >= 2.0;
  const model = shouldEscalate ? strongModel : liteModel;
  const thinkingLevel: 'MINIMAL' | 'LOW' = shouldEscalate ? 'LOW' : 'MINIMAL';

  const apiKey = options?.apiKey ?? config.gemini.apiKey;
  if (!options?.generateJson && !apiKey) {
    return buildDeterministicFallbackSynthesis(input);
  }

  const prompt = buildSynthesisPrompt(input);
  const jsonSchema = z.toJSONSchema(ClusterSynthesisSchema);
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  try {
    let rawJsonText: string;

    if (options?.generateJson) {
      rawJsonText = await withTimeout(
        options.generateJson({
          model,
          thinkingLevel,
          prompt,
          systemInstruction: SYSTEM_INSTRUCTION,
          jsonSchema,
        }),
        timeoutMs,
      );
    } else {
      const ai = new GoogleGenAI({ apiKey: apiKey! });
      const response = await withTimeout(
        ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            systemInstruction: SYSTEM_INSTRUCTION,
            responseMimeType: 'application/json',
            responseJsonSchema: jsonSchema,
            maxOutputTokens: 2048,
            thinkingConfig: {
              thinkingLevel:
                thinkingLevel === 'LOW'
                  ? ThinkingLevel.LOW
                  : ThinkingLevel.MINIMAL,
            },
          },
        }),
        timeoutMs,
      );
      rawJsonText = response.text ?? '';
    }

    if (!rawJsonText.trim()) {
      return buildDeterministicFallbackSynthesis(input);
    }

    const parsed: unknown = JSON.parse(rawJsonText);
    const validated = ClusterSynthesisSchema.safeParse(parsed);
    if (!validated.success) {
      return buildDeterministicFallbackSynthesis(input);
    }

    const gated = applyPostLlmGates(validated.data, {
      sources: input.sources,
      audit: input.audit,
      primaryTimingState: input.primaryTimingState,
    });

    return {
      synthesis: gated,
      aiDisclosure: 'ai_synthesized',
      modelUsed: model,
    };
  } catch (err) {
    // Graceful degradation on 429/403/timeout/malformed JSON/network failure
    const message = err instanceof Error ? err.message : String(err);
    if (config.nodeEnv !== 'test') {
      console.warn(
        `[synthesizeCluster] Falling back to deterministic extractive synthesis: ${message}`,
      );
    }
    return buildDeterministicFallbackSynthesis(input);
  }
}

import type { ChartRange, Quote } from './market.js';
import type { ImpactTag, SentimentLabel } from './news.js';
import type { CurrencyCode } from './user.js';

export interface ScreenContextSnapshot {
  route: string;
  activeSymbol?: string;
  chartRange?: ChartRange;
  primaryCurrency?: CurrencyCode;
  quote?: Pick<
    Quote,
    'symbol' | 'priceUsd' | 'priceCad' | 'changePct' | 'fxRate' | 'isStale'
  >;
  chartSummary?: {
    totalReturnPct: number;
    maxDrawdownPct?: number;
    volatilityAnnualizedPct?: number;
    startDate?: string;
    endDate?: string;
  };
  visibleNews?: Array<{
    id: string;
    title: string;
    source: string;
    sentiment: SentimentLabel;
    impactTag: ImpactTag;
    publishedAt: string;
  }>;
  sentimentSummary?: {
    overallScore: number;
    overallLabel: SentimentLabel;
    mentionCount24h: number;
  };
  projectionsSummary?: {
    shortTermDirection?: string;
    analystTargetMeanUsd?: number;
    consensusLabel?: string;
  };
  smartMoneySummary?: {
    institutionalCount: number;
    insiderCount: number;
    congressCount: number;
    notableHighlights?: string[];
  };
  visibleFilingsCount?: number;
  contextChipLabel?: string;
}

export interface ChatCitation {
  id: string;
  kind:
    | 'news'
    | 'filing_13f'
    | 'form4'
    | 'congress'
    | 'chart'
    | 'projection'
    | 'web';
  label: string;
  symbol?: string;
  targetId?: string;
  route?: string;
  url?: string;
}

export interface ChatToolCallRecord {
  id: string;
  name: string;
  args: Record<string, unknown>;
  status: 'running' | 'completed' | 'error';
  summary?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  createdAt: string;
  citations?: ChatCitation[];
  toolCalls?: ChatToolCallRecord[];
  deepAnalysis?: boolean;
  isError?: boolean;
  suggestedQuestions?: string[];
}

export type ChatStreamEvent =
  | { type: 'token'; delta: string }
  | { type: 'tool_call'; toolCall: ChatToolCallRecord }
  | { type: 'tool_result'; toolCall: ChatToolCallRecord }
  | { type: 'citations'; citations: ChatCitation[] }
  | { type: 'suggested_questions'; questions: string[] }
  | { type: 'done'; messageId: string; disclaimer: string }
  | { type: 'error'; error: string; code?: string };

export interface ChatRequest {
  sessionId?: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  context: ScreenContextSnapshot;
  deepAnalysis?: boolean;
  enableGoogleSearch?: boolean;
}

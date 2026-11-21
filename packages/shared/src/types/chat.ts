import type { ChartRange, Quote } from './market.js';
import type {
  CatalystType,
  CriticalSeverity,
  ImpactTag,
  SentimentLabel,
} from './news.js';
import type { CurrencyCode } from './user.js';

export interface ScreenContextSnapshot {
  route: string;
  activeSymbol?: string;
  chartRange?: ChartRange;
  primaryCurrency?: CurrencyCode;
  quote?: Pick<
    Quote,
    | 'symbol'
    | 'priceUsd'
    | 'priceCad'
    | 'changePct'
    | 'fxRate'
    | 'isStale'
    | 'provenance'
  >;
  chartSummary?: {
    totalReturnPct: number;
    maxDrawdownPct?: number;
    volatilityAnnualizedPct?: number;
    startDate?: string;
    endDate?: string;
  };
  portfolioSummary?: {
    totalMarketValueUsd: number;
    totalMarketValueCad: number;
    totalUnrealizedGainPct: number;
    totalDayChangePct: number;
    positionsCount: number;
    activeSymbolShares?: number;
    activeSymbolUnrealizedPct?: number | null;
  };
  macroSummary?: Array<{
    symbol: string;
    label: string;
    price: number;
    changePct: number;
  }>;
  criticalAlertsSummary?: Array<{
    id: string;
    symbol?: string;
    severity: CriticalSeverity;
    headline: string;
    catalystType: CatalystType;
    whyItMatters?: string | null;
    createdAt: string;
  }>;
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
  smartMoneySummary?: {
    sec8kCount?: number;
    institutionalCount: number;
    insiderCount: number;
    notableHighlights?: string[];
  };
  quotaRemaining?: {
    chatRemaining: number;
    chatCapDaily: number;
    triageRemaining: number;
    triageCapDaily: number;
    chatPaused: boolean;
  };
  visibleFilingsCount?: number;
  contextChipLabel?: string;
}

export interface ChatCitation {
  id: string;
  kind:
    | 'news'
    | 'triage'
    | 'sec_8k'
    | 'filing_13f'
    | 'form4'
    | 'chart'
    | 'portfolio'
    | 'calendar'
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

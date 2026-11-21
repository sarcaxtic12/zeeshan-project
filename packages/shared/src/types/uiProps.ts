import type { CalendarEvent } from './calendar.js';
import type { ChatCitation, ScreenContextSnapshot } from './chat.js';
import type {
  BubbleMarketStock,
  ChartCatalystMarker,
  ChartRange,
  CompareResponse,
  HistoryResponse,
} from './market.js';
import type {
  CatalystType,
  CriticalSeverity,
  ImpactTag,
  NewsCluster,
  NewsTriageRecord,
  SentimentLabel,
  SentimentResponse,
  TriageFeedbackAction,
} from './news.js';
import type {
  FundProfile,
  InsiderTrade,
  InstitutionalHolding,
  Sec8kFilingEvent,
} from './smartMoney.js';
import type { CurrencyCode, PortfolioSummary } from './user.js';

export interface HistoricalChartProps {
  symbol: string;
  history?: HistoryResponse | null;
  range: ChartRange;
  onRangeChange: (range: ChartRange) => void;
  mode?: 'line' | 'candlestick';
  onModeChange?: (mode: 'line' | 'candlestick') => void;
  primaryCurrency: CurrencyCode;
  fxRate: number;
  showSma50?: boolean;
  showSma200?: boolean;
  showDrawdowns?: boolean;
  showCatalystMarkers?: boolean;
  catalysts?: ChartCatalystMarker[];
  onSelectCatalyst?: (catalyst: ChartCatalystMarker) => void;
  compareData?: CompareResponse | null;
  compareSymbols?: string[];
  onToggleCompareSymbol?: (symbol: string) => void;
  isLoading?: boolean;
}

export interface BubbleMarketMapSharedProps {
  stocks: BubbleMarketStock[];
  primaryCurrency: CurrencyCode;
  fxRate: number;
  grouping?: 'all' | 'watchlist' | 'sector';
  onGroupingChange?: (grouping: 'all' | 'watchlist' | 'sector') => void;
  onSelectTicker: (symbol: string) => void;
  isLoading?: boolean;
}

export interface SentimentPanelProps {
  symbol: string;
  sentiment?: SentimentResponse | null;
  primaryCurrency?: CurrencyCode;
  fxRate?: number;
  isLoading?: boolean;
}

export interface NewsRadarProps {
  items: NewsTriageRecord[];
  selectedSeverity?: CriticalSeverity | 'ALL';
  selectedCatalyst?: CatalystType | 'ALL';
  watchlistOnly?: boolean;
  onFilterChange?: (filters: {
    severity?: CriticalSeverity | 'ALL';
    catalyst?: CatalystType | 'ALL';
    watchlistOnly?: boolean;
  }) => void;
  onFeedback?: (triageId: string, action: TriageFeedbackAction) => void;
  onSelectTicker?: (symbol: string) => void;
  isLoading?: boolean;
}

export interface NewsFeedProps {
  clusters: NewsCluster[];
  activeSymbol?: string;
  pendingNewCount?: number;
  onLoadPendingNew?: () => void;
  selectedSource?: string;
  selectedSentiment?: SentimentLabel | 'all';
  selectedImpactTag?: ImpactTag | 'all';
  onFilterChange?: (filters: {
    source?: string;
    sentiment?: SentimentLabel | 'all';
    impactTag?: ImpactTag | 'all';
    timeWindow?: string;
  }) => void;
  onSelectTicker?: (symbol: string) => void;
  isLoading?: boolean;
}

export interface Sec8kTableProps {
  events: Sec8kFilingEvent[];
  onSelectTicker?: (symbol: string) => void;
  isLoading?: boolean;
}

export interface InstitutionalTableProps {
  holdings: InstitutionalHolding[];
  lagNotice: string;
  onSelectFund?: (fundId: string) => void;
  onSelectTicker?: (symbol: string) => void;
  isLoading?: boolean;
}

export interface InsiderTableProps {
  trades: InsiderTrade[];
  onSelectTicker?: (symbol: string) => void;
  isLoading?: boolean;
}

export interface FundPortfolioChartProps {
  fund: FundProfile;
  holdings: InstitutionalHolding[];
  onSelectTicker?: (symbol: string) => void;
  isLoading?: boolean;
}

export interface PortfolioOverviewProps {
  summary: PortfolioSummary;
  primaryCurrency: CurrencyCode;
  onSelectTicker?: (symbol: string) => void;
  isLoading?: boolean;
}

export interface CalendarCountdownProps {
  events: CalendarEvent[];
  onSelectTicker?: (symbol: string) => void;
  isLoading?: boolean;
}

export interface ChatWidgetProps {
  screenContext: ScreenContextSnapshot;
  isOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  onNavigateCitation?: (citation: ChatCitation) => void;
  suggestedQuestions?: string[];
}

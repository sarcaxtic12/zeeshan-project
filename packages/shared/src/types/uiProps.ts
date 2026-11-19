import type { ChatCitation, ScreenContextSnapshot } from './chat.js';
import type {
  ChartRange,
  CompareResponse,
  HeatmapSector,
  HistoryResponse,
} from './market.js';
import type {
  ImpactTag,
  NewsCluster,
  SentimentLabel,
  SentimentResponse,
} from './news.js';
import type {
  AnalystConsensus,
  CatalystMarker,
  LongTermBandPoint,
  ShortTermTrajectory,
} from './projections.js';
import type {
  CongressTrade,
  FundProfile,
  InsiderTrade,
  InstitutionalHolding,
} from './smartMoney.js';
import type { CurrencyCode } from './user.js';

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
  compareData?: CompareResponse | null;
  compareSymbols?: string[];
  onToggleCompareSymbol?: (symbol: string) => void;
  isLoading?: boolean;
}

export interface ShortTermTrajectoryChartProps {
  symbol: string;
  trajectory?: ShortTermTrajectory | null;
  primaryCurrency: CurrencyCode;
  fxRate: number;
  disclaimer: string;
  onSelectCatalyst?: (catalyst: CatalystMarker) => void;
  isLoading?: boolean;
}

export interface LongTermProjectionChartProps {
  symbol: string;
  currentPriceUsd: number;
  bands: LongTermBandPoint[];
  analystConsensus?: AnalystConsensus | null;
  primaryCurrency: CurrencyCode;
  fxRate: number;
  disclaimer: string;
  isLoading?: boolean;
}

export interface SentimentPanelProps {
  symbol: string;
  sentiment?: SentimentResponse | null;
  primaryCurrency?: CurrencyCode;
  fxRate?: number;
  isLoading?: boolean;
}

export interface SectorHeatmapProps {
  sectors: HeatmapSector[];
  primaryCurrency: CurrencyCode;
  onSelectTicker: (symbol: string) => void;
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

export interface CongressTableProps {
  trades: CongressTrade[];
  onSelectTicker?: (symbol: string) => void;
  onSelectPolitician?: (politician: string) => void;
  isLoading?: boolean;
}

export interface FundPortfolioChartProps {
  fund: FundProfile;
  holdings: InstitutionalHolding[];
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

import type {
  AlertEvent,
  AlertRule,
  AnalystConsensus,
  AuthUser,
  ChartRange,
  ChatRequest,
  ChatStreamEvent,
  CompanyProfile,
  CompareResponse,
  CongressTrade,
  CurrencyCode,
  EarningsCalendarItem,
  FundProfile,
  FxRate,
  HistoryResponse,
  ImpactTag,
  InsiderTrade,
  InstitutionalHolding,
  MarketOverview,
  MarketStatusInfo,
  NewsArticle,
  NewsCluster,
  OhlcvBar,
  ProjectionsResponse,
  Quote,
  SentimentLabel,
  SentimentResponse,
  SmartMoneyTickerResponse,
  UserSettings,
  WatchlistItem,
  WsServerMessage,
} from '@meridian/shared';
import type { AppConfig } from '../config.js';

export interface StoredUserRecord extends AuthUser {
  passwordHash?: string | null;
}

export interface PushSubscriptionRecord {
  id: string;
  userId: string;
  kind: 'web_push' | 'fcm';
  endpointOrToken: string;
  payloadJson: string;
  createdAt: string;
}

export interface StorageAdapter {
  init(): Promise<void>;
  close(): Promise<void>;
  healthCheck(): Promise<{
    ok: boolean;
    engine: 'postgres' | 'sqlite';
    latencyMs: number;
  }>;

  // Tickers & Market Data
  upsertTickers(tickers: readonly CompanyProfile[]): Promise<void>;
  getTickers(): Promise<CompanyProfile[]>;
  upsertQuotes(quotes: readonly Quote[]): Promise<void>;
  getQuote(symbol: string): Promise<Quote | null>;
  getAllQuotes(): Promise<Quote[]>;
  upsertFxRate(fx: FxRate): Promise<void>;
  getLatestFxRate(): Promise<FxRate | null>;
  upsertOhlcvBars(symbol: string, bars: readonly OhlcvBar[]): Promise<void>;
  getOhlcvBars(
    symbol: string,
    fromDate?: string,
    toDate?: string,
  ): Promise<OhlcvBar[]>;

  // News & Sentiment
  upsertNewsArticles(articles: readonly NewsArticle[]): Promise<number>;
  getNewsArticles(filters?: {
    symbol?: string;
    source?: string;
    sentiment?: SentimentLabel;
    impactTag?: ImpactTag;
    isInvestorNews?: boolean;
    sinceIso?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ articles: NewsArticle[]; total: number }>;
  saveSentimentSnapshot(snapshot: SentimentResponse): Promise<void>;
  getSentimentSnapshot(symbol: string): Promise<SentimentResponse | null>;

  // Smart Money
  upsertFunds(funds: readonly FundProfile[]): Promise<void>;
  getFunds(): Promise<FundProfile[]>;
  upsertInstitutionalHoldings(
    holdings: readonly InstitutionalHolding[],
  ): Promise<void>;
  getInstitutionalHoldingsBySymbol(
    symbol: string,
  ): Promise<InstitutionalHolding[]>;
  getInstitutionalHoldingsByFund(
    fundId: string,
  ): Promise<InstitutionalHolding[]>;
  upsertInsiderTrades(trades: readonly InsiderTrade[]): Promise<void>;
  getInsiderTrades(filters?: {
    symbol?: string;
    notableOnly?: boolean;
    limit?: number;
  }): Promise<InsiderTrade[]>;
  upsertCongressTrades(trades: readonly CongressTrade[]): Promise<void>;
  getCongressTrades(filters?: {
    symbol?: string;
    chamber?: 'House' | 'Senate';
    politician?: string;
    limit?: number;
  }): Promise<CongressTrade[]>;

  // Analyst Consensus
  upsertAnalystConsensus(consensus: AnalystConsensus): Promise<void>;
  getAnalystConsensus(symbol: string): Promise<AnalystConsensus | null>;

  // Users, Settings, Watchlist & Alerts
  getOrCreateGuestUser(guestId: string): Promise<AuthUser>;
  getUserById(userId: string): Promise<StoredUserRecord | null>;
  getUserByEmail(email: string): Promise<StoredUserRecord | null>;
  createUser(input: {
    id: string;
    email: string;
    displayName: string;
    passwordHash: string;
  }): Promise<AuthUser>;
  getUserSettings(userId: string): Promise<UserSettings | null>;
  upsertUserSettings(userId: string, settings: UserSettings): Promise<void>;
  getWatchlist(userId: string): Promise<WatchlistItem[]>;
  replaceWatchlist(
    userId: string,
    items: readonly WatchlistItem[],
  ): Promise<void>;
  getAlertRules(userId?: string): Promise<AlertRule[]>;
  upsertAlertRule(rule: AlertRule): Promise<void>;
  deleteAlertRule(userId: string, ruleId: string): Promise<void>;
  saveAlertEvent(event: AlertEvent): Promise<void>;
  getAlertEvents(userId: string, limit?: number): Promise<AlertEvent[]>;
  markAlertRead(userId: string, eventId: string): Promise<void>;
  savePushSubscription(record: PushSubscriptionRecord): Promise<void>;
  getPushSubscriptions(userId: string): Promise<PushSubscriptionRecord[]>;
}

export interface CacheAdapter {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T, ttlSeconds?: number): Promise<void>;
  del(key: string): Promise<void>;
  publish(channel: string, payload: unknown): Promise<void>;
  subscribe(
    channel: string,
    handler: (payload: unknown) => void,
  ): Promise<() => Promise<void>>;
  healthCheck(): Promise<{ ok: boolean; engine: 'redis' | 'memory' }>;
  close(): Promise<void>;
}

export interface RealtimeHub {
  broadcast(message: WsServerMessage): void;
  broadcastToSymbol(symbol: string, message: WsServerMessage): void;
  sendToUser(userId: string, message: WsServerMessage): void;
  getClientCount(): number;
}

export interface MarketService {
  getAllQuotes(currency?: CurrencyCode): Promise<{
    quotes: Quote[];
    fx: FxRate;
    marketStatus: MarketStatusInfo;
  }>;
  getQuote(symbol: string): Promise<Quote | null>;
  getTickerDetail(symbol: string): Promise<{
    profile: CompanyProfile;
    quote: Quote;
    fx: FxRate;
    marketStatus: MarketStatusInfo;
  } | null>;
  getHistory(symbol: string, range: ChartRange): Promise<HistoryResponse>;
  compareTickers(
    symbols: string[],
    range: ChartRange,
  ): Promise<CompareResponse>;
  getFxRate(): Promise<FxRate>;
  getMarketStatus(): MarketStatusInfo;
  getMarketOverview(): Promise<MarketOverview>;
  getEarningsCalendar(): Promise<EarningsCalendarItem[]>;
  refreshLiveQuotes(): Promise<void>;
  refreshFxRate(): Promise<void>;
  backfillHistory(options?: {
    years?: number;
    symbols?: string[];
  }): Promise<{ processed: number; barsInserted: number }>;
}

export interface NewsService {
  getGlobalFeed(filters?: {
    ticker?: string;
    source?: string;
    sentiment?: SentimentLabel;
    impactTag?: ImpactTag;
    sinceIso?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ clusters: NewsCluster[]; total: number; updatedAt: string }>;
  getTickerNews(
    symbol: string,
    limit?: number,
  ): Promise<{ clusters: NewsCluster[]; updatedAt: string }>;
  getInvestorNews(symbol?: string, limit?: number): Promise<NewsArticle[]>;
  getSentiment(symbol: string): Promise<SentimentResponse>;
  pollNewsSources(): Promise<{
    fetched: number;
    inserted: number;
    newClusters: NewsCluster[];
  }>;
}

export interface SmartMoneyService {
  getTickerSmartMoney(symbol: string): Promise<SmartMoneyTickerResponse>;
  getFunds(): Promise<FundProfile[]>;
  getFundProfile(fundId: string): Promise<FundProfile | null>;
  getRecentInsiders(filters?: {
    symbol?: string;
    notableOnly?: boolean;
    limit?: number;
  }): Promise<InsiderTrade[]>;
  getRecentCongress(filters?: {
    symbol?: string;
    chamber?: 'House' | 'Senate';
    politician?: string;
    limit?: number;
  }): Promise<CongressTrade[]>;
  refreshSmartMoney(): Promise<void>;
}

export interface ProjectionsService {
  getProjections(symbol: string): Promise<ProjectionsResponse>;
}

export interface ChatService {
  streamChat(
    request: ChatRequest,
    onEvent: (event: ChatStreamEvent) => void,
    signal?: AbortSignal,
  ): Promise<void>;
}

export interface UserService {
  getProfile(userId: string): Promise<AuthUser>;
  register(
    email: string,
    password: string,
    displayName: string,
  ): Promise<{ user: AuthUser; token: string }>;
  login(
    email: string,
    password: string,
  ): Promise<{ user: AuthUser; token: string }>;
  getSettings(userId: string): Promise<UserSettings>;
  updateSettings(
    userId: string,
    patch: Partial<UserSettings>,
  ): Promise<UserSettings>;
  getWatchlist(userId: string): Promise<WatchlistItem[]>;
  updateWatchlist(
    userId: string,
    items: WatchlistItem[],
  ): Promise<WatchlistItem[]>;
  getAlerts(userId: string): Promise<{
    rules: AlertRule[];
    events: AlertEvent[];
  }>;
  createAlertRule(
    userId: string,
    input: Omit<AlertRule, 'id' | 'userId' | 'createdAt'>,
  ): Promise<AlertRule>;
  deleteAlertRule(userId: string, ruleId: string): Promise<void>;
  markAlertRead(userId: string, eventId: string): Promise<void>;
  registerPushSubscription(
    userId: string,
    payload: { kind: 'web_push' | 'fcm'; subscription: unknown },
  ): Promise<void>;
  evaluateAlerts(): Promise<AlertEvent[]>;
}

export interface AppServices {
  config: AppConfig;
  storage: StorageAdapter;
  cache: CacheAdapter;
  realtime: RealtimeHub;
  market: MarketService;
  news: NewsService;
  smartMoney: SmartMoneyService;
  projections: ProjectionsService;
  chat: ChatService;
  user: UserService;
}

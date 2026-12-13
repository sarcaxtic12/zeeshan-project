import type {
  AccountExportV1,
  AccountImportSummary,
  ActivityEventType,
  ActivityLogEntry,
  AdminUserSummary,
  AlertEvent,
  AlertRule,
  AnalysisStatus,
  AnalystConsensusSummary,
  AppSettings,
  CalendarEvent,
  CalendarResponse,
  CatalystType,
  ChartRange,
  CompanyProfile,
  CompareResponse,
  CriticalSeverity,
  CurrencyCode,
  CustomWatchTopic,
  DataProvenance,
  EarningsCalendarItem,
  FundProfile,
  FxRate,
  GeminiQuotaBucket,
  GeminiQuotaStatus,
  HistoryResponse,
  ImpactTag,
  InsiderTrade,
  InstitutionalHolding,
  MacroPulseResponse,
  MacroQuote,
  MarketOverview,
  MarketStatusInfo,
  NewsArticle,
  NewsCluster,
  NewsTriageRecord,
  NoiseBlocklistEntry,
  NoiseBlocklistKind,
  NotableSmartMoneyAlert,
  OhlcvBar,
  PortfolioPosition,
  PortfolioPositionMetrics,
  PortfolioSummary,
  PriceAnomalyEvent,
  Quote,
  Sec8kFilingEvent,
  SentimentLabel,
  SentimentResponse,
  SessionInfo,
  SmartMoneyTickerResponse,
  TickerEntityMatches,
  TriageFeedbackAction,
  TriageFeedResponse,
  TriageUserFeedback,
  UserAccount,
  UserRole,
  UserStatus,
  WatchlistAlertSensitivity,
  WatchlistItem,
  WsServerMessage,
} from '@meridian/shared';
import type { AppConfig } from '../config.js';

export interface AlertCooldownRecord {
  clusterKey: string;
  lastSeverity: CriticalSeverity;
  lastSentAt: string;
  mutedUntil: string | null;
  sourceCount: number;
}

export interface GeminiQuotaUsageRecord {
  id?: number;
  datePt: string;
  minuteBucket: string;
  bucket: GeminiQuotaBucket;
  model: string;
  requests: number;
  promptTokens: number;
  outputTokens: number;
  hadRateLimitError: boolean;
  createdAt: string;
}

export interface FeedEtagRecord {
  feedUrl: string;
  etag: string | null;
  lastModified: string | null;
  lastCheckedAt: string;
  consecutiveErrors: number;
}

export interface StorageHealthResult {
  ok: boolean;
  engine: 'sqlite';
  latencyMs: number;
  dbSizeBytes: number;
  lastBackupAt: string | null;
  lastBackupFile: string | null;
}

export interface NightlyMaintenanceResult {
  prunedArticles: number;
  prunedAlerts: number;
  prunedTriageNoise: number;
  prunedFxRates: number;
  prunedQuotaRows: number;
  prunedActivityLogs?: number;
  backupFile: string | null;
}

export interface RecordActivityLogInput {
  eventType: ActivityEventType | string;
  userId?: string | null;
  username?: string | null;
  ip?: string | null;
  route?: string | null;
  statusCode?: number | null;
  metadata?: Record<string, unknown>;
  createdAt?: string;
}

export interface ListActivityLogsFilters {
  eventType?: string;
  username?: string;
  limit?: number;
  offset?: number;
}

export interface HotBackupResult {
  filePath: string;
  sizeBytes: number;
  createdAt: string;
}

export interface StorageAdapter {
  init(): Promise<void>;
  close(): Promise<void>;
  healthCheck(): Promise<StorageHealthResult>;
  runNightlyMaintenance(): Promise<NightlyMaintenanceResult>;
  createHotBackup(customDir?: string): Promise<HotBackupResult>;

  // Tickers & Market Data
  upsertTickers(tickers: readonly CompanyProfile[]): Promise<void>;
  getTicker(symbol: string): Promise<CompanyProfile | null>;
  getTickers(): Promise<CompanyProfile[]>;
  upsertQuotes(quotes: readonly Quote[]): Promise<number>;
  getQuote(symbol: string): Promise<Quote | null>;
  getAllQuotes(): Promise<Quote[]>;
  upsertFxRate(fx: FxRate): Promise<void>;
  getLatestFxRate(): Promise<FxRate | null>;
  upsertOhlcvBars(
    symbol: string,
    bars: readonly OhlcvBar[],
    dataSource?: string,
  ): Promise<void>;
  getOhlcvBars(
    symbol: string,
    fromDate?: string,
    toDate?: string,
  ): Promise<OhlcvBar[]>;
  getRecentOhlcvCloses?(
    symbols: readonly string[],
    limit?: number,
  ): Promise<Record<string, number[]>>;
  purgeNonYahooOhlcvBars(): Promise<number>;
  upsertMacroQuotes(quotes: readonly MacroQuote[]): Promise<void>;
  getMacroQuotes(): Promise<MacroQuote[]>;

  // News, Sentiment, Triage & Conditional GET Cache
  upsertNewsArticles(articles: readonly NewsArticle[]): Promise<number>;
  getNewsArticleById?(id: string): Promise<NewsArticle | null>;
  getNewsArticlesByClusterId?(clusterId: string): Promise<NewsArticle[]>;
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
  upsertTriageRecord(record: NewsTriageRecord): Promise<void>;
  getTriageRecordById(id: string): Promise<NewsTriageRecord | null>;
  reconcileStalePendingTriageRows?(): Promise<number>;
  getTriageFeed(filters?: {
    severity?: CriticalSeverity | CriticalSeverity[];
    symbol?: string;
    symbols?: string[];
    catalystType?: CatalystType;
    analysisStatus?: AnalysisStatus;
    sinceIso?: string;
    limit?: number;
  }): Promise<NewsTriageRecord[]>;
  updateTriageFeedback(
    id: string,
    feedback: TriageUserFeedback | null,
  ): Promise<NewsTriageRecord | null>;
  getAlertCooldown(clusterKey: string): Promise<AlertCooldownRecord | null>;
  upsertAlertCooldown(record: AlertCooldownRecord): Promise<void>;
  getFeedEtag(feedUrl: string): Promise<FeedEtagRecord | null>;
  upsertFeedEtag(record: FeedEtagRecord): Promise<void>;

  // Smart Money (Real SEC EDGAR 8-K, Form 4, 13F — Zero Congress)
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
  getInstitutionalHoldingsByFunds?(
    fundIds: readonly string[],
    limit?: number,
  ): Promise<InstitutionalHolding[]>;
  upsertInsiderTrades(trades: readonly InsiderTrade[]): Promise<void>;
  getInsiderTrades(filters?: {
    symbol?: string;
    notableOnly?: boolean;
    limit?: number;
  }): Promise<InsiderTrade[]>;
  upsertSec8kEvents(events: readonly Sec8kFilingEvent[]): Promise<number>;
  getSec8kEvents(filters?: {
    symbol?: string;
    severity?: 'CRITICAL' | 'HIGH' | 'MEDIUM';
    limit?: number;
  }): Promise<Sec8kFilingEvent[]>;

  // Per-User & Default Owner State (AppSettings, Watchlist, Portfolio, Topics, Blocklist, Alerts)
  getAppSettings(userId?: string): Promise<AppSettings>;
  updateAppSettings(
    patch: Partial<AppSettings>,
    userId?: string,
  ): Promise<AppSettings>;
  getWatchlist(userId?: string): Promise<WatchlistItem[]>;
  replaceWatchlist(
    items: readonly WatchlistItem[],
    userId?: string,
  ): Promise<WatchlistItem[]>;
  upsertWatchlistItem(
    item: WatchlistItem,
    userId?: string,
  ): Promise<WatchlistItem>;
  removeWatchlistItem(symbol: string, userId?: string): Promise<void>;
  getPortfolioPositions(userId?: string): Promise<PortfolioPosition[]>;
  upsertPortfolioPosition(
    position: PortfolioPosition,
    userId?: string,
  ): Promise<PortfolioPosition>;
  deletePortfolioPosition(symbol: string, userId?: string): Promise<void>;
  getCustomWatchTopics(userId?: string): Promise<CustomWatchTopic[]>;
  upsertCustomWatchTopic(
    topic: CustomWatchTopic,
    userId?: string,
  ): Promise<CustomWatchTopic>;
  deleteCustomWatchTopic(id: string, userId?: string): Promise<void>;
  getNoiseBlocklist(): Promise<NoiseBlocklistEntry[]>;
  upsertNoiseBlocklistEntry(
    entry: NoiseBlocklistEntry,
  ): Promise<NoiseBlocklistEntry>;
  incrementNoiseBlocklistHit(id: string): Promise<void>;
  deleteNoiseBlocklistEntry(id: string): Promise<void>;
  getAlertRules(symbol?: string, userId?: string): Promise<AlertRule[]>;
  upsertAlertRule(rule: AlertRule, userId?: string): Promise<AlertRule>;
  deleteAlertRule(ruleId: string, userId?: string): Promise<void>;
  saveAlertEvent(event: AlertEvent, userId?: string): Promise<void>;
  getAlertEvents(limit?: number, userId?: string): Promise<AlertEvent[]>;
  markAlertRead(eventId: string, userId?: string): Promise<void>;
  getAllTrackedSymbolsFromUsers(): Promise<string[]>;
  getAllEnabledAlertRules(): Promise<
    Array<{ userId: string; rule: AlertRule }>
  >;

  // User Accounts, DB-Backed Sessions & Activity Audit Logs
  createUser(
    username: string,
    opts?: { role?: UserRole; status?: UserStatus },
  ): Promise<UserAccount>;
  upsertAdminUser(username: string): Promise<UserAccount>;
  syncConfiguredAdmin(adminUsername: string): Promise<UserAccount | null>;
  getUserByUsername(username: string): Promise<UserAccount | null>;
  getUserById(userId: string): Promise<UserAccount | null>;
  countPendingUsers(): Promise<number>;
  listUsersWithSessionCounts(): Promise<AdminUserSummary[]>;
  updateUserStatus(
    userId: string,
    status: UserStatus,
  ): Promise<UserAccount | null>;
  deleteUserSessions(userId: string): Promise<number>;
  deleteUserAndData(userId: string): Promise<boolean>;
  touchUserLastLogin(userId: string): Promise<void>;
  createSession(input: {
    tokenHash: string;
    userId: string;
    expiresAt: string;
    deviceLabel?: string;
    browserLabel?: string;
    ipPrefix?: string | null;
  }): Promise<void>;
  getSessionUser(tokenHash: string): Promise<UserAccount | null>;
  getSessionMeta?(tokenHash: string): Promise<{
    publicId: string;
    userId: string;
    lastReauthAt: string;
    lastActiveAt: string;
    expiresAt: string;
  } | null>;
  touchSessionReauth?(tokenHash: string): Promise<string | null>;
  listUserSessions?(
    userId: string,
    currentTokenHash: string | null,
  ): Promise<SessionInfo[]>;
  revokeSessionByPublicId?(
    userId: string,
    publicId: string,
  ): Promise<{ revoked: boolean; tokenHash: string | null }>;
  revokeOtherSessions?(
    userId: string,
    keepTokenHash: string,
  ): Promise<{ count: number; revokedTokenHashes: string[] }>;
  isUsernameReservedOrQuarantined?(
    canonical: string,
    nowIso?: string,
  ): Promise<{ blocked: boolean; reason?: string }>;
  changeUsername?(input: {
    userId: string;
    newDisplay: string;
    newCanonical: string;
    ipPrefix: string | null;
    now?: Date;
  }): Promise<
    | { ok: true; user: UserAccount; previousUsername: string }
    | {
        ok: false;
        code:
          | 'USER_NOT_FOUND'
          | 'USERNAME_TAKEN'
          | 'RESERVED_USERNAME'
          | 'RENAME_COOLDOWN';
        message: string;
        nextAllowedAt?: string;
      }
  >;
  deleteUserSelfService?(
    userId: string,
    ipPrefix: string | null,
  ): Promise<{ deleted: boolean; username: string | null }>;
  importAccountData?(
    userId: string,
    payload: AccountExportV1,
    dryRun: boolean,
  ): Promise<AccountImportSummary>;
  deleteSession(tokenHash: string): Promise<void>;
  deleteExpiredSessions(): Promise<number>;
  recordActivityLog(entry: RecordActivityLogInput): Promise<void>;
  pruneActivityLogs(maxRows?: number, retentionDays?: number): Promise<number>;
  listActivityLogs(filters?: ListActivityLogsFilters): Promise<{
    logs: ActivityLogEntry[];
    total: number;
  }>;

  // Calendar & Gemini Quota Ledger
  upsertCalendarEvents(events: readonly CalendarEvent[]): Promise<void>;
  getCalendarEvents(filters?: {
    fromDate?: string;
    toDate?: string;
    symbol?: string;
    kind?: CalendarEvent['kind'];
    limit?: number;
  }): Promise<CalendarEvent[]>;
  recordGeminiQuotaUsage(
    entry: Omit<GeminiQuotaUsageRecord, 'id'>,
  ): Promise<void>;
  getGeminiQuotaUsageForDate(
    datePt: string,
  ): Promise<GeminiQuotaUsageRecord[]>;
  getGeminiQuotaRequestsSince(sinceIsoUtc: string): Promise<number>;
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
  size(): number;
  healthCheck(): Promise<{ ok: boolean; engine: 'memory'; entries: number }>;
  close(): Promise<void>;
}

export interface RealtimeHub {
  broadcast(message: WsServerMessage): void;
  broadcastToSymbol(symbol: string, message: WsServerMessage): void;
  broadcastToUser(userId: string, message: WsServerMessage): void;
  getClientCount(): number;
}

export interface OwnerStateService {
  getSettings(userId?: string): Promise<AppSettings>;
  updateSettings(
    patch: Partial<AppSettings>,
    userId?: string,
  ): Promise<AppSettings>;
  getWatchlist(userId?: string): Promise<WatchlistItem[]>;
  updateWatchlist(
    items: readonly WatchlistItem[],
    userId?: string,
  ): Promise<WatchlistItem[]>;
  addWatchlistTicker(
    input: {
      symbol: string;
      notes?: string | null;
      alertSensitivity?: WatchlistAlertSensitivity;
      isCustom?: boolean;
    },
    userId?: string,
  ): Promise<{
    item: WatchlistItem;
    profile: CompanyProfile;
    quote: Quote | null;
  }>;
  removeWatchlistTicker(
    symbol: string,
    userId?: string,
  ): Promise<WatchlistItem[]>;
  getActiveTrackedSymbols(): Promise<string[]>;
  getPortfolio(userId?: string): Promise<PortfolioSummary>;
  upsertPortfolioPosition(
    input: {
      symbol: string;
      shares: number;
      avgCost: number;
      costCurrency?: CurrencyCode;
      notes?: string | null;
    },
    userId?: string,
  ): Promise<PortfolioSummary>;
  deletePortfolioPosition(
    symbol: string,
    userId?: string,
  ): Promise<PortfolioSummary>;
  getCustomWatchTopics(userId?: string): Promise<CustomWatchTopic[]>;
  addCustomWatchTopic(
    input: {
      query: string;
      linkedTickers?: string[];
      severityBoost?: number;
      enabled?: boolean;
    },
    userId?: string,
  ): Promise<CustomWatchTopic>;
  deleteCustomWatchTopic(id: string, userId?: string): Promise<void>;
  getNoiseBlocklist(): Promise<NoiseBlocklistEntry[]>;
  addNoiseBlocklistEntry(input: {
    kind: NoiseBlocklistKind;
    pattern: string;
    reason?: string | null;
  }): Promise<NoiseBlocklistEntry>;
  deleteNoiseBlocklistEntry(id: string): Promise<void>;
  getAlerts(
    userId?: string,
  ): Promise<{ rules: AlertRule[]; events: AlertEvent[] }>;
  createAlertRule(
    input: Omit<AlertRule, 'id' | 'createdAt'>,
    userId?: string,
  ): Promise<AlertRule>;
  deleteAlertRule(ruleId: string, userId?: string): Promise<void>;
  markAlertRead(eventId: string, userId?: string): Promise<void>;
  evaluateAlerts(): Promise<AlertEvent[]>;
}

export interface MarketService {
  getAllQuotes(currency?: CurrencyCode): Promise<{
    quotes: Quote[];
    fx: FxRate;
    marketStatus: MarketStatusInfo;
    provenance: DataProvenance;
    asOf: string;
  }>;
  getQuote(symbol: string): Promise<Quote | null>;
  getTickerDetail(
    symbol: string,
    userId?: string,
  ): Promise<{
    profile: CompanyProfile;
    quote: Quote | null;
    fx: FxRate;
    marketStatus: MarketStatusInfo;
    entities: TickerEntityMatches;
    position: PortfolioPositionMetrics | null;
    provenance: DataProvenance;
    asOf: string;
  } | null>;
  getHistory(symbol: string, range: ChartRange): Promise<HistoryResponse>;
  compareTickers(
    symbols: string[],
    range: ChartRange,
  ): Promise<CompareResponse>;
  getFxRate(): Promise<FxRate>;
  getMacroPulse(): Promise<MacroPulseResponse>;
  getMarketStatus(): MarketStatusInfo;
  getMarketOverview(userId?: string): Promise<MarketOverview>;
  getEarningsCalendar(): Promise<EarningsCalendarItem[]>;
  onboardCustomSymbol(symbol: string): Promise<{
    profile: CompanyProfile;
    quote: Quote | null;
    barsInserted: number;
  }>;
  refreshLiveQuotes(symbols?: string[]): Promise<Quote[]>;
  refreshMacroQuotes(): Promise<MacroQuote[]>;
  refreshFxRate(): Promise<FxRate>;
  backfillHistory(options?: {
    years?: number;
    symbols?: string[];
    force?: boolean;
  }): Promise<{ processed: number; barsInserted: number }>;
}

export interface CalendarService {
  getUpcomingCalendar(options?: {
    daysAhead?: number;
    symbol?: string;
    limit?: number;
  }): Promise<CalendarResponse>;
  syncEarningsCalendar(symbols?: string[]): Promise<number>;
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
  }): Promise<{
    clusters: NewsCluster[];
    total: number;
    provenance?: DataProvenance;
    asOf?: string;
    updatedAt: string;
  }>;
  getTickerNews(
    symbol: string,
    limit?: number,
  ): Promise<{
    clusters: NewsCluster[];
    provenance?: DataProvenance;
    asOf?: string;
    updatedAt: string;
  }>;
  getInvestorNews(symbol?: string, limit?: number): Promise<NewsArticle[]>;
  getSentiment(symbol: string): Promise<SentimentResponse>;
  getAnalystConsensus?(
    symbol: string,
  ): Promise<AnalystConsensusSummary | null>;
  pollNewsSources(): Promise<{
    fetched: number;
    inserted: number;
    newClusters: NewsCluster[];
  }>;
}

export interface TriageService {
  getFeed(filters?: {
    severity?: CriticalSeverity | CriticalSeverity[];
    watchlistOnly?: boolean;
    symbol?: string;
    catalystType?: CatalystType;
    limit?: number;
    userId?: string;
  }): Promise<TriageFeedResponse>;
  ingestArticles(
    articles: readonly NewsArticle[],
  ): Promise<NewsTriageRecord[]>;
  ingestSec8kEvents?(
    events: readonly Sec8kFilingEvent[],
  ): Promise<NewsTriageRecord[]>;
  ingestPriceAnomaly?(
    anomaly: PriceAnomalyEvent,
  ): Promise<NewsTriageRecord | null>;
  submitFeedback(
    triageId: string,
    action: TriageFeedbackAction,
  ): Promise<{
    record: NewsTriageRecord | null;
    mutedUntil?: string;
    addedBlocklistPattern?: string;
  }>;
  flushPendingBatch?(): Promise<NewsTriageRecord[]>;
}

export interface SmartMoneyService {
  getTickerSmartMoney(symbol: string): Promise<SmartMoneyTickerResponse>;
  getFunds(): Promise<FundProfile[]>;
  getFundProfile(fundId: string): Promise<FundProfile | null>;
  getRecentInsiders(filters?: {
    symbol?: string;
    notableOnly?: boolean;
    clusterOnly?: boolean;
    limit?: number;
  }): Promise<InsiderTrade[]>;
  getRecent8kEvents(filters?: {
    symbol?: string;
    severity?: 'CRITICAL' | 'HIGH' | 'MEDIUM';
    limit?: number;
  }): Promise<Sec8kFilingEvent[]>;
  getNotableAlerts(symbol?: string): Promise<NotableSmartMoneyAlert[]>;
  refreshSmartMoney(symbols?: string[]): Promise<{
    insidersCount: number;
    sec8kCount: number;
    new8kEvents: Sec8kFilingEvent[];
  }>;
}

export interface QuotaGovernor {
  getStatus(): Promise<GeminiQuotaStatus>;
  canMakeRequest(bucket: GeminiQuotaBucket): Promise<{
    allowed: boolean;
    reason?: string;
    status: GeminiQuotaStatus;
  }>;
  recordRequest(input: {
    bucket: GeminiQuotaBucket;
    model: string;
    promptTokens?: number;
    outputTokens?: number;
    hadRateLimitError?: boolean;
  }): Promise<GeminiQuotaStatus>;
}

export interface AppServices {
  config: AppConfig;
  storage: StorageAdapter;
  cache: CacheAdapter;
  realtime: RealtimeHub;
  ownerState: OwnerStateService;
  market: MarketService;
  calendar: CalendarService;
  news: NewsService;
  triage?: TriageService;
  smartMoney: SmartMoneyService;
  quotaGovernor?: QuotaGovernor;
}

export type ServiceContainer = AppServices;

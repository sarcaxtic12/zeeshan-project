import type {
  AccountExportV1,
  ActivityLogEntry,
  AdminUserSummary,
  AlertEvent,
  AlertRule,
  AnalysisStatus,
  AppSettings,
  CalendarEvent,
  CatalystType,
  CompanyProfile,
  CriticalSeverity,
  CustomWatchTopic,
  FundProfile,
  FxRate,
  ImpactTag,
  InsiderTrade,
  InstitutionalHolding,
  MacroQuote,
  NewsArticle,
  NewsTriageRecord,
  NoiseBlocklistEntry,
  OhlcvBar,
  PortfolioPosition,
  Quote,
  Sec8kFilingEvent,
  SentimentLabel,
  SentimentResponse,
  TriageUserFeedback,
  UserAccount,
  UserRole,
  UserStatus,
  WatchlistItem,
} from '@meridian/shared';
import type {
  AlertCooldownRecord,
  FeedEtagRecord,
  GeminiQuotaUsageRecord,
  HotBackupResult,
  ListActivityLogsFilters,
  NightlyMaintenanceResult,
  RecordActivityLogInput,
  StorageAdapter,
  StorageHealthResult,
} from '../types/container.js';
import {
  DEFAULT_USER_ID,
  SqliteDbContext,
  type SqliteStorageOptions,
} from './db.js';
import { runMigrations } from './migrations.js';
import { FilingsRepo } from './repos/filingsRepo.js';
import { MarketRepo } from './repos/marketRepo.js';
import { NewsEngineRepo } from './repos/newsEngineRepo.js';
import { OwnerStateRepo } from './repos/ownerStateRepo.js';
import { UserAccountRepo } from './repos/userAccountRepo.js';

export { DEFAULT_USER_ID, type SqliteStorageOptions };

export class SqliteStorage implements StorageAdapter {
  private readonly ctx: SqliteDbContext;
  readonly market: MarketRepo;
  readonly newsEngine: NewsEngineRepo;
  readonly filings: FilingsRepo;
  readonly users: UserAccountRepo;
  readonly ownerState: OwnerStateRepo;

  constructor(sqlitePath: string, options?: SqliteStorageOptions) {
    this.ctx = new SqliteDbContext(sqlitePath, options);
    this.market = new MarketRepo(this.ctx);
    this.newsEngine = new NewsEngineRepo(this.ctx);
    this.filings = new FilingsRepo(this.ctx);
    this.users = new UserAccountRepo(this.ctx);
    this.ownerState = new OwnerStateRepo(this.ctx);
  }

  async init(): Promise<void> {
    if (this.ctx.isOpen()) {
      return;
    }
    this.ctx.open();
    runMigrations(this.ctx);
  }

  async close(): Promise<void> {
    return this.ctx.close();
  }

  async healthCheck(): Promise<StorageHealthResult> {
    return this.ctx.healthCheck();
  }

  async createHotBackup(customDir?: string): Promise<HotBackupResult> {
    return this.ctx.createHotBackup(customDir);
  }

  async runNightlyMaintenance(): Promise<NightlyMaintenanceResult> {
    return this.ctx.runNightlyMaintenance((txDb) =>
      this.users.pruneActivityLogsSync(
        txDb,
        this.ctx.activityLogMaxRows,
        this.ctx.activityLogRetentionDays,
      ),
    );
  }

  // Market & Calendar
  upsertTickers = (tickers: readonly CompanyProfile[]) => this.market.upsertTickers(tickers);
  getTicker = (symbol: string) => this.market.getTicker(symbol);
  getTickers = () => this.market.getTickers();
  upsertQuotes = (quotes: readonly Quote[]) => this.market.upsertQuotes(quotes);
  getQuote = (symbol: string) => this.market.getQuote(symbol);
  getAllQuotes = () => this.market.getAllQuotes();
  upsertFxRate = (fx: FxRate) => this.market.upsertFxRate(fx);
  getLatestFxRate = () => this.market.getLatestFxRate();
  upsertOhlcvBars = (symbol: string, bars: readonly OhlcvBar[], dataSource?: string) =>
    this.market.upsertOhlcvBars(symbol, bars, dataSource);
  getOhlcvBars = (symbol: string, fromDate?: string, toDate?: string) =>
    this.market.getOhlcvBars(symbol, fromDate, toDate);
  getRecentOhlcvCloses = (symbols: readonly string[], limit?: number) =>
    this.market.getRecentOhlcvCloses(symbols, limit);
  purgeNonYahooOhlcvBars = () => this.market.purgeNonYahooOhlcvBars();
  upsertMacroQuotes = (quotes: readonly MacroQuote[]) => this.market.upsertMacroQuotes(quotes);
  getMacroQuotes = () => this.market.getMacroQuotes();
  upsertCalendarEvents = (events: readonly CalendarEvent[]) =>
    this.market.upsertCalendarEvents(events);
  getCalendarEvents = (filters?: {
    fromDate?: string;
    toDate?: string;
    symbol?: string;
    kind?: CalendarEvent['kind'];
    limit?: number;
  }) => this.market.getCalendarEvents(filters);

  // News, Sentiment, Triage & Quota
  upsertNewsArticles = (articles: readonly NewsArticle[]) =>
    this.newsEngine.upsertNewsArticles(articles);
  getNewsArticleById = (id: string) => this.newsEngine.getNewsArticleById(id);
  getNewsArticlesByClusterId = (clusterId: string) =>
    this.newsEngine.getNewsArticlesByClusterId(clusterId);
  getNewsArticles = (filters?: {
    symbol?: string;
    source?: string;
    sentiment?: SentimentLabel;
    impactTag?: ImpactTag;
    isInvestorNews?: boolean;
    sinceIso?: string;
    limit?: number;
    offset?: number;
  }) => this.newsEngine.getNewsArticles(filters);
  saveSentimentSnapshot = (snapshot: SentimentResponse) =>
    this.newsEngine.saveSentimentSnapshot(snapshot);
  getSentimentSnapshot = (symbol: string) =>
    this.newsEngine.getSentimentSnapshot(symbol);
  upsertTriageRecord = (record: NewsTriageRecord) =>
    this.newsEngine.upsertTriageRecord(record);
  getTriageRecordById = (id: string) => this.newsEngine.getTriageRecordById(id);
  reconcileStalePendingTriageRows = () =>
    this.newsEngine.reconcileStalePendingTriageRows();
  getTriageFeed = (filters?: {
    severity?: CriticalSeverity | CriticalSeverity[];
    symbol?: string;
    symbols?: string[];
    catalystType?: CatalystType;
    analysisStatus?: AnalysisStatus;
    sinceIso?: string;
    limit?: number;
  }) => this.newsEngine.getTriageFeed(filters);
  updateTriageFeedback = (id: string, feedback: TriageUserFeedback | null) =>
    this.newsEngine.updateTriageFeedback(id, feedback);
  getAlertCooldown = (clusterKey: string) =>
    this.newsEngine.getAlertCooldown(clusterKey);
  upsertAlertCooldown = (record: AlertCooldownRecord) =>
    this.newsEngine.upsertAlertCooldown(record);
  getFeedEtag = (feedUrl: string) => this.newsEngine.getFeedEtag(feedUrl);
  upsertFeedEtag = (record: FeedEtagRecord) =>
    this.newsEngine.upsertFeedEtag(record);
  recordGeminiQuotaUsage = (entry: Omit<GeminiQuotaUsageRecord, 'id'>) =>
    this.newsEngine.recordGeminiQuotaUsage(entry);
  getGeminiQuotaUsageForDate = (datePt: string) =>
    this.newsEngine.getGeminiQuotaUsageForDate(datePt);
  getGeminiQuotaRequestsSince = (sinceIsoUtc: string) =>
    this.newsEngine.getGeminiQuotaRequestsSince(sinceIsoUtc);

  // Filings (SEC 8-K, Form 4, 13F)
  upsertFunds = (funds: readonly FundProfile[]) => this.filings.upsertFunds(funds);
  getFunds = () => this.filings.getFunds();
  upsertInstitutionalHoldings = (holdings: readonly InstitutionalHolding[]) =>
    this.filings.upsertInstitutionalHoldings(holdings);
  getInstitutionalHoldingsBySymbol = (symbol: string) =>
    this.filings.getInstitutionalHoldingsBySymbol(symbol);
  getInstitutionalHoldingsByFund = (fundId: string) =>
    this.filings.getInstitutionalHoldingsByFund(fundId);
  getInstitutionalHoldingsByFunds = (fundIds: readonly string[], limit?: number) =>
    this.filings.getInstitutionalHoldingsByFunds(fundIds, limit);
  upsertInsiderTrades = (trades: readonly InsiderTrade[]) =>
    this.filings.upsertInsiderTrades(trades);
  getInsiderTrades = (filters?: {
    symbol?: string;
    notableOnly?: boolean;
    limit?: number;
  }) => this.filings.getInsiderTrades(filters);
  upsertSec8kEvents = (events: readonly Sec8kFilingEvent[]) =>
    this.filings.upsertSec8kEvents(events);
  getSec8kEvents = (filters?: {
    symbol?: string;
    severity?: 'CRITICAL' | 'HIGH' | 'MEDIUM';
    limit?: number;
  }) => this.filings.getSec8kEvents(filters);

  // Users, Sessions & Activity Logs
  createUser = (username: string, opts?: { role?: UserRole; status?: UserStatus }) =>
    this.users.createUser(username, opts);
  upsertAdminUser = (username: string) => this.users.upsertAdminUser(username);
  syncConfiguredAdmin = (adminUsername: string) =>
    this.users.syncConfiguredAdmin(adminUsername);
  getUserByUsername = (username: string) => this.users.getUserByUsername(username);
  getUserById = (userId: string) => this.users.getUserById(userId);
  countPendingUsers = () => this.users.countPendingUsers();
  listUsersWithSessionCounts = (): Promise<AdminUserSummary[]> =>
    this.users.listUsersWithSessionCounts();
  updateUserStatus = (userId: string, status: UserStatus) =>
    this.users.updateUserStatus(userId, status);
  deleteUserSessions = (userId: string) => this.users.deleteUserSessions(userId);
  deleteUserAndData = (userId: string) => this.users.deleteUserAndData(userId);
  touchUserLastLogin = (userId: string) => this.users.touchUserLastLogin(userId);
  createSession = (input: {
    tokenHash: string;
    userId: string;
    expiresAt: string;
    deviceLabel?: string;
    browserLabel?: string;
    ipPrefix?: string | null;
  }) => this.users.createSession(input);
  getSessionUser = (tokenHash: string) => this.users.getSessionUser(tokenHash);
  getSessionMeta = (tokenHash: string) => this.users.getSessionMeta(tokenHash);
  touchSessionReauth = (tokenHash: string) =>
    this.users.touchSessionReauth(tokenHash);
  listUserSessions = (userId: string, currentTokenHash: string | null) =>
    this.users.listUserSessions(userId, currentTokenHash);
  revokeSessionByPublicId = (userId: string, publicId: string) =>
    this.users.revokeSessionByPublicId(userId, publicId);
  revokeOtherSessions = (userId: string, keepTokenHash: string) =>
    this.users.revokeOtherSessions(userId, keepTokenHash);
  isUsernameReservedOrQuarantined = (canonical: string, nowIso?: string) =>
    this.users.isUsernameReservedOrQuarantined(canonical, nowIso);
  changeUsername = (input: {
    userId: string;
    newDisplay: string;
    newCanonical: string;
    ipPrefix: string | null;
    now?: Date;
  }) => this.users.changeUsername(input);
  deleteUserSelfService = (userId: string, ipPrefix: string | null) =>
    this.users.deleteUserSelfService(userId, ipPrefix);
  importAccountData = (
    userId: string,
    payload: AccountExportV1,
    dryRun: boolean,
  ) => this.ownerState.importAccountData(userId, payload, dryRun);
  deleteSession = (tokenHash: string) => this.users.deleteSession(tokenHash);
  deleteExpiredSessions = () => this.users.deleteExpiredSessions();
  recordActivityLog = (entry: RecordActivityLogInput) =>
    this.users.recordActivityLog(entry);
  pruneActivityLogs = (maxRows?: number, retentionDays?: number) =>
    this.users.pruneActivityLogs(maxRows, retentionDays);
  listActivityLogs = (filters?: ListActivityLogsFilters): Promise<{
    logs: ActivityLogEntry[];
    total: number;
  }> => this.users.listActivityLogs(filters);

  // Owner State
  getAppSettings = (userId?: string) => this.ownerState.getAppSettings(userId);
  updateAppSettings = (patch: Partial<AppSettings>, userId?: string) =>
    this.ownerState.updateAppSettings(patch, userId);
  getWatchlist = (userId?: string) => this.ownerState.getWatchlist(userId);
  replaceWatchlist = (items: readonly WatchlistItem[], userId?: string) =>
    this.ownerState.replaceWatchlist(items, userId);
  upsertWatchlistItem = (item: WatchlistItem, userId?: string) =>
    this.ownerState.upsertWatchlistItem(item, userId);
  removeWatchlistItem = (symbol: string, userId?: string) =>
    this.ownerState.removeWatchlistItem(symbol, userId);
  getPortfolioPositions = (userId?: string) =>
    this.ownerState.getPortfolioPositions(userId);
  upsertPortfolioPosition = (position: PortfolioPosition, userId?: string) =>
    this.ownerState.upsertPortfolioPosition(position, userId);
  deletePortfolioPosition = (symbol: string, userId?: string) =>
    this.ownerState.deletePortfolioPosition(symbol, userId);
  getCustomWatchTopics = (userId?: string) =>
    this.ownerState.getCustomWatchTopics(userId);
  upsertCustomWatchTopic = (topic: CustomWatchTopic, userId?: string) =>
    this.ownerState.upsertCustomWatchTopic(topic, userId);
  deleteCustomWatchTopic = (id: string, userId?: string) =>
    this.ownerState.deleteCustomWatchTopic(id, userId);
  getNoiseBlocklist = () => this.ownerState.getNoiseBlocklist();
  upsertNoiseBlocklistEntry = (entry: NoiseBlocklistEntry) =>
    this.ownerState.upsertNoiseBlocklistEntry(entry);
  incrementNoiseBlocklistHit = (id: string) =>
    this.ownerState.incrementNoiseBlocklistHit(id);
  deleteNoiseBlocklistEntry = (id: string) =>
    this.ownerState.deleteNoiseBlocklistEntry(id);
  getAlertRules = (symbol?: string, userId?: string) =>
    this.ownerState.getAlertRules(symbol, userId);
  upsertAlertRule = (rule: AlertRule, userId?: string) =>
    this.ownerState.upsertAlertRule(rule, userId);
  deleteAlertRule = (ruleId: string, userId?: string) =>
    this.ownerState.deleteAlertRule(ruleId, userId);
  saveAlertEvent = (event: AlertEvent, userId?: string) =>
    this.ownerState.saveAlertEvent(event, userId);
  getAlertEvents = (limit?: number, userId?: string) =>
    this.ownerState.getAlertEvents(limit, userId);
  markAlertRead = (eventId: string, userId?: string) =>
    this.ownerState.markAlertRead(eventId, userId);
  getAllTrackedSymbolsFromUsers = () =>
    this.ownerState.getAllTrackedSymbolsFromUsers();
  getAllEnabledAlertRules = () => this.ownerState.getAllEnabledAlertRules();
}

export function createSqliteStorage(
  sqlitePath: string,
  options?: SqliteStorageOptions,
): SqliteStorage {
  return new SqliteStorage(sqlitePath, options);
}

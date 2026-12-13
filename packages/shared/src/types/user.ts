import type { ChartRange, DataProvenance } from './market.js';

export const USERNAME_REGEX = /^[a-zA-Z0-9._-]{2,32}$/;

export function normalizeUsername(raw: string): string {
  return raw.trim();
}

export function isValidUsername(raw: string): boolean {
  return USERNAME_REGEX.test(normalizeUsername(raw));
}

export type UserRole = 'admin' | 'user';

export type UserStatus = 'approved' | 'pending' | 'suspended';

export interface UserAccount {
  id: string;
  username: string;
  role: UserRole;
  status: UserStatus;
  createdAt: string;
  lastLoginAt: string;
}

export interface AuthSessionResponse {
  authenticated: boolean;
  user: UserAccount | null;
}

export interface AdminUserSummary extends UserAccount {
  activeSessionCount: number;
}

export interface AdminUsersResponse {
  users: AdminUserSummary[];
  pendingCount: number;
  maxPendingUsers: number;
}

export type ActivityEventType =
  | 'register'
  | 'register_rejected'
  | 'login'
  | 'login_rejected'
  | 'logout'
  | 'account_deleted'
  | 'unlock_success'
  | 'unlock_rejected'
  | 'access_blocked'
  | 'admin_approve'
  | 'admin_suspend'
  | 'admin_force_logout'
  | 'admin_delete_user'
  | 'admin_fan_speed'
  | 'admin_service_restart'
  | 'admin_service_control'
  | 'admin_system_reboot'
  | 'admin_system_shutdown'
  | 'admin_backup'
  | 'portfolio_mutation'
  | 'watchlist_mutation'
  | 'settings_mutation'
  | 'alert_mutation'
  | 'username_changed'
  | 'session_revoked'
  | 'sessions_revoked_others'
  | 'account_exported'
  | 'account_imported'
  | 'reauth_success';

export interface ActivityLogEntry {
  id: number;
  createdAt: string;
  eventType: ActivityEventType | string;
  userId: string | null;
  username: string | null;
  ip: string | null;
  route: string | null;
  statusCode: number | null;
  metadata: Record<string, unknown>;
}

export interface AdminActivityLogsResponse {
  logs: ActivityLogEntry[];
  total: number;
  retentionDays: number;
  maxRows: number;
}

export type ThemeMode =
  | 'daylight'
  | 'sand'
  | 'twilight'
  | 'midnight'
  | 'emerald'
  | 'obsidian'
  | 'oled'
  | 'system'
  | 'custom';

export interface CustomThemeConfig {
  /** 6-digit hex color (#RRGGBB) for the application canvas background. */
  canvas: string;
  /** 6-digit hex color (#RRGGBB) for primary card/container surfaces. */
  surface: string;
  /** 6-digit hex color (#RRGGBB) for primary interactive accents. */
  accent: string;
}

export type ContrastLevel = 'standard' | 'high';

export type ColorblindPalette = 'default' | 'blue_orange';

export type InformationDensity = 'compact' | 'comfortable' | 'spacious';

/** @deprecated Legacy Liquid Glass field retained for payload compatibility; Pill-First UI uses Flat 2D + scoped toolbar blur. */
export type GlassQualityTier = 'auto' | 'ultra' | 'balanced' | 'reduced';

export type CurrencyCode = 'USD' | 'CAD';

export type AlertMinTier = 'confirmed' | 'corroborated' | 'single_source' | 'off';

export type FeedCircuitState = 'CLOSED' | 'HALF_OPEN' | 'OPEN';

export interface FeedCircuitStatus {
  id: string;
  name: string;
  domain: string;
  tier: string;
  circuitState: FeedCircuitState;
  consecutiveFailures: number;
  circuitOpenUntil: string | null;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastErrorMessage?: string | null;
}

export type HomepageSectionId =
  | 'markets'
  | 'news'
  | 'portfolio'
  | 'bubbleMap'
  | 'events'
  | 'movers'
  | 'equities';

export type HomepageEquitiesFilter = 'focused' | 'watchlist' | 'all';

export interface HomepageLayoutConfig {
  sectionOrder: HomepageSectionId[];
  visible: Record<HomepageSectionId, boolean>;
  limits: {
    marketsCount: number;
    newsCount: number;
    bubbleCount: number;
    eventsCount: number;
    moversCount: number;
    equitiesDefaultFilter: HomepageEquitiesFilter;
  };
}

export interface AppSettings {
  theme: ThemeMode;
  customTheme?: CustomThemeConfig | null;
  /** @deprecated Legacy field retained for payload compatibility; defaults to 'reduced'. */
  glassQuality: GlassQualityTier;
  contrastLevel?: ContrastLevel;
  colorblindPalette?: ColorblindPalette;
  density?: InformationDensity;
  reducedMotionOverride?: boolean;
  alwaysBlackSystemBars?: boolean;
  overviewBubbleCount?: number;
  overviewBubbleSymbols?: string[];
  homepageLayout?: HomepageLayoutConfig;
  primaryCurrency: CurrencyCode;
  defaultChartRange: ChartRange;
  showMovingAverages: boolean;
  showDrawdowns: boolean;
  showCatalystMarkers: boolean;
  alertMinTier?: AlertMinTier;
  quietHoursEnabled: boolean;
  quietHoursStartEt: string; // 'HH:MM', e.g., '23:00'
  quietHoursEndEt: string; // 'HH:MM', e.g., '07:00'
  quietHoursAllowCritical: boolean;
  anomalyPctThreshold: number; // default 2.5
  anomalyRelVolThreshold: number; // default 3.0
  updatedAt: string;
}

export type WatchlistAlertSensitivity = 'siren' | 'normal' | 'silent';

export interface WatchlistItem {
  symbol: string;
  sortOrder: number;
  notes?: string | null;
  isCustom: boolean;
  alertSensitivity: WatchlistAlertSensitivity;
  addedAt: string;
}

export interface PortfolioPosition {
  id: string;
  symbol: string;
  shares: number;
  avgCost: number;
  costCurrency: CurrencyCode;
  notes?: string | null;
  updatedAt: string;
}

export interface PortfolioPositionMetrics {
  position: PortfolioPosition;
  currentPriceUsd: number | null;
  currentPriceCad: number | null;
  costBasisUsd: number;
  costBasisCad: number;
  marketValueUsd: number | null;
  marketValueCad: number | null;
  unrealizedGainUsd: number | null;
  unrealizedGainCad: number | null;
  unrealizedGainPct: number | null;
  dayChangeUsd: number | null;
  dayChangeCad: number | null;
  dayChangePct: number | null;
  weightPct: number;
  provenance: DataProvenance;
}

export interface PortfolioSummary {
  positions: PortfolioPositionMetrics[];
  totalCostBasisUsd: number;
  totalCostBasisCad: number;
  totalMarketValueUsd: number;
  totalMarketValueCad: number;
  totalUnrealizedGainUsd: number;
  totalUnrealizedGainCad: number;
  totalUnrealizedGainPct: number;
  totalDayChangeUsd: number;
  totalDayChangeCad: number;
  totalDayChangePct: number;
  fxRate: number | null;
  pricedPositionsCount: number;
  totalPositionsCount: number;
  provenance: DataProvenance;
  asOf: string;
  updatedAt: string;
}

export interface CustomWatchTopic {
  id: string;
  query: string;
  linkedTickers: string[];
  severityBoost: number;
  enabled: boolean;
  createdAt: string;
}

export type NoiseBlocklistKind = 'domain' | 'title_regex' | 'source';

export interface NoiseBlocklistEntry {
  id: string;
  kind: NoiseBlocklistKind;
  pattern: string;
  reason?: string | null;
  hitCount: number;
  createdAt: string;
}

export type AlertRuleType =
  | 'price_above'
  | 'price_below'
  | 'pct_move'
  | 'critical_news'
  | 'sec_8k'
  | 'insider_cluster'
  | 'price_anomaly';

export interface AlertRule {
  id: string;
  symbol: string;
  type: AlertRuleType;
  threshold?: number | null;
  enabled: boolean;
  createdAt: string;
  lastTriggeredAt?: string | null;
}

export type AlertEventSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'INFO';

export interface AlertEvent {
  id: string;
  ruleId?: string | null;
  triageId?: string | null;
  symbol: string;
  severity: AlertEventSeverity;
  title: string;
  body: string;
  isRead: boolean;
  triggeredAt: string;
}

export interface UnlockStatus {
  gateEnabled: boolean;
  unlocked: boolean;
  bypassedOnLan?: boolean;
  accessContext?: 'lan' | 'remote';
}

export type GeminiQuotaBucket = 'triage' | 'anomaly_search';

export interface GeminiQuotaStatus {
  datePt: string;
  resetsAtIso: string;
  resetCountdownSec: number;
  triageModel: string;
  triageUsedToday: number;
  triageCapDaily: number;
  totalUsedToday: number;
  totalCapDaily: number;
  rpmUsedLastMinute: number;
  maxRpm: number;
  triageRemainingPct: number;
  rateLimitErrorsToday: number;
  updatedAt: string;
}

export interface FeedFreshnessEntry {
  name: string;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastErrorMessage?: string | null;
  consecutiveErrors: number;
  status: 'healthy' | 'degraded' | 'unavailable';
}

export interface ServerHealthMetrics {
  ok: boolean;
  appVersion?: string;
  buildSha?: string;
  releasedAt?: string;
  uptimeSec: number;
  nodeVersion: string;
  memoryRssBytes: number;
  memoryHeapUsedBytes: number;
  memoryHeapTotalBytes: number;
  cpuLoadAvg1m: number;
  eventLoopLagMs: number;
  dbOk: boolean;
  dbSizeBytes: number;
  lastBackupAt: string | null;
  lastBackupFile: string | null;
  memoryCapBytes: number;
  trackedTickersCount: number;
  feeds: FeedFreshnessEntry[];
  feedCircuits?: FeedCircuitStatus[];
  quota: GeminiQuotaStatus;
  checkedAt: string;
}

export type FanSpeedLevel = 'auto' | 'off' | 'low' | 'medium' | 'high';

export type HostServiceControlAction = 'restart' | 'stop' | 'kill';

export interface HostHardwareSnapshot {
  cpuLoadPct: number;
  ramUsedBytes: number;
  ramTotalBytes: number;
  ramUsedPct: number;
  diskUsedBytes: number | null;
  diskTotalBytes: number | null;
  diskUsedPct: number | null;
  cpuPackageTempC: number | null;
  cpuCoreAvgTempC: number | null;
  fanRpm: number | null;
  gpuLoadPct: number | null;
  vramUsedPct: number | null;
  batteryPct: number | null;
  acConnected: boolean | null;
  hostUptimeSec: number;
  hostname: string;
  platform: string;
  capturedAt: string;
}

export interface HostHardwareAverages {
  sampleCount: number;
  cpuLoadPct: number | null;
  ramUsedPct: number | null;
  cpuPackageTempC: number | null;
  cpuCoreAvgTempC: number | null;
  fanRpm: number | null;
  gpuLoadPct: number | null;
  vramUsedPct: number | null;
}

export interface HostServiceStatus {
  name: string;
  label: string;
  state: 'active' | 'inactive' | 'failed' | 'not-found' | 'unknown';
  subState?: string | null;
}

export interface HostProcessInfo {
  pid: number;
  name: string;
  cpuPct: number;
  ramMb: number;
}

export interface HostControlCapabilities {
  hostControlAvailable: boolean;
  fanControlSupported: boolean;
  reason?: string | null;
}

export interface AdminHostHealthResponse {
  app: ServerHealthMetrics;
  host: HostHardwareSnapshot;
  averages24h: HostHardwareAverages;
  services: HostServiceStatus[];
  runningServicesCount: number | null;
  topProcesses: HostProcessInfo[];
  capabilities: HostControlCapabilities;
  currentFanMode?: FanSpeedLevel | null;
  checkedAt: string;
}

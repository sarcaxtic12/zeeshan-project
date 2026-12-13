import { z } from 'zod';
import type {
  AlertRule,
  AppSettings,
  CustomWatchTopic,
  PortfolioPosition,
  WatchlistItem,
} from './user.js';

export interface SessionInfo {
  publicId: string;
  isCurrent: boolean;
  deviceLabel: string;
  browserLabel: string;
  ipPrefix: string | null;
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
}

export interface AccountExportV1 {
  schemaVersion: 1;
  exportedAt: string;
  username: string;
  settings: Pick<
    AppSettings,
    | 'theme'
    | 'customTheme'
    | 'contrastLevel'
    | 'colorblindPalette'
    | 'density'
    | 'reducedMotionOverride'
    | 'primaryCurrency'
    | 'defaultChartRange'
    | 'alertMinTier'
    | 'quietHoursEnabled'
    | 'quietHoursStartEt'
    | 'quietHoursEndEt'
    | 'quietHoursAllowCritical'
  >;
  watchlist: WatchlistItem[];
  portfolio: PortfolioPosition[];
  watchTopics: CustomWatchTopic[];
  alertRules: AlertRule[];
}

export interface AccountImportSummary {
  dryRun: boolean;
  addedWatchlist: number;
  updatedWatchlist: number;
  addedPositions: number;
  updatedPositions: number;
  addedTopics: number;
  addedAlertRules: number;
  settingsUpdated: boolean;
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const SYMBOL_RE = /^[A-Za-z0-9.^_-]{1,20}$/;
const TIME_HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const CustomThemeSchema = z.object({
  canvas: z.string().regex(HEX_COLOR_RE),
  surface: z.string().regex(HEX_COLOR_RE),
  accent: z.string().regex(HEX_COLOR_RE),
});

export const AccountExportSettingsV1Schema = z.object({
  theme: z.enum([
    'daylight',
    'sand',
    'twilight',
    'midnight',
    'emerald',
    'obsidian',
    'oled',
    'system',
    'custom',
  ]),
  customTheme: CustomThemeSchema.nullable().optional(),
  contrastLevel: z.enum(['standard', 'high']).optional(),
  colorblindPalette: z.enum(['default', 'blue_orange']).optional(),
  density: z.enum(['compact', 'comfortable', 'spacious']).optional(),
  reducedMotionOverride: z.boolean().optional(),
  primaryCurrency: z.enum(['USD', 'CAD']),
  defaultChartRange: z.enum(['1D', '5D', '1M', '3M', '6M', 'YTD', '1Y', '5Y', 'MAX']),
  alertMinTier: z
    .enum(['confirmed', 'corroborated', 'single_source', 'off'])
    .optional(),
  quietHoursEnabled: z.boolean(),
  quietHoursStartEt: z.string().regex(TIME_HHMM_RE),
  quietHoursEndEt: z.string().regex(TIME_HHMM_RE),
  quietHoursAllowCritical: z.boolean(),
});

export const WatchlistExportItemSchema = z.object({
  symbol: z.string().trim().regex(SYMBOL_RE),
  sortOrder: z.number().int().min(0).max(10_000),
  notes: z.string().max(500).nullable().optional(),
  isCustom: z.boolean(),
  alertSensitivity: z.enum(['siren', 'normal', 'silent']),
  addedAt: z.string().min(1).max(64),
});

export const PortfolioExportItemSchema = z.object({
  id: z.string().min(1).max(128).optional(),
  symbol: z.string().trim().regex(SYMBOL_RE),
  shares: z.number().finite().min(0).max(1_000_000_000),
  avgCost: z.number().finite().min(0).max(10_000_000),
  costCurrency: z.enum(['USD', 'CAD']),
  notes: z.string().max(500).nullable().optional(),
  updatedAt: z.string().min(1).max(64).optional(),
});

export const WatchTopicExportItemSchema = z.object({
  id: z.string().min(1).max(128).optional(),
  query: z.string().trim().min(1).max(200),
  linkedTickers: z.array(z.string().trim().regex(SYMBOL_RE)).max(30),
  severityBoost: z.number().int().min(0).max(100),
  enabled: z.boolean(),
  createdAt: z.string().min(1).max(64).optional(),
});

export const AlertRuleExportItemSchema = z.object({
  id: z.string().min(1).max(128).optional(),
  symbol: z.string().trim().regex(SYMBOL_RE),
  type: z.enum([
    'price_above',
    'price_below',
    'pct_move',
    'critical_news',
    'sec_8k',
    'insider_cluster',
    'price_anomaly',
  ]),
  threshold: z.number().finite().nullable().optional(),
  enabled: z.boolean(),
  createdAt: z.string().min(1).max(64).optional(),
  lastTriggeredAt: z.string().max(64).nullable().optional(),
});

export const AccountExportV1Schema = z.object({
  schemaVersion: z.literal(1),
  exportedAt: z.string().min(1).max(64),
  username: z.string().min(1).max(64),
  settings: AccountExportSettingsV1Schema,
  watchlist: z.array(WatchlistExportItemSchema).max(500),
  portfolio: z.array(PortfolioExportItemSchema).max(500),
  watchTopics: z.array(WatchTopicExportItemSchema).max(200),
  alertRules: z.array(AlertRuleExportItemSchema).max(500),
});

export const AccountImportPayloadSchema = z.discriminatedUnion(
  'schemaVersion',
  [AccountExportV1Schema],
);

export const AccountImportRequestSchema = z.object({
  dryRun: z.boolean().optional().default(false),
  payload: AccountImportPayloadSchema,
});

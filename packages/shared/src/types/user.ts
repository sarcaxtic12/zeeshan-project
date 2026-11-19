import type { ChartRange } from './market.js';

export type ThemeMode = 'system' | 'dark' | 'light';

export type CurrencyCode = 'USD' | 'CAD';

export interface WatchlistItem {
  symbol: string;
  sortOrder: number;
  addedAt: string;
  notes?: string;
}

export type AlertRuleType =
  | 'price_above'
  | 'price_below'
  | 'pct_move'
  | 'breaking_news'
  | 'insider_trade'
  | 'congress_trade'
  | 'sentiment_flip';

export type AlertChannel = 'in_app' | 'web_push' | 'fcm';

export interface AlertRule {
  id: string;
  userId: string;
  symbol: string;
  type: AlertRuleType;
  threshold?: number | null;
  enabled: boolean;
  channels: AlertChannel[];
  createdAt: string;
  lastTriggeredAt?: string | null;
}

export interface AlertEvent {
  id: string;
  ruleId: string;
  userId: string;
  symbol: string;
  type: AlertRuleType;
  title: string;
  message: string;
  triggeredAt: string;
  read: boolean;
  metadata?: Record<string, unknown>;
}

export interface UserSettings {
  theme: ThemeMode;
  primaryCurrency: CurrencyCode;
  defaultChartRange: ChartRange;
  showMovingAverages: boolean;
  showDrawdowns: boolean;
  pushNotificationsEnabled: boolean;
  reducedMotionOverride?: boolean;
}

export interface AuthUser {
  id: string;
  email?: string | null;
  displayName: string;
  isGuest: boolean;
  createdAt: string;
}

import type {
  FxRate,
  MacroQuote,
  MarketStatusInfo,
  PriceAnomalyEvent,
  Quote,
} from './market.js';
import type {
  NewsCluster,
  NewsTriageRecord,
  PendingTriageCard,
} from './news.js';
import type {
  AlertEvent,
  FeedCircuitStatus,
  GeminiQuotaStatus,
  ServerHealthMetrics,
} from './user.js';
import type { VerifiedStoryCluster } from './verification.js';

export type StateSyncDomain =
  | 'watchlist'
  | 'portfolio'
  | 'settings'
  | 'topics'
  | 'calendar'
  | 'noise_blocklist'
  | 'alerts';

export type WsServerMessage =
  | {
      type: 'quote';
      timestamp: string;
      data: Quote[];
    }
  | {
      type: 'fx';
      timestamp: string;
      data: FxRate;
    }
  | {
      type: 'macro';
      timestamp: string;
      data: MacroQuote[];
    }
  | {
      type: 'news';
      timestamp: string;
      count: number;
      tickers: string[];
      latestClusters?: NewsCluster[];
    }
  | {
      type: 'triage_pending';
      timestamp: string;
      data: PendingTriageCard;
    }
  | {
      type: 'triage_complete';
      timestamp: string;
      data: NewsTriageRecord;
    }
  | {
      type: 'anomaly';
      timestamp: string;
      data: PriceAnomalyEvent;
    }
  | {
      type: 'alert';
      timestamp: string;
      data: AlertEvent;
    }
  | {
      type: 'state_sync';
      timestamp: string;
      domain: StateSyncDomain;
    }
  | {
      type: 'quota_update';
      timestamp: string;
      data: GeminiQuotaStatus;
    }
  | {
      type: 'market_status';
      timestamp: string;
      data: MarketStatusInfo;
    }
  | {
      type: 'server_health';
      timestamp: string;
      data: Pick<
        ServerHealthMetrics,
        | 'ok'
        | 'memoryRssBytes'
        | 'uptimeSec'
        | 'checkedAt'
      >;
    }
  | {
      type: 'cluster_verified';
      timestamp: string;
      data: VerifiedStoryCluster;
    }
  | {
      type: 'feed_health';
      timestamp: string;
      data: FeedCircuitStatus[];
    }
  | {
      type: 'session_revoked';
      timestamp: string;
      reason: string;
    }
  | {
      type: 'heartbeat';
      timestamp: string;
    };

export type WsClientMessage =
  | { type: 'subscribe'; symbols: string[] }
  | { type: 'unsubscribe'; symbols: string[] }
  | { type: 'ping' };

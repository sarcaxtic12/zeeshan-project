import type { FxRate, MarketStatusInfo, Quote } from './market.js';
import type { NewsCluster } from './news.js';
import type { AlertEvent } from './user.js';

export type WsServerMessage =
  | {
      type: 'quote_update';
      timestamp: string;
      quotes: Quote[];
    }
  | {
      type: 'fx_update';
      timestamp: string;
      fx: FxRate;
    }
  | {
      type: 'news_available';
      timestamp: string;
      count: number;
      tickers: string[];
      latestClusters?: NewsCluster[];
    }
  | {
      type: 'alert_triggered';
      timestamp: string;
      alert: AlertEvent;
    }
  | {
      type: 'market_status';
      timestamp: string;
      status: MarketStatusInfo;
    }
  | {
      type: 'heartbeat';
      timestamp: string;
    };

export type WsClientMessage =
  | { type: 'subscribe'; symbols: string[] }
  | { type: 'unsubscribe'; symbols: string[] }
  | { type: 'ping' };

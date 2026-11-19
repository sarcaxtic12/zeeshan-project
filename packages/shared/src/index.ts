import rawFunds from '../data/funds.json' with { type: 'json' };
import rawTickers from '../data/tickers.json' with { type: 'json' };
import type { CompanyProfile } from './types/market.js';
import type { FundProfile } from './types/smartMoney.js';

export * from './types/market.js';
export * from './types/news.js';
export * from './types/projections.js';
export * from './types/smartMoney.js';
export * from './types/chat.js';
export * from './types/user.js';
export * from './types/ws.js';
export * from './types/uiProps.js';

export * from './math/financial.js';
export * from './math/marketHours.js';

const allUniverseEntries = rawTickers as CompanyProfile[];

export const ALL_SYMBOLS: readonly CompanyProfile[] = allUniverseEntries;

export const TICKERS: readonly CompanyProfile[] = allUniverseEntries.filter(
  (item) => !item.isBenchmark,
);

const foundBenchmark = allUniverseEntries.find((item) => item.isBenchmark);
if (!foundBenchmark) {
  throw new Error('tickers.json is missing required ^GSPC benchmark entry');
}

export const BENCHMARK_TICKER: CompanyProfile = foundBenchmark;

export const FUNDS: readonly FundProfile[] = rawFunds as FundProfile[];

const tickerIndex = new Map<string, CompanyProfile>(
  allUniverseEntries.map((item) => [item.symbol.toUpperCase(), item]),
);

const fundIndex = new Map<string, FundProfile>(
  FUNDS.map((fund) => [fund.id.toLowerCase(), fund]),
);

export function getTickerProfile(symbol: string): CompanyProfile | undefined {
  return tickerIndex.get(symbol.trim().toUpperCase());
}

export function getFundProfileById(id: string): FundProfile | undefined {
  return fundIndex.get(id.trim().toLowerCase());
}

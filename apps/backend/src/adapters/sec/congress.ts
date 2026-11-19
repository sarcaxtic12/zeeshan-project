import { TICKERS, type CongressTrade } from '@meridian/shared';
import {
  HttpStatusError,
  parseRetryAfterMs,
  sanitizeSecUrl,
  withRetry,
} from './rateLimiter.js';

const VALID_TOP100_SYMBOLS = new Set<string>(
  TICKERS.map((t) => t.symbol.toUpperCase()),
);

export interface CongressAdapterOptions {
  quiverApiKey?: string;
  fmpApiKey?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  enablePublicFallback?: boolean;
}

export function normalizeCongressSymbol(raw?: string): string {
  if (!raw) {
    return '';
  }
  const clean = raw.trim().toUpperCase().replace(/^\$/, '');
  if (clean === 'BRK-B' || clean === 'BRK/B' || clean === 'BRKB') {
    return 'BRK.B';
  }
  if (clean === 'GOOG') {
    return 'GOOGL';
  }
  return clean;
}

export function normalizeParty(raw?: string): 'D' | 'R' | 'I' {
  const val = (raw ?? '').trim().toUpperCase();
  if (val === 'D' || val.startsWith('DEM')) {
    return 'D';
  }
  if (val === 'R' || val.startsWith('REP')) {
    return 'R';
  }
  return 'I';
}

export function normalizeChamber(raw?: string): 'House' | 'Senate' {
  const val = (raw ?? '').trim().toLowerCase();
  if (val.includes('senat')) {
    return 'Senate';
  }
  return 'House';
}

export function normalizeCongressTransactionType(
  raw?: string,
): CongressTrade['transactionType'] {
  const val = (raw ?? '').trim().toLowerCase();
  if (val.includes('purch') || val.includes('buy')) {
    return 'PURCHASE';
  }
  if (val.includes('exch')) {
    return 'EXCHANGE';
  }
  return 'SALE';
}

export function normalizeDateIso(raw?: string): string | null {
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    return trimmed.slice(0, 10);
  }
  const slashMatch = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slashMatch) {
    const [, mm, dd, yyyy] = slashMatch;
    return `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
  }
  const parsed = Date.parse(trimmed);
  if (Number.isFinite(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }
  return null;
}

export function parseStockActAmountRange(raw?: string): {
  amountRange: string;
  amountMinUsd: number;
  amountMaxUsd: number;
} {
  const cleaned = (raw ?? '').trim();
  if (!cleaned) {
    return {
      amountRange: '$1,001 - $15,000',
      amountMinUsd: 1001,
      amountMaxUsd: 15000,
    };
  }

  const numbers = Array.from(cleaned.matchAll(/\$?\s*([\d,]+(?:\.\d+)?)/g))
    .map((m) => Number(m[1].replace(/,/g, '')))
    .filter((n) => Number.isFinite(n) && n > 0);

  if (numbers.length >= 2) {
    const min = Math.round(numbers[0]);
    const max = Math.round(numbers[1]);
    return {
      amountRange: `$${min.toLocaleString('en-US')} - $${max.toLocaleString('en-US')}`,
      amountMinUsd: Math.min(min, max),
      amountMaxUsd: Math.max(min, max),
    };
  }

  if (numbers.length === 1) {
    const val = Math.round(numbers[0]);
    const isOver = /over|\+|more|above/i.test(cleaned);
    return {
      amountRange: isOver
        ? `$${val.toLocaleString('en-US')}+`
        : `$${val.toLocaleString('en-US')}`,
      amountMinUsd: val,
      amountMaxUsd: isOver ? Math.max(val * 2, val + 1_000_000) : val,
    };
  }

  return {
    amountRange: cleaned,
    amountMinUsd: 1001,
    amountMaxUsd: 15000,
  };
}

function makeCongressTradeId(
  chamber: 'House' | 'Senate',
  politician: string,
  symbol: string,
  tradeDate: string,
  txType: string,
  amountMin: number,
): string {
  const slug = politician
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
  return `cong-${chamber.toLowerCase()}-${slug}-${symbol}-${tradeDate}-${txType.toLowerCase()}-${amountMin}`;
}

async function fetchJsonWithTimeout<T>(
  url: string,
  headers: Record<string, string>,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<T> {
  return withRetry(
    async () => {
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);

      try {
        const res = await fetchImpl(url, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            ...headers,
          },
          signal: controller.signal,
        });
        const safeUrl = sanitizeSecUrl(url);
        if (!res.ok) {
          throw new HttpStatusError(
            res.status,
            safeUrl,
            parseRetryAfterMs(res.headers.get('retry-after')),
            `Congress feed HTTP ${res.status} (${safeUrl})`,
          );
        }
        return (await res.json()) as T;
      } catch (err) {
        if (timedOut) {
          throw new Error(
            `Congress feed timed out after ${timeoutMs}ms (${sanitizeSecUrl(url)})`,
          );
        }
        if (err instanceof HttpStatusError) {
          throw err;
        }
        if (err instanceof Error && /(?:api_?key|token|key)=/i.test(err.message)) {
          throw new Error(
            err.message.replace(/((?:api_?key|token|key)=)[^&\s]+/gi, '$1[REDACTED]'),
          );
        }
        throw err;
      } finally {
        clearTimeout(timer);
      }
    },
    { maxRetries: 1, baseDelayMs: 300, maxDelayMs: 1500 },
  );
}

interface QuiverCongressItem {
  Representative?: string;
  Politician?: string;
  House?: string;
  Chamber?: string;
  Party?: string;
  State?: string;
  Ticker?: string;
  Transaction?: string;
  Range?: string;
  Amount?: string;
  TransactionDate?: string;
  ReportDate?: string;
  DisclosureDate?: string;
  BioGuideID?: string;
}

interface FmpCongressItem {
  firstName?: string;
  lastName?: string;
  representative?: string;
  senator?: string;
  office?: string;
  district?: string;
  ticker?: string;
  symbol?: string;
  assetDescription?: string;
  type?: string;
  amount?: string;
  transactionDate?: string;
  disclosureDate?: string;
  link?: string;
}

interface PublicStockWatcherHouseItem {
  representative?: string;
  district?: string;
  ticker?: string;
  asset_description?: string;
  type?: string;
  amount?: string;
  transaction_date?: string;
  disclosure_date?: string;
  party?: string;
  state?: string;
  ptr_link?: string;
}

interface PublicStockWatcherSenateItem {
  senator?: string;
  first_name?: string;
  last_name?: string;
  ticker?: string;
  asset_description?: string;
  type?: string;
  amount?: string;
  transaction_date?: string;
  disclosure_date?: string;
  party?: string;
  state?: string;
  ptr_link?: string;
}

export class CongressAdapter {
  private readonly quiverApiKey?: string;
  private readonly fmpApiKey?: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly enablePublicFallback: boolean;

  constructor(options: CongressAdapterOptions = {}) {
    this.quiverApiKey = options.quiverApiKey?.trim() || undefined;
    this.fmpApiKey = options.fmpApiKey?.trim() || undefined;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 8000;
    this.enablePublicFallback = options.enablePublicFallback ?? true;
  }

  public async fetchTrades(options?: {
    symbol?: string;
    limit?: number;
  }): Promise<{ source: 'quiver' | 'fmp' | 'public' | 'none'; trades: CongressTrade[] }> {
    const symbolFilter = options?.symbol
      ? normalizeCongressSymbol(options.symbol)
      : undefined;
    const limit = options?.limit ?? 150;

    // 1. Quiver Quantitative API when QUIVER_API_KEY is configured
    if (this.quiverApiKey) {
      try {
        const trades = await this.fetchFromQuiver(symbolFilter, limit);
        if (trades.length > 0) {
          return { source: 'quiver', trades };
        }
      } catch {
        // Fall through to next provider
      }
    }

    // 2. Financial Modeling Prep API when FMP_API_KEY is configured
    if (this.fmpApiKey) {
      try {
        const trades = await this.fetchFromFmp(symbolFilter, limit);
        if (trades.length > 0) {
          return { source: 'fmp', trades };
        }
      } catch {
        // Fall through to public disclosure feeds
      }
    }

    // 3. Public House & Senate STOCK Act disclosure JSON feeds
    if (this.enablePublicFallback) {
      try {
        const trades = await this.fetchFromPublicDisclosures(
          symbolFilter,
          limit,
        );
        if (trades.length > 0) {
          return { source: 'public', trades };
        }
      } catch {
        // Graceful empty result; orchestrator supplies realistic fallback dataset
      }
    }

    return { source: 'none', trades: [] };
  }

  public async fetchFromQuiver(
    symbol?: string,
    limit = 150,
  ): Promise<CongressTrade[]> {
    if (!this.quiverApiKey) {
      return [];
    }
    const endpoint = symbol
      ? `https://api.quiverquant.com/beta/historical/congresstrading/${encodeURIComponent(symbol)}`
      : 'https://api.quiverquant.com/beta/live/congresstrading';

    const items = await fetchJsonWithTimeout<QuiverCongressItem[]>(
      endpoint,
      {
        Authorization: `Bearer ${this.quiverApiKey}`,
        'User-Agent': 'MeridianResearchPlatform/1.0',
      },
      this.fetchImpl,
      this.timeoutMs,
    );

    if (!Array.isArray(items)) {
      return [];
    }

    const mapped: CongressTrade[] = [];
    for (const item of items) {
      const ticker = normalizeCongressSymbol(item.Ticker);
      if (!ticker || !VALID_TOP100_SYMBOLS.has(ticker)) {
        continue;
      }
      if (symbol && ticker !== symbol) {
        continue;
      }
      const politician = (item.Representative ?? item.Politician ?? '').trim();
      const tradeDate = normalizeDateIso(item.TransactionDate);
      const disclosureDate =
        normalizeDateIso(item.ReportDate ?? item.DisclosureDate) ?? tradeDate;
      if (!politician || !tradeDate || !disclosureDate) {
        continue;
      }

      const chamber = normalizeChamber(item.House ?? item.Chamber);
      const transactionType = normalizeCongressTransactionType(item.Transaction);
      const { amountRange, amountMinUsd, amountMaxUsd } =
        parseStockActAmountRange(item.Range ?? item.Amount);

      mapped.push({
        id: makeCongressTradeId(
          chamber,
          politician,
          ticker,
          tradeDate,
          transactionType,
          amountMinUsd,
        ),
        politician,
        chamber,
        party: normalizeParty(item.Party),
        state: item.State?.trim() || undefined,
        symbol: ticker,
        transactionType,
        amountRange,
        amountMinUsd,
        amountMaxUsd,
        tradeDate,
        disclosureDate,
        sourceUrl: 'https://www.quiverquant.com/congresstrading/',
      });
    }

    return mapped
      .sort((a, b) => b.disclosureDate.localeCompare(a.disclosureDate))
      .slice(0, limit);
  }

  public async fetchFromFmp(
    symbol?: string,
    limit = 150,
  ): Promise<CongressTrade[]> {
    if (!this.fmpApiKey) {
      return [];
    }

    const senateUrl = symbol
      ? `https://financialmodelingprep.com/api/v4/senate-trading?symbol=${encodeURIComponent(symbol)}&apikey=${encodeURIComponent(this.fmpApiKey)}`
      : `https://financialmodelingprep.com/api/v4/senate-disclosure-rss-feed?page=0&apikey=${encodeURIComponent(this.fmpApiKey)}`;
    const houseUrl = symbol
      ? `https://financialmodelingprep.com/api/v4/house-disclosure?symbol=${encodeURIComponent(symbol)}&apikey=${encodeURIComponent(this.fmpApiKey)}`
      : `https://financialmodelingprep.com/api/v4/house-disclosure-rss-feed?page=0&apikey=${encodeURIComponent(this.fmpApiKey)}`;

    const [senateRes, houseRes] = await Promise.allSettled([
      fetchJsonWithTimeout<FmpCongressItem[]>(
        senateUrl,
        {},
        this.fetchImpl,
        this.timeoutMs,
      ),
      fetchJsonWithTimeout<FmpCongressItem[]>(
        houseUrl,
        {},
        this.fetchImpl,
        this.timeoutMs,
      ),
    ]);

    const trades: CongressTrade[] = [];

    const mapFmpItems = (
      items: FmpCongressItem[],
      chamber: 'House' | 'Senate',
    ) => {
      for (const item of items) {
        const ticker = normalizeCongressSymbol(item.ticker ?? item.symbol);
        if (!ticker || !VALID_TOP100_SYMBOLS.has(ticker)) {
          continue;
        }
        if (symbol && ticker !== symbol) {
          continue;
        }
        const politician = (
          item.representative ??
          item.senator ??
          item.office ??
          [item.firstName, item.lastName].filter(Boolean).join(' ')
        ).trim();
        const tradeDate = normalizeDateIso(item.transactionDate);
        const disclosureDate =
          normalizeDateIso(item.disclosureDate) ?? tradeDate;
        if (!politician || !tradeDate || !disclosureDate) {
          continue;
        }

        const transactionType = normalizeCongressTransactionType(item.type);
        const { amountRange, amountMinUsd, amountMaxUsd } =
          parseStockActAmountRange(item.amount);
        const stateMatch = item.district?.match(/^([A-Z]{2})/);

        trades.push({
          id: makeCongressTradeId(
            chamber,
            politician,
            ticker,
            tradeDate,
            transactionType,
            amountMinUsd,
          ),
          politician,
          chamber,
          party: 'I',
          state: stateMatch?.[1],
          symbol: ticker,
          assetDescription: item.assetDescription?.trim() || undefined,
          transactionType,
          amountRange,
          amountMinUsd,
          amountMaxUsd,
          tradeDate,
          disclosureDate,
          sourceUrl: item.link?.trim() || undefined,
        });
      }
    };

    if (senateRes.status === 'fulfilled' && Array.isArray(senateRes.value)) {
      mapFmpItems(senateRes.value, 'Senate');
    }
    if (houseRes.status === 'fulfilled' && Array.isArray(houseRes.value)) {
      mapFmpItems(houseRes.value, 'House');
    }

    return trades
      .sort((a, b) => b.disclosureDate.localeCompare(a.disclosureDate))
      .slice(0, limit);
  }

  public async fetchFromPublicDisclosures(
    symbol?: string,
    limit = 150,
  ): Promise<CongressTrade[]> {
    const houseUrl =
      'https://house-stock-watcher-data.s3-us-west-2.amazonaws.com/data/all_transactions.json';
    const senateUrl =
      'https://senate-stock-watcher-data.s3-us-west-2.amazonaws.com/aggregate/all_transactions.json';

    const [houseRes, senateRes] = await Promise.allSettled([
      fetchJsonWithTimeout<PublicStockWatcherHouseItem[]>(
        houseUrl,
        { 'User-Agent': 'MeridianResearchPlatform/1.0' },
        this.fetchImpl,
        Math.min(this.timeoutMs, 5000),
      ),
      fetchJsonWithTimeout<PublicStockWatcherSenateItem[]>(
        senateUrl,
        { 'User-Agent': 'MeridianResearchPlatform/1.0' },
        this.fetchImpl,
        Math.min(this.timeoutMs, 5000),
      ),
    ]);

    const trades: CongressTrade[] = [];

    if (houseRes.status === 'fulfilled' && Array.isArray(houseRes.value)) {
      // Public archive lists historical items; filter to recent items & valid Top 100 symbols
      for (const item of houseRes.value.slice(0, 1500)) {
        const ticker = normalizeCongressSymbol(item.ticker);
        if (!ticker || !VALID_TOP100_SYMBOLS.has(ticker)) {
          continue;
        }
        if (symbol && ticker !== symbol) {
          continue;
        }
        const politician = (item.representative ?? '').trim();
        const tradeDate = normalizeDateIso(item.transaction_date);
        const disclosureDate =
          normalizeDateIso(item.disclosure_date) ?? tradeDate;
        if (!politician || !tradeDate || !disclosureDate) {
          continue;
        }
        const transactionType = normalizeCongressTransactionType(item.type);
        const { amountRange, amountMinUsd, amountMaxUsd } =
          parseStockActAmountRange(item.amount);
        const stateMatch = item.district?.match(/^([A-Z]{2})/);

        trades.push({
          id: makeCongressTradeId(
            'House',
            politician,
            ticker,
            tradeDate,
            transactionType,
            amountMinUsd,
          ),
          politician,
          chamber: 'House',
          party: normalizeParty(item.party),
          state: item.state?.trim() || stateMatch?.[1],
          symbol: ticker,
          assetDescription: item.asset_description?.trim() || undefined,
          transactionType,
          amountRange,
          amountMinUsd,
          amountMaxUsd,
          tradeDate,
          disclosureDate,
          sourceUrl:
            item.ptr_link?.trim() ||
            'https://disclosures-clerk.house.gov/FinancialDisclosure',
        });
      }
    }

    if (senateRes.status === 'fulfilled' && Array.isArray(senateRes.value)) {
      for (const item of senateRes.value.slice(0, 1500)) {
        const ticker = normalizeCongressSymbol(item.ticker);
        if (!ticker || !VALID_TOP100_SYMBOLS.has(ticker)) {
          continue;
        }
        if (symbol && ticker !== symbol) {
          continue;
        }
        const politician = (
          item.senator ??
          [item.first_name, item.last_name].filter(Boolean).join(' ')
        ).trim();
        const tradeDate = normalizeDateIso(item.transaction_date);
        const disclosureDate =
          normalizeDateIso(item.disclosure_date) ?? tradeDate;
        if (!politician || !tradeDate || !disclosureDate) {
          continue;
        }
        const transactionType = normalizeCongressTransactionType(item.type);
        const { amountRange, amountMinUsd, amountMaxUsd } =
          parseStockActAmountRange(item.amount);

        trades.push({
          id: makeCongressTradeId(
            'Senate',
            politician,
            ticker,
            tradeDate,
            transactionType,
            amountMinUsd,
          ),
          politician,
          chamber: 'Senate',
          party: normalizeParty(item.party),
          state: item.state?.trim() || undefined,
          symbol: ticker,
          assetDescription: item.asset_description?.trim() || undefined,
          transactionType,
          amountRange,
          amountMinUsd,
          amountMaxUsd,
          tradeDate,
          disclosureDate,
          sourceUrl:
            item.ptr_link?.trim() || 'https://efdsearch.senate.gov/search/',
        });
      }
    }

    return trades
      .sort((a, b) => b.disclosureDate.localeCompare(a.disclosureDate))
      .slice(0, limit);
  }
}

export function createCongressAdapter(
  options?: CongressAdapterOptions,
): CongressAdapter {
  return new CongressAdapter(options);
}

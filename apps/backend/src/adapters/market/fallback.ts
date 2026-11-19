import {
  easternWallClockToDate,
  getEasternTimeParts,
  isTradingDay,
  type CompanyProfile,
  type OhlcvBar,
} from '@meridian/shared';
import type { MarketDataAdapter, RawQuote } from './types.js';

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createPrng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function boxMullerNormal(rand: () => number): number {
  const u1 = Math.max(1e-9, rand());
  const u2 = rand();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function getSectorVolatility(profile: CompanyProfile): {
  annualVol: number;
  annualDrift: number;
} {
  if (profile.isBenchmark) {
    return { annualVol: 0.16, annualDrift: 0.11 };
  }
  switch (profile.sector) {
    case 'Information Technology':
      return { annualVol: 0.31, annualDrift: 0.18 };
    case 'Communication Services':
      return { annualVol: 0.28, annualDrift: 0.14 };
    case 'Consumer Discretionary':
      return { annualVol: 0.29, annualDrift: 0.13 };
    case 'Consumer Staples':
      return { annualVol: 0.16, annualDrift: 0.08 };
    case 'Utilities':
      return { annualVol: 0.17, annualDrift: 0.07 };
    case 'Health Care':
      return { annualVol: 0.21, annualDrift: 0.1 };
    case 'Financials':
      return { annualVol: 0.22, annualDrift: 0.11 };
    case 'Energy':
      return { annualVol: 0.27, annualDrift: 0.09 };
    default:
      return { annualVol: 0.22, annualDrift: 0.1 };
  }
}

function formatDateYmd(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function collectTradingDays(
  minCount: number,
  asOfDate: Date = new Date(),
): Array<{ year: number; month: number; day: number; dateStr: string }> {
  const et = getEasternTimeParts(asOfDate);
  let cursor = new Date(Date.UTC(et.year, et.month - 1, et.day));
  const collected: Array<{
    year: number;
    month: number;
    day: number;
    dateStr: string;
  }> = [];

  // Walk backward until we collect `minCount` NYSE trading days
  let safety = 0;
  while (collected.length < minCount && safety < minCount * 3) {
    const y = cursor.getUTCFullYear();
    const m = cursor.getUTCMonth() + 1;
    const d = cursor.getUTCDate();
    if (isTradingDay(y, m, d)) {
      collected.push({
        year: y,
        month: m,
        day: d,
        dateStr: formatDateYmd(y, m, d),
      });
    }
    cursor = new Date(cursor.getTime() - 86_400_000);
    safety += 1;
  }

  collected.reverse();
  return collected;
}

function roundPrice(val: number): number {
  if (val >= 100) return Math.round(val * 100) / 100;
  return Math.round(val * 1000) / 1000;
}

export function generateHistoricalDailyBars(
  profile: CompanyProfile,
  years = 5,
  asOfDate: Date = new Date(),
): OhlcvBar[] {
  // 252 trading days/year + buffer to ensure >= 1300 bars for 5Y
  const targetBars = Math.max(1310, Math.ceil(years * 256) + 30);
  const tradingDays = collectTradingDays(targetBars, asOfDate);
  const rand = createPrng(hashSeed(`daily:${profile.symbol}`));
  const { annualVol, annualDrift } = getSectorVolatility(profile);

  const dailyVol = annualVol / Math.sqrt(252);
  const dailyDrift = annualDrift / 252;

  // Build synthetic normalized path backward/forward, with realistic drawdown regimes
  const rawCloses: number[] = new Array(tradingDays.length);
  rawCloses[0] = 100;

  // Two seeded multi-week pullback windows for realistic chart drawdowns
  const dd1Start = Math.floor(tradingDays.length * 0.28);
  const dd1End = dd1Start + 75;
  const dd2Start = Math.floor(tradingDays.length * 0.72);
  const dd2End = dd2Start + 42;

  for (let i = 1; i < tradingDays.length; i++) {
    let regimeBias = 0;
    if (i >= dd1Start && i <= dd1End) {
      regimeBias = -dailyVol * 0.35;
    } else if (i >= dd2Start && i <= dd2End) {
      regimeBias = -dailyVol * 0.25;
    }
    const z = boxMullerNormal(rand);
    const logRet =
      dailyDrift - 0.5 * dailyVol * dailyVol + regimeBias + dailyVol * z;
    rawCloses[i] = Math.max(1, rawCloses[i - 1] * Math.exp(logRet));
  }

  // Rescale series so the final bar close aligns cleanly with baselinePrice
  const scale = profile.baselinePrice / rawCloses[rawCloses.length - 1];
  const baseAvgVol = profile.isBenchmark
    ? 3_800_000_000
    : Math.max(
        1_200_000,
        Math.round(
          ((profile.marketCapBillions * 1e9) /
            Math.max(1, profile.baselinePrice)) *
            0.0085,
        ),
      );

  const bars: OhlcvBar[] = [];
  for (let i = 0; i < tradingDays.length; i++) {
    const day = tradingDays[i];
    const close = roundPrice(Math.max(0.5, rawCloses[i] * scale));
    const prevClose =
      i === 0
        ? close * (1 + (rand() - 0.5) * 0.01)
        : bars[i - 1].close;

    const overnightGap = (rand() - 0.5) * dailyVol * 0.45;
    const open = roundPrice(Math.max(0.5, prevClose * (1 + overnightGap)));
    const intraSpread = Math.abs(boxMullerNormal(rand)) * dailyVol * 0.7 + 0.002;
    const high = roundPrice(Math.max(open, close) * (1 + intraSpread * 0.55));
    const low = roundPrice(
      Math.max(0.25, Math.min(open, close) * (1 - intraSpread * 0.55)),
    );
    const volMultiplier = 0.65 + rand() * 0.9 + (Math.abs(close - open) / Math.max(1, open)) * 12;
    const volume = Math.round(baseAvgVol * volMultiplier);

    const ts = easternWallClockToDate(
      day.year,
      day.month,
      day.day,
      16,
      0,
      0,
    ).getTime();

    bars.push({
      date: day.dateStr,
      timestamp: ts,
      open,
      high,
      low,
      close,
      volume,
    });
  }

  return bars;
}

export function generateIntradayBars(
  profile: CompanyProfile,
  range: '1D' | '5D',
  anchorPrice?: number,
  asOfDate: Date = new Date(),
): OhlcvBar[] {
  const daysNeeded = range === '1D' ? 1 : 5;
  const intervalMin = range === '1D' ? 5 : 15;
  const tradingDays = collectTradingDays(daysNeeded, asOfDate);
  const rand = createPrng(
    hashSeed(`intraday:${profile.symbol}:${range}:${tradingDays[0]?.dateStr ?? ''}`),
  );
  const { annualVol } = getSectorVolatility(profile);
  const stepVol = (annualVol / Math.sqrt(252)) / Math.sqrt((6.5 * 60) / intervalMin);

  const slots: Array<{ ts: number; dateLabel: string }> = [];
  for (const day of tradingDays) {
    // 09:30 to 16:00 ET = 390 minutes
    for (let min = 9 * 60 + 30; min < 16 * 60; min += intervalMin) {
      const hour = Math.floor(min / 60);
      const minute = min % 60;
      const dt = easternWallClockToDate(
        day.year,
        day.month,
        day.day,
        hour,
        minute,
        0,
      );
      slots.push({
        ts: dt.getTime(),
        dateLabel: dt.toISOString(),
      });
    }
  }

  const targetEnd = anchorPrice ?? profile.baselinePrice;
  const raw: number[] = new Array(slots.length);
  raw[0] = 100;
  for (let i = 1; i < slots.length; i++) {
    const z = boxMullerNormal(rand);
    raw[i] = Math.max(1, raw[i - 1] * Math.exp(stepVol * z));
  }
  const scale = targetEnd / raw[raw.length - 1];
  const baseSlotVol = Math.max(
    10_000,
    Math.round(
      ((profile.marketCapBillions || 50) * 1e6) /
        Math.max(1, targetEnd) /
        (390 / intervalMin),
    ),
  );

  const bars: OhlcvBar[] = [];
  for (let i = 0; i < slots.length; i++) {
    const close = roundPrice(Math.max(0.5, raw[i] * scale));
    const prev = i === 0 ? close : bars[i - 1].close;
    const open = prev;
    const wiggle = Math.max(0.0005, stepVol * (0.4 + rand() * 0.7));
    const high = roundPrice(Math.max(open, close) * (1 + wiggle));
    const low = roundPrice(Math.max(0.25, Math.min(open, close) * (1 - wiggle)));
    const volume = Math.round(baseSlotVol * (0.5 + rand() * 1.4));

    bars.push({
      date: slots[i].dateLabel,
      timestamp: slots[i].ts,
      open,
      high,
      low,
      close,
      volume,
    });
  }

  return bars;
}

export function generateFallbackQuote(
  profile: CompanyProfile,
  now: Date = new Date(),
): RawQuote {
  const bucket = Math.floor(now.getTime() / 60_000);
  const daySeed = hashSeed(
    `day:${profile.symbol}:${now.toISOString().slice(0, 10)}`,
  );
  const tickSeed = hashSeed(`tick:${profile.symbol}:${bucket}`);
  const dayRand = createPrng(daySeed);
  const tickRand = createPrng(tickSeed);

  const { annualVol } = getSectorVolatility(profile);
  const dailyVol = annualVol / Math.sqrt(252);

  // Previous close anchors near baselinePrice
  const prevCloseOffset = (dayRand() - 0.5) * dailyVol * 0.8;
  const previousCloseUsd = roundPrice(
    Math.max(1, profile.baselinePrice * (1 - prevCloseOffset)),
  );
  const dayDrift = (dayRand() - 0.46) * dailyVol * 1.45;
  const microTick = (tickRand() - 0.5) * 0.0035;

  const priceUsd = roundPrice(
    Math.max(1, previousCloseUsd * (1 + dayDrift + microTick)),
  );
  const changeUsd = roundPrice(priceUsd - previousCloseUsd);
  const changePct =
    previousCloseUsd > 0
      ? Math.round((changeUsd / previousCloseUsd) * 10_000) / 100
      : 0;

  const openUsd = roundPrice(
    previousCloseUsd * (1 + (dayRand() - 0.5) * dailyVol * 0.4),
  );
  const highUsd = roundPrice(
    Math.max(openUsd, priceUsd, previousCloseUsd) * (1 + 0.003 + dayRand() * 0.008),
  );
  const lowUsd = roundPrice(
    Math.max(
      0.5,
      Math.min(openUsd, priceUsd, previousCloseUsd) * (1 - 0.003 - dayRand() * 0.008),
    ),
  );

  const avgVolume = profile.isBenchmark
    ? 3_850_000_000
    : Math.max(
        1_200_000,
        Math.round(
          ((profile.marketCapBillions * 1e9) /
            Math.max(1, profile.baselinePrice)) *
            0.0085,
        ),
      );
  const volume = Math.round(avgVolume * (0.72 + dayRand() * 0.65));

  return {
    symbol: profile.symbol,
    priceUsd,
    changeUsd,
    changePct,
    previousCloseUsd,
    openUsd,
    highUsd,
    lowUsd,
    volume,
    avgVolume,
    updatedAt: now.toISOString(),
    isStale: true,
    isDelayed: true,
    source: 'fallback (delayed)',
  };
}

export function createFallbackMarketAdapter(): MarketDataAdapter {
  return {
    name: 'fallback',
    async fetchQuotes(profiles: readonly CompanyProfile[]): Promise<RawQuote[]> {
      const now = new Date();
      return profiles.map((p) => generateFallbackQuote(p, now));
    },
    async fetchDailyHistory(
      profile: CompanyProfile,
      years = 5,
    ): Promise<OhlcvBar[]> {
      return generateHistoricalDailyBars(profile, years);
    },
    async fetchIntradayHistory(
      profile: CompanyProfile,
      range: '1D' | '5D',
    ): Promise<OhlcvBar[]> {
      return generateIntradayBars(profile, range);
    },
  };
}

import {
  calcSma,
  calcVolatility,
  convertUsdToCad,
  type NewsArticle,
  type NewsCluster,
  type OhlcvBar,
  type Quote,
  type SentimentLabel,
  type SentimentResponse,
  type CatalystMarker,
  type ShortTermPoint,
  type ShortTermTrajectory,
} from '@meridian/shared';

export interface ShortTermInput {
  symbol: string;
  currentPriceUsd: number;
  fxRate: number;
  bars: readonly OhlcvBar[];
  quote?: Quote | null;
  newsClusters: readonly NewsCluster[];
  sentiment?: SentimentResponse | null;
  horizonDays?: number;
  now?: Date;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function truncateLabel(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) {
    return clean;
  }
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

function computeDailyVolatility(closes: readonly number[]): number {
  if (closes.length < 3) {
    return 0.018;
  }

  const recent20 = closes.slice(-21);
  const recent60 = closes.slice(-61);

  const ann20 = calcVolatility(recent20) / 100;
  const ann60 = calcVolatility(recent60) / 100;

  const daily20 = ann20 > 0 ? ann20 / Math.sqrt(252) : 0;
  const daily60 = ann60 > 0 ? ann60 / Math.sqrt(252) : 0;

  let blended = 0.018;
  if (daily20 > 0 && daily60 > 0) {
    blended = 0.7 * daily20 + 0.3 * daily60;
  } else if (daily20 > 0) {
    blended = daily20;
  } else if (daily60 > 0) {
    blended = daily60;
  }

  return clamp(blended, 0.006, 0.075);
}

function computeMomentumComponent(
  closes: readonly number[],
  currentPriceUsd: number,
  sigmaDaily: number,
  quote?: Quote | null,
): { component: number; ret5dPct: number } {
  const series = closes.length > 0 ? [...closes] : [currentPriceUsd];
  if (
    series.length > 0 &&
    Math.abs(series[series.length - 1] - currentPriceUsd) / Math.max(currentPriceUsd, 1e-6) > 0.0001
  ) {
    series.push(currentPriceUsd);
  }

  const latest = series[series.length - 1] || currentPriceUsd;
  const idx5 = Math.max(0, series.length - 6);
  const idx20 = Math.max(0, series.length - 21);

  const base5 = series[idx5] > 0 ? series[idx5] : latest;
  const base20 = series[idx20] > 0 ? series[idx20] : latest;

  const ret5 = base5 > 0 ? (latest - base5) / base5 : 0;
  const ret20 = base20 > 0 ? (latest - base20) / base20 : 0;

  const sma5Arr = calcSma(series, 5);
  const sma20Arr = calcSma(series, 20);
  const lastSma5 = sma5Arr[sma5Arr.length - 1];
  const lastSma20 = sma20Arr[sma20Arr.length - 1];

  const maSpread =
    lastSma5 !== null && lastSma20 !== null && lastSma20 > 0
      ? (lastSma5 - lastSma20) / lastSma20
      : 0;

  const intradayRet =
    quote && Number.isFinite(quote.changePct) ? quote.changePct / 100 : 0;

  const rawMomentum =
    0.45 * ret5 + 0.25 * ret20 + 0.2 * maSpread + 0.1 * intradayRet;
  const fiveDayNoise = Math.max(sigmaDaily * Math.sqrt(5), 0.012);
  const zScore = rawMomentum / fiveDayNoise;

  return {
    component: clamp(Math.tanh(zScore * 0.85), -1, 1),
    ret5dPct: ret5 * 100,
  };
}

function computeRelativeVolume(
  bars: readonly OhlcvBar[],
  quote?: Quote | null,
): number {
  const lastBar = bars.length > 0 ? bars[bars.length - 1] : undefined;
  const latestVolume =
    quote && Number.isFinite(quote.volume) && quote.volume > 0
      ? quote.volume
      : lastBar && Number.isFinite(lastBar.volume) && lastBar.volume > 0
        ? lastBar.volume
        : 0;

  let avgVolume =
    quote && quote.avgVolume && Number.isFinite(quote.avgVolume) && quote.avgVolume > 0
      ? quote.avgVolume
      : 0;

  if (avgVolume <= 0 && bars.length > 1) {
    const window = bars.slice(-21, -1).filter((b) => Number.isFinite(b.volume) && b.volume > 0);
    if (window.length > 0) {
      avgVolume =
        window.reduce((sum, item) => sum + item.volume, 0) / window.length;
    }
  }

  if (latestVolume <= 0 || avgVolume <= 0) {
    return 1;
  }

  return clamp(latestVolume / avgVolume, 0.4, 3.0);
}

function computeSentimentSignals(
  newsClusters: readonly NewsCluster[],
  sentiment: SentimentResponse | null | undefined,
  nowMs: number,
): {
  component: number;
  newsScore: number;
  hasSignal: boolean;
} {
  let weightedSum = 0;
  let totalWeight = 0;

  const recentScores: number[] = [];
  const olderScores: number[] = [];

  for (const cluster of newsClusters) {
    const publishedMs = Date.parse(cluster.latestPublishedAt);
    const ageHours = Number.isFinite(publishedMs)
      ? Math.max(0, (nowMs - publishedMs) / 3_600_000)
      : 24;
    const confidence = Number.isFinite(cluster.sentimentConfidence)
      ? clamp(cluster.sentimentConfidence, 0.25, 1)
      : 0.6;
    const weight = Math.exp(-ageHours / 48) * confidence;

    if (Number.isFinite(cluster.sentimentScore)) {
      weightedSum += cluster.sentimentScore * weight;
      totalWeight += weight;
      if (ageHours <= 24) {
        recentScores.push(cluster.sentimentScore);
      } else if (ageHours <= 168) {
        olderScores.push(cluster.sentimentScore);
      }
    }
  }

  const newsScore = totalWeight > 0 ? clamp(weightedSum / totalWeight, -1, 1) : 0;

  let newsDelta = 0;
  if (recentScores.length > 0 && olderScores.length > 0) {
    const recentMean =
      recentScores.reduce((acc, v) => acc + v, 0) / recentScores.length;
    const olderMean =
      olderScores.reduce((acc, v) => acc + v, 0) / olderScores.length;
    newsDelta = clamp(recentMean - olderMean, -1, 1);
  }

  let timelineDelta = 0;
  if (sentiment?.timeline && sentiment.timeline.length >= 2) {
    const tl = sentiment.timeline;
    const latestScore = tl[tl.length - 1]?.sentimentScore ?? 0;
    const prevPoints = tl.slice(0, -1);
    const prevMean =
      prevPoints.reduce((acc, pt) => acc + pt.sentimentScore, 0) /
      prevPoints.length;
    timelineDelta = clamp(latestScore - prevMean, -1, 1);
  }

  let reactionDelta = 0;
  if (sentiment?.eventReactions && sentiment.eventReactions.length > 0) {
    const latestReaction = sentiment.eventReactions[0];
    if (latestReaction && Number.isFinite(latestReaction.sentimentSwing)) {
      reactionDelta = clamp(latestReaction.sentimentSwing * 0.5, -1, 1);
    }
  }

  const overallSent =
    sentiment && Number.isFinite(sentiment.overallScore)
      ? clamp(sentiment.overallScore, -1, 1)
      : newsScore;

  const combinedDelta = clamp(
    0.5 * newsDelta + 0.35 * timelineDelta + 0.15 * reactionDelta,
    -1,
    1,
  );

  const hasSignal = newsClusters.length > 0 || Boolean(sentiment);
  const component = hasSignal
    ? clamp(0.5 * newsScore + 0.35 * overallSent + 0.15 * combinedDelta, -1, 1)
    : 0;

  return {
    component,
    newsScore: totalWeight > 0 ? newsScore : overallSent,
    hasSignal,
  };
}

function buildForwardSessionTimestamps(
  anchor: Date,
  stepCount: number,
): Date[] {
  const timestamps: Date[] = [new Date(anchor.getTime())];
  let cursor = new Date(anchor.getTime());

  const moveToNextWeekday = (d: Date): void => {
    d.setUTCDate(d.getUTCDate() + 1);
    while (d.getUTCDay() === 0 || d.getUTCDay() === 6) {
      d.setUTCDate(d.getUTCDate() + 1);
    }
  };

  for (let s = 1; s <= stepCount; s++) {
    const candidate = new Date(cursor.getTime());
    const day = candidate.getUTCDay();
    if (day === 0 || day === 6) {
      moveToNextWeekday(candidate);
      candidate.setUTCHours(15, 30, 0, 0);
    } else if (candidate.getUTCHours() < 18) {
      candidate.setUTCHours(20, 30, 0, 0);
    } else {
      moveToNextWeekday(candidate);
      candidate.setUTCHours(15, 30, 0, 0);
    }
    if (candidate.getTime() <= cursor.getTime()) {
      moveToNextWeekday(candidate);
      candidate.setUTCHours(15, 30, 0, 0);
    }
    cursor = candidate;
    timestamps.push(cursor);
  }

  return timestamps;
}

function formatForwardLabel(tradingDaysOffset: number): string {
  if (tradingDaysOffset === 0) {
    return 'Now';
  }
  const whole = Math.floor(tradingDaysOffset);
  const isHalf = Math.abs(tradingDaysOffset - whole - 0.5) < 1e-6;
  if (whole === 0 && isHalf) {
    return '+4h';
  }
  if (isHalf) {
    return `D${whole} +4h`;
  }
  return `Day ${whole}`;
}

function buildCatalysts(
  newsClusters: readonly NewsCluster[],
  nowMs: number,
  maxCount = 6,
): CatalystMarker[] {
  const seenArticleIds = new Set<string>();
  const candidates: Array<{ article: NewsArticle; rankScore: number }> = [];

  for (const cluster of newsClusters) {
    const primary = cluster.representativeArticle;
    const pool = primary ? [primary, ...cluster.articles] : cluster.articles;

    for (const article of pool) {
      if (!article || !article.id || seenArticleIds.has(article.id)) {
        continue;
      }
      seenArticleIds.add(article.id);
      const publishedMs = Date.parse(article.publishedAt);
      const ageHours = Number.isFinite(publishedMs)
        ? Math.max(0, (nowMs - publishedMs) / 3_600_000)
        : 48;
      const recency = Math.exp(-ageHours / 72);
      const magnitude = 0.45 + Math.abs(article.sentimentScore || 0);
      candidates.push({
        article,
        rankScore: recency * magnitude,
      });
      // Prefer one representative article per cluster unless clusters are scarce
      break;
    }
  }

  candidates.sort((a, b) => b.rankScore - a.rankScore);

  return candidates.slice(0, maxCount).map(({ article }) => ({
    id: `cat-${article.id}`,
    date: article.publishedAt,
    label: truncateLabel(article.title, 48),
    impactTag: article.impactTag,
    sentiment: article.sentiment,
    sentimentScore: round3(article.sentimentScore),
    articleId: article.id,
    articleTitle: article.title,
    articleUrl: article.url,
  }));
}

/**
 * Builds a forward-looking 5-trading-day trajectory combining recent price momentum,
 * realized volatility, relative volume, and news/social sentiment delta, linked to
 * real news catalyst markers.
 */
export function buildShortTermTrajectory(
  input: ShortTermInput,
): ShortTermTrajectory {
  const horizonDays = input.horizonDays ?? 5;
  const now = input.now ?? new Date();
  const nowMs = now.getTime();
  const fxRate =
    Number.isFinite(input.fxRate) && input.fxRate > 0 ? input.fxRate : 1.385;

  const validBars = [...input.bars]
    .filter((b) => Number.isFinite(b.close) && b.close > 0)
    .sort((a, b) => a.timestamp - b.timestamp);

  const currentPriceUsd =
    Number.isFinite(input.currentPriceUsd) && input.currentPriceUsd > 0
      ? input.currentPriceUsd
      : validBars.length > 0
        ? validBars[validBars.length - 1].close
        : 100;

  const closes = validBars.map((b) => b.close);
  const sigmaDaily = computeDailyVolatility(closes);
  const { component: momComponent, ret5dPct } = computeMomentumComponent(
    closes,
    currentPriceUsd,
    sigmaDaily,
    input.quote,
  );
  const relativeVolume = computeRelativeVolume(validBars, input.quote);
  const volumeConviction = clamp(0.82 + 0.18 * relativeVolume, 0.85, 1.32);

  const sentimentSignals = computeSentimentSignals(
    input.newsClusters,
    input.sentiment,
    nowMs,
  );

  const rawComposite = sentimentSignals.hasSignal
    ? 0.45 * momComponent + 0.55 * sentimentSignals.component
    : momComponent;

  const compositeScore = clamp(
    rawComposite * Math.min(volumeConviction, 1.25),
    -1,
    1,
  );

  const fiveDayVolPct = sigmaDaily * Math.sqrt(horizonDays) * 100;
  const expectedMovePct = round2(
    clamp(compositeScore * fiveDayVolPct * 0.72, -15, 15),
  );

  let direction: SentimentLabel = 'neutral';
  if (compositeScore >= 0.1 || expectedMovePct >= 0.4) {
    direction = 'bullish';
  } else if (compositeScore <= -0.1 || expectedMovePct <= -0.4) {
    direction = 'bearish';
  }

  const points: ShortTermPoint[] = [];
  const todayUtcDate = now.toISOString().slice(0, 10);

  // Include up to 3 trailing historical anchor points so catalyst markers align smoothly
  const trailingBars = validBars
    .filter((b) => b.date < todayUtcDate)
    .slice(-3);

  for (const bar of trailingBars) {
    const priceUsd = round2(bar.close);
    const priceCad = round2(convertUsdToCad(priceUsd, fxRate));
    const tsIso = Number.isFinite(bar.timestamp)
      ? new Date(bar.timestamp).toISOString()
      : `${bar.date}T21:00:00.000Z`;
    points.push({
      timestamp: tsIso,
      label: bar.date.slice(5),
      isHistorical: true,
      projectedPriceUsd: priceUsd,
      projectedPriceCad: priceCad,
      lowerBandUsd: priceUsd,
      upperBandUsd: priceUsd,
      lowerBandCad: priceCad,
      upperBandCad: priceCad,
      confidence: 1,
    });
  }

  // Current anchor + half-day steps across next `horizonDays` trading days
  const stepCount = horizonDays * 2;
  const sessionTimestamps = buildForwardSessionTimestamps(now, stepCount);
  for (let s = 0; s <= stepCount; s++) {
    const tDays = s * 0.5;
    const pointDate = sessionTimestamps[s];

    const progress =
      tDays === 0
        ? 0
        : 0.65 * (tDays / horizonDays) +
          0.35 * Math.sqrt(tDays / horizonDays);

    const projectedPriceUsd = round2(
      Math.max(
        0.01,
        currentPriceUsd * (1 + (expectedMovePct / 100) * progress),
      ),
    );

    // 80% confidence cone (~1.2816 sigma * sqrt(t))
    const halfLogBand = tDays === 0 ? 0 : 1.2816 * sigmaDaily * Math.sqrt(tDays);
    const lowerBandUsd = round2(
      Math.max(
        0.01,
        Math.min(projectedPriceUsd, projectedPriceUsd * Math.exp(-halfLogBand)),
      ),
    );
    const upperBandUsd = round2(
      Math.max(projectedPriceUsd, projectedPriceUsd * Math.exp(halfLogBand)),
    );

    const projectedPriceCad = round2(
      convertUsdToCad(projectedPriceUsd, fxRate),
    );
    const lowerBandCad = round2(
      Math.min(projectedPriceCad, convertUsdToCad(lowerBandUsd, fxRate)),
    );
    const upperBandCad = round2(
      Math.max(projectedPriceCad, convertUsdToCad(upperBandUsd, fxRate)),
    );

    const confidence = round2(
      clamp(
        0.92 -
          0.3 * (tDays / horizonDays) -
          (sigmaDaily > 0.03 ? 0.04 : 0),
        0.42,
        0.92,
      ),
    );

    points.push({
      timestamp: pointDate.toISOString(),
      label: formatForwardLabel(tDays),
      isHistorical: false,
      projectedPriceUsd,
      projectedPriceCad,
      lowerBandUsd,
      upperBandUsd,
      lowerBandCad,
      upperBandCad,
      confidence,
    });
  }

  const catalysts = buildCatalysts(input.newsClusters, nowMs);

  const signedMove = `${expectedMovePct >= 0 ? '+' : ''}${expectedMovePct.toFixed(2)}%`;
  const signedRet5 = `${ret5dPct >= 0 ? '+' : ''}${ret5dPct.toFixed(2)}%`;
  const signedSent = `${sentimentSignals.newsScore >= 0 ? '+' : ''}${sentimentSignals.newsScore.toFixed(2)}`;
  const bandHalfPct = round2(1.2816 * sigmaDaily * Math.sqrt(horizonDays) * 100);

  const driversSummary =
    `${horizonDays}D model estimates ${signedMove} (${direction}, ±${bandHalfPct.toFixed(1)}% 80% band) driven by ` +
    `5D momentum (${signedRet5}), ${relativeVolume.toFixed(2)}x relative volume, ` +
    `and sentiment (${signedSent} across ${catalysts.length} catalyst${catalysts.length === 1 ? '' : 's'}).`;

  return {
    symbol: input.symbol,
    horizonDays,
    direction,
    momentumScore: round3(compositeScore),
    expectedMovePct,
    driversSummary,
    points,
    catalysts,
  };
}

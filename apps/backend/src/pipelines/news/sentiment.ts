import type {
  EventReaction,
  ImpactTag,
  NewsArticle,
  OhlcvBar,
  SentimentLabel,
  SentimentResponse,
  SentimentTimelinePoint,
  SocialSentimentBreakdown,
} from '@meridian/shared';

export const SENTIMENT_DISCLAIMER =
  'Projections are estimates, not financial advice.';

const PHRASE_LEXICON: ReadonlyArray<{ pattern: RegExp; weight: number }> = [
  { pattern: /\bbeats?\s+(?:q[1-4]\s+)?(?:earnings|eps|revenue|profit|sales)?\s*(?:estimates?|expectations?|consensus|forecasts?)\b/i, weight: 0.85 },
  { pattern: /\btops?\s+(?:q[1-4]\s+)?(?:earnings|eps|revenue|profit|sales)?\s*(?:estimates?|expectations?|consensus)\b/i, weight: 0.8 },
  { pattern: /\braises?\s+(?:full[- ]year\s+)?(?:guidance|outlook|forecast|target)\b/i, weight: 0.85 },
  { pattern: /\bguidance\s+raised\b/i, weight: 0.85 },
  { pattern: /\bstrong\s+buy\b/i, weight: 0.8 },
  { pattern: /\brecord\s+(?:revenue|profit|earnings|sales|backlog|demand|high)\b/i, weight: 0.78 },
  { pattern: /\baccelerating\s+growth\b|\bmargin\s+expansion\b/i, weight: 0.7 },
  { pattern: /\bfda\s+approv(?:es|ed|al)\b/i, weight: 0.82 },
  { pattern: /\bshare\s+buyback\b|\bstock\s+repurchase\b|\bdividend\s+(?:hike|increase|boost)\b/i, weight: 0.62 },
  { pattern: /\bprice\s+target\s+(?:raised|hiked|boosted|lifted)\b/i, weight: 0.65 },
  { pattern: /\bmisses?\s+(?:q[1-4]\s+)?(?:earnings|eps|revenue|profit|sales)?\s*(?:estimates?|expectations?|consensus|forecasts?)\b/i, weight: -0.85 },
  { pattern: /\bfalls?\s+short\s+of\b|\bshort\s+of\s+(?:estimates?|expectations?)\b/i, weight: -0.78 },
  { pattern: /\b(?:cuts?|lowers?|slashes?|trims?)\s+(?:full[- ]year\s+)?(?:guidance|outlook|forecast)\b/i, weight: -0.88 },
  { pattern: /\b(?:antitrust|doj|ftc|sec)\s+(?:lawsuit|probe|investigation|suit|charges|inquiry)\b/i, weight: -0.75 },
  { pattern: /\bprice\s+target\s+(?:cut|lowered|slashed|trimmed)\b/i, weight: -0.65 },
  { pattern: /\bproduction\s+(?:delay|halt|pause)\b|\bsupply\s+chain\s+(?:disruption|bottleneck)\b/i, weight: -0.62 },
  { pattern: /\bdata\s+breach\b|\bsecurity\s+breach\b/i, weight: -0.72 },
  { pattern: /\bnot\s+as\s+bad\s+as\s+feared\b|\bbetter\s+than\s+feared\b/i, weight: 0.45 },
];

const WORD_LEXICON = new Map<string, number>([
  // Bullish
  ['beat', 0.65],
  ['beats', 0.65],
  ['exceed', 0.6],
  ['exceeds', 0.6],
  ['exceeded', 0.6],
  ['outperform', 0.72],
  ['outperforms', 0.72],
  ['outperformed', 0.72],
  ['overweight', 0.62],
  ['upgrade', 0.72],
  ['upgrades', 0.72],
  ['upgraded', 0.72],
  ['surge', 0.75],
  ['surges', 0.75],
  ['surged', 0.75],
  ['surging', 0.72],
  ['soar', 0.78],
  ['soars', 0.78],
  ['soared', 0.78],
  ['skyrocket', 0.85],
  ['skyrockets', 0.85],
  ['rally', 0.68],
  ['rallies', 0.68],
  ['rallied', 0.68],
  ['jump', 0.58],
  ['jumps', 0.58],
  ['jumped', 0.58],
  ['climb', 0.52],
  ['climbs', 0.52],
  ['climbed', 0.52],
  ['gain', 0.48],
  ['gains', 0.48],
  ['gained', 0.48],
  ['bullish', 0.72],
  ['optimistic', 0.55],
  ['strong', 0.5],
  ['robust', 0.55],
  ['resilient', 0.48],
  ['blowout', 0.88],
  ['breakthrough', 0.74],
  ['booming', 0.72],
  ['accelerates', 0.58],
  ['accelerate', 0.58],
  ['accelerating', 0.58],
  ['expands', 0.45],
  ['expansion', 0.45],
  ['rebound', 0.5],
  ['rebounds', 0.5],
  ['upside', 0.56],
  ['momentum', 0.42],
  ['outpaces', 0.62],
  ['profitability', 0.46],
  ['profitable', 0.48],
  ['wins', 0.52],
  ['winning', 0.5],
  ['approval', 0.6],
  ['approved', 0.6],
  ['buyback', 0.52],
  ['milestone', 0.45],
  ['launches', 0.35],
  ['unveils', 0.35],
  ['partnership', 0.4],
  ['boost', 0.55],
  ['boosts', 0.55],
  ['boosted', 0.55],
  ['hikes', 0.52],
  ['lifted', 0.5],

  // Bearish
  ['miss', -0.65],
  ['misses', -0.65],
  ['missed', -0.65],
  ['underperform', -0.72],
  ['underperforms', -0.72],
  ['underweight', -0.62],
  ['downgrade', -0.74],
  ['downgrades', -0.74],
  ['downgraded', -0.74],
  ['plunge', -0.8],
  ['plunges', -0.8],
  ['plunged', -0.8],
  ['plummet', -0.84],
  ['plummets', -0.84],
  ['plummeted', -0.84],
  ['crash', -0.85],
  ['crashes', -0.85],
  ['tumble', -0.75],
  ['tumbles', -0.75],
  ['tumbled', -0.75],
  ['slump', -0.68],
  ['slumps', -0.68],
  ['slumped', -0.68],
  ['drop', -0.55],
  ['drops', -0.55],
  ['dropped', -0.55],
  ['fall', -0.52],
  ['falls', -0.52],
  ['fell', -0.52],
  ['decline', -0.52],
  ['declines', -0.52],
  ['declined', -0.52],
  ['slide', -0.55],
  ['slides', -0.55],
  ['slid', -0.55],
  ['slip', -0.45],
  ['slips', -0.45],
  ['slipped', -0.45],
  ['bearish', -0.72],
  ['weak', -0.55],
  ['weaker', -0.58],
  ['weakness', -0.58],
  ['slowing', -0.5],
  ['slowdown', -0.58],
  ['headwinds', -0.52],
  ['headwind', -0.5],
  ['cuts', -0.5],
  ['cut', -0.48],
  ['trims', -0.46],
  ['slashes', -0.68],
  ['delay', -0.52],
  ['delayed', -0.52],
  ['delays', -0.54],
  ['concern', -0.45],
  ['concerns', -0.48],
  ['worries', -0.5],
  ['risks', -0.38],
  ['pressure', -0.44],
  ['pressured', -0.48],
  ['shortfall', -0.68],
  ['pullback', -0.42],
  ['lawsuit', -0.65],
  ['antitrust', -0.62],
  ['probe', -0.55],
  ['investigation', -0.58],
  ['recall', -0.68],
  ['recalls', -0.68],
  ['fraud', -0.9],
  ['bankruptcy', -0.95],
  ['default', -0.85],
  ['layoffs', -0.56],
  ['warning', -0.64],
  ['warns', -0.62],
  ['disappointing', -0.72],
  ['disappoints', -0.7],
  ['breach', -0.68],
  ['penalty', -0.55],
  ['fine', -0.48],
  ['fined', -0.55],
  ['loss', -0.52],
  ['losses', -0.55],
]);

const NEGATION_TOKENS = new Set([
  'not',
  'no',
  'never',
  'without',
  'fails',
  'failed',
  'failing',
  'unable',
  'neither',
  'nor',
  'hardly',
  'barely',
  "n't",
  'dont',
  "don't",
  'didnt',
  "didn't",
  'wont',
  "won't",
  'cannot',
  "can't",
]);

const INTENSITY_MODIFIERS = new Map<string, number>([
  ['sharply', 1.35],
  ['strongly', 1.3],
  ['significantly', 1.3],
  ['substantially', 1.3],
  ['dramatically', 1.35],
  ['massive', 1.35],
  ['massively', 1.35],
  ['steeply', 1.3],
  ['heavily', 1.25],
  ['decisively', 1.25],
  ['widely', 1.2],
  ['slightly', 0.65],
  ['modestly', 0.7],
  ['marginally', 0.65],
  ['mildly', 0.7],
]);

export function scoreToLabel(score: number): SentimentLabel {
  if (score >= 0.14) return 'bullish';
  if (score <= -0.14) return 'bearish';
  return 'neutral';
}

export function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-1, Math.min(1, value));
}

export function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

export function scoreFinancialSentiment(
  text: string,
  hintedSentiment?: number,
): {
  sentiment: SentimentLabel;
  sentimentScore: number;
  sentimentConfidence: number;
} {
  const clean = text.trim();
  if (!clean) {
    const score = hintedSentiment !== undefined ? clampScore(hintedSentiment) : 0;
    return {
      sentiment: scoreToLabel(score),
      sentimentScore: round4(score),
      sentimentConfidence: hintedSentiment !== undefined ? 0.55 : 0.35,
    };
  }

  let weightedSum = 0;
  let signalCount = 0;
  let positiveSignals = 0;
  let negativeSignals = 0;

  // 1. Check multi-word financial phrases (accounting for explicit negation before phrase)
  for (const phrase of PHRASE_LEXICON) {
    const match = phrase.pattern.exec(clean);
    if (!match) continue;
    const prefix = clean.slice(Math.max(0, match.index - 24), match.index).toLowerCase();
    const negated = /\b(?:not|never|fails?\s+to|failed\s+to|unable\s+to|did\s+not)\s*$/.test(prefix);
    const effective = negated ? -phrase.weight * 0.8 : phrase.weight;
    weightedSum += effective * 1.4;
    signalCount += 1.4;
    if (effective > 0) positiveSignals += 1.4;
    else if (effective < 0) negativeSignals += 1.4;
  }

  // 2. Token-level lexicon with negation & intensity modifiers
  const tokens = clean
    .toLowerCase()
    .replace(/[^a-z0-9'%-]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    const baseWeight = WORD_LEXICON.get(token);
    if (baseWeight === undefined) continue;

    let multiplier = 1;
    let negated = false;

    for (let j = Math.max(0, i - 3); j < i; j++) {
      const prev = tokens[j]!;
      if (NEGATION_TOKENS.has(prev)) {
        negated = true;
      }
      const mod = INTENSITY_MODIFIERS.get(prev);
      if (mod !== undefined) {
        multiplier = mod;
      }
    }

    // Check immediate trailing intensifier ("gains sharply", "falls steeply")
    const next = tokens[i + 1];
    if (next) {
      const nextMod = INTENSITY_MODIFIERS.get(next);
      if (nextMod !== undefined) multiplier = Math.max(multiplier, nextMod);
    }

    let score = baseWeight * multiplier;
    if (negated) {
      score = -score * 0.85;
    }

    weightedSum += score;
    signalCount += 1;
    if (score > 0) positiveSignals += 1;
    else if (score < 0) negativeSignals += 1;
  }

  // Percentage move cues like "+7.4%" or "-12%"
  for (const pctMatch of clean.matchAll(/([+-]\d+(?:\.\d+)?)%/g)) {
    const val = Number(pctMatch[1]);
    if (!Number.isFinite(val) || Math.abs(val) < 1) continue;
    const pctWeight = clampScore(val / 15) * 0.45;
    weightedSum += pctWeight;
    signalCount += 0.6;
    if (pctWeight > 0) positiveSignals += 0.6;
    else negativeSignals += 0.6;
  }

  let rawScore = 0;
  if (signalCount > 0) {
    // Saturating tanh keeps multiple strong signals cleanly inside [-1, 1]
    rawScore = Math.tanh(weightedSum / Math.max(1.5, Math.sqrt(signalCount) * 1.15));
  }

  if (hintedSentiment !== undefined && Number.isFinite(hintedSentiment)) {
    const clampedHint = clampScore(hintedSentiment);
    rawScore = signalCount > 0 ? rawScore * 0.7 + clampedHint * 0.3 : clampedHint;
  }

  const finalScore = round4(clampScore(rawScore));
  const agreement =
    positiveSignals + negativeSignals > 0
      ? Math.abs(positiveSignals - negativeSignals) / (positiveSignals + negativeSignals)
      : 0.4;
  const strength = Math.min(1, signalCount / 4);
  const confidence = round4(
    Math.max(
      0.38,
      Math.min(0.96, 0.42 + strength * 0.32 + agreement * 0.22),
    ),
  );

  return {
    sentiment: scoreToLabel(finalScore),
    sentimentScore: finalScore,
    sentimentConfidence: confidence,
  };
}

export function classifyImpactTag(input: {
  title: string;
  snippet: string;
  source?: string;
  isInvestorNews?: boolean;
  isFiling?: boolean;
  tickers?: string[];
}): ImpactTag {
  const text = `${input.title} ${input.snippet}`.trim();

  if (
    input.isInvestorNews ||
    /\b(?:13f|13d|13g|activist\s+(?:stake|investor|campaign)|hedge\s+fund|fund\s+letter|shareholder\s+letter|pershing\s+square|berkshire\s+hathaway.*stake)\b/i.test(
      text,
    )
  ) {
    return 'Smart Money';
  }

  if (
    /\b(?:q[1-4]\s+(?:earnings|results|profit|revenue|eps)|quarterly\s+(?:earnings|results)|earnings\s+(?:beat|miss|report|call|release)|eps\s+(?:of|beat|miss)|beats?\s+(?:earnings|revenue|estimates)|misses?\s+(?:earnings|revenue|estimates)|net\s+income)\b/i.test(
      text,
    )
  ) {
    return 'Earnings';
  }

  if (
    /\b(?:guidance|outlook|forecast|full-year\s+(?:target|revenue|eps)|raises?\s+(?:guidance|outlook|forecast)|cuts?\s+(?:guidance|outlook|forecast)|reaffirms?\s+guidance)\b/i.test(
      text,
    )
  ) {
    return 'Guidance';
  }

  if (
    /\b(?:upgrade[sd]?|downgrade[sd]?|price\s+target|overweight|underweight|outperform|underperform|equal[- ]weight|initiates?\s+coverage|reiterates?\s+(?:buy|hold|sell)|wall\s+street\s+analyst)\b/i.test(
      text,
    )
  ) {
    return 'Analyst Rating';
  }

  if (
    /\b(?:acquir(?:e|es|ed|ing)|acquisition|merger|merge[sd]?|buyout|takeover|divest(?:iture|s|ed)?|spin-?off|deal\s+talks|antitrust\s+review\s+of\s+deal)\b/i.test(
      text,
    )
  ) {
    return 'M&A';
  }

  if (
    /\b(?:lawsuit|antitrust|doj|ftc|sec\s+(?:probe|investigation|charges|settlement|8-k)|patent\s+(?:dispute|suit|infringement)|class\s+action|settlement|regulator|regulatory|fine[sd]?|injunction|subpoena|probe|recall)\b/i.test(
      text,
    ) ||
    input.isFiling
  ) {
    return 'Legal';
  }

  if (
    /\b(?:launch(?:es|ed)?|unveil(?:s|ed)?|introduc(?:e|es|ed)|new\s+(?:chip|gpu|ai|model|platform|device|feature|service|drug|therapy)|fda\s+approv|clinical\s+trial|keynote|blackwell|iphone|azure|copilot|robotaxi|fsd|llama|gemini)\b/i.test(
      text,
    )
  ) {
    return 'Product';
  }

  if (
    /\b(?:federal\s+reserve|fed\s+rate|interest\s+rates?|inflation|cpi|pce|treasury\s+yields?|gdp|payrolls|jobs\s+report|tariff|tariffs|macro|fomc|powell|s&p\s*500)\b/i.test(
      text,
    )
  ) {
    return 'Macro';
  }

  return (input.tickers?.length ?? 0) > 0 ? 'Product' : 'Macro';
}

export function normalizeBreakdownPcts(score: number): {
  bullishPct: number;
  neutralPct: number;
  bearishPct: number;
} {
  const clamped = clampScore(score);
  let bullish = Math.round(35 + clamped * 40);
  let bearish = Math.round(35 - clamped * 40);
  bullish = Math.max(5, Math.min(88, bullish));
  bearish = Math.max(5, Math.min(88, bearish));
  let neutral = 100 - bullish - bearish;
  if (neutral < 6) {
    const deficit = 6 - neutral;
    if (bullish >= bearish) bullish -= deficit;
    else bearish -= deficit;
    neutral = 100 - bullish - bearish;
  }
  return {
    bullishPct: bullish,
    neutralPct: neutral,
    bearishPct: bearish,
  };
}

export function buildNewsBreakdown(
  articles: readonly NewsArticle[],
  now: Date = new Date(),
): SocialSentimentBreakdown {
  if (articles.length === 0) {
    return {
      source: 'News',
      score: 0,
      label: 'neutral',
      bullishPct: 34,
      neutralPct: 33,
      bearishPct: 33,
      mentionCount: 0,
      updatedAt: now.toISOString(),
    };
  }

  let weightedScore = 0;
  let totalWeight = 0;
  let bullishCount = 0;
  let neutralCount = 0;
  let bearishCount = 0;

  for (const article of articles) {
    const conf = Math.max(0.25, article.sentimentConfidence || 0.5);
    weightedScore += article.sentimentScore * conf;
    totalWeight += conf;
    if (article.sentiment === 'bullish') bullishCount += 1;
    else if (article.sentiment === 'bearish') bearishCount += 1;
    else neutralCount += 1;
  }

  const score = round4(clampScore(totalWeight > 0 ? weightedSumOrZero(weightedScore, totalWeight) : 0));
  const total = articles.length;
  const bullishPct = Math.round((bullishCount / total) * 100);
  const bearishPct = Math.round((bearishCount / total) * 100);
  const neutralPct = Math.max(0, 100 - bullishPct - bearishPct);

  return {
    source: 'News',
    score,
    label: scoreToLabel(score),
    bullishPct,
    neutralPct,
    bearishPct,
    mentionCount: total,
    updatedAt: now.toISOString(),
  };
}

function weightedSumOrZero(num: number, den: number): number {
  return den > 0 ? num / den : 0;
}

function buildDeterministicPriceSeries(
  symbol: string,
  baselinePrice: number,
  days: number,
  now: Date,
): Array<{ date: string; close: number }> {
  let seed = 0;
  for (let i = 0; i < symbol.length; i++) {
    seed = (seed * 31 + symbol.charCodeAt(i)) % 1000003;
  }
  const out: Array<{ date: string; close: number }> = [];
  let price = baselinePrice * 0.965;
  for (let i = days - 1; i >= 0; i--) {
    const dt = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
    const wave = Math.sin((seed + (days - i)) * 0.43) * 0.012 + Math.cos((seed + i) * 0.19) * 0.008;
    const drift = 0.0014;
    price = Math.max(1, price * (1 + drift + wave));
    if (i === 0) {
      price = baselinePrice;
    }
    out.push({
      date: dt.toISOString().slice(0, 10),
      close: Math.round(price * 100) / 100,
    });
  }
  return out;
}

export function computeEventReactions(input: {
  symbol: string;
  articles: readonly NewsArticle[];
  bars: readonly OhlcvBar[];
  baselinePrice: number;
  now?: Date;
}): EventReaction[] {
  const now = input.now ?? new Date();
  const sortedBars = [...input.bars].sort((a, b) => a.date.localeCompare(b.date));
  const majorTags = new Set<ImpactTag>([
    'Earnings',
    'Guidance',
    'Product',
    'Legal',
    'M&A',
    'Analyst Rating',
    'Smart Money',
  ]);

  const sortedArticles = [...input.articles].sort((a, b) =>
    b.publishedAt.localeCompare(a.publishedAt),
  );

  // Pick distinct major-catalyst events (max 4)
  const chosenEvents: NewsArticle[] = [];
  const seenKey = new Set<string>();
  for (const article of sortedArticles) {
    if (!majorTags.has(article.impactTag)) continue;
    const dayKey = `${article.impactTag}:${article.publishedAt.slice(0, 10)}`;
    if (seenKey.has(dayKey)) continue;
    seenKey.add(dayKey);
    chosenEvents.push(article);
    if (chosenEvents.length >= 4) break;
  }

  // Fallback to top article if none matched major tags
  if (chosenEvents.length === 0 && sortedArticles.length > 0) {
    chosenEvents.push(sortedArticles[0]!);
  }

  return chosenEvents.map((eventArticle, idx) => {
    const eventTimeMs = new Date(eventArticle.publishedAt).getTime();
    const eventDate = eventArticle.publishedAt.slice(0, 10);

    // Pre-event articles (7d before up to event time) vs post-event (event time up to +48h)
    const preArticles = sortedArticles.filter((a) => {
      const t = new Date(a.publishedAt).getTime();
      return t < eventTimeMs && t >= eventTimeMs - 7 * 24 * 60 * 60 * 1000;
    });
    const postArticles = sortedArticles.filter((a) => {
      const t = new Date(a.publishedAt).getTime();
      return t >= eventTimeMs && t <= eventTimeMs + 48 * 60 * 60 * 1000;
    });

    const postSentimentScore = round4(
      postArticles.length > 0
        ? postArticles.reduce((acc, a) => acc + a.sentimentScore, 0) / postArticles.length
        : eventArticle.sentimentScore,
    );

    const preSentimentScore = round4(
      preArticles.length > 0
        ? preArticles.reduce((acc, a) => acc + a.sentimentScore, 0) / preArticles.length
        : clampScore(postSentimentScore * 0.35 - (postSentimentScore >= 0 ? 0.08 : -0.08)),
    );

    const sentimentSwing = round4(postSentimentScore - preSentimentScore);

    // Match OHLCV bar before and on/after eventDate
    let priceBeforeUsd = input.baselinePrice;
    let priceAfterUsd = input.baselinePrice;

    if (sortedBars.length >= 2) {
      let beforeBar = sortedBars[0]!;
      let afterBar = sortedBars[sortedBars.length - 1]!;
      for (const bar of sortedBars) {
        if (bar.date < eventDate) {
          beforeBar = bar;
        }
        if (bar.date >= eventDate) {
          afterBar = bar;
          break;
        }
      }
      priceBeforeUsd = beforeBar.close;
      priceAfterUsd = afterBar.close;
    } else {
      // Grounded reaction from baselinePrice + sentiment when OHLCV has not yet backfilled
      const pctMove = clampScore(postSentimentScore * 0.065 + sentimentSwing * 0.03);
      priceAfterUsd = Math.round(input.baselinePrice * 100) / 100;
      priceBeforeUsd =
        Math.round((priceAfterUsd / (1 + pctMove)) * 100) / 100 || input.baselinePrice;
    }

    const priceReactionPct =
      priceBeforeUsd > 0
        ? Math.round(((priceAfterUsd - priceBeforeUsd) / priceBeforeUsd) * 10000) / 100
        : 0;

    const swingSign = sentimentSwing >= 0 ? '+' : '';
    const priceSign = priceReactionPct >= 0 ? '+' : '';
    const eventLabel =
      eventArticle.impactTag === 'Earnings'
        ? `${input.symbol} post-earnings sentiment swing`
        : `${input.symbol} ${eventArticle.impactTag.toLowerCase()} catalyst reaction`;

    return {
      id: `reaction-${input.symbol.toLowerCase()}-${idx + 1}-${eventArticle.id.slice(0, 8)}`,
      symbol: input.symbol,
      eventType: eventArticle.impactTag,
      title: eventLabel,
      eventDate: Number.isNaN(eventTimeMs) ? now.toISOString().slice(0, 10) : eventDate,
      preSentimentScore,
      postSentimentScore,
      sentimentSwing,
      priceBeforeUsd,
      priceAfterUsd,
      priceReactionPct,
      summary: `${eventArticle.title} (${swingSign}${sentimentSwing.toFixed(2)} sentiment swing, ${priceSign}${priceReactionPct.toFixed(2)}% price move).`,
    };
  });
}

export function buildSentimentResponse(input: {
  symbol: string;
  articles: readonly NewsArticle[];
  socialSources: readonly SocialSentimentBreakdown[];
  analystBreakdown?: SocialSentimentBreakdown;
  bars: readonly OhlcvBar[];
  baselinePrice: number;
  fallbackEventReactions?: readonly EventReaction[];
  now?: Date;
}): SentimentResponse {
  const now = input.now ?? new Date();
  const symbol = input.symbol.toUpperCase();
  const newsBreakdown = buildNewsBreakdown(input.articles, now);

  // Build analyst breakdown grounded in news analyst-rating signals + overall score
  const analystArticles = input.articles.filter(
    (a) => a.impactTag === 'Analyst Rating',
  );
  const analystScore = input.analystBreakdown
    ? input.analystBreakdown.score
    : round4(
        clampScore(
          analystArticles.length > 0
            ? analystArticles.reduce((acc, a) => acc + a.sentimentScore, 0) /
                analystArticles.length
            : newsBreakdown.score * 0.75 + 0.12,
        ),
      );

  const analystPcts = normalizeBreakdownPcts(analystScore);
  const analystBreakdown: SocialSentimentBreakdown = input.analystBreakdown ?? {
    source: 'Analyst',
    score: analystScore,
    label: scoreToLabel(analystScore),
    ...analystPcts,
    mentionCount: Math.max(8, analystArticles.length * 4 + 12),
    updatedAt: now.toISOString(),
  };

  const breakdown: SocialSentimentBreakdown[] = [
    newsBreakdown,
    ...input.socialSources,
    analystBreakdown,
  ];

  // Weighted composite score across News (0.35), Reddit (0.20), StockTwits (0.20), Analyst (0.25)
  const sourceWeights: Record<string, number> = {
    News: 0.35,
    Reddit: 0.2,
    StockTwits: 0.2,
    Analyst: 0.25,
  };

  let weightedSum = 0;
  let weightDenom = 0;
  for (const item of breakdown) {
    const w = sourceWeights[item.source] ?? 0.15;
    weightedSum += item.score * w;
    weightDenom += w;
  }

  const overallScore = round4(
    clampScore(weightDenom > 0 ? weightedSum / weightDenom : 0),
  );
  const overallLabel = scoreToLabel(overallScore);

  const cutoff24h = now.getTime() - 24 * 60 * 60 * 1000;
  const recentNewsCount = input.articles.filter(
    (a) => new Date(a.publishedAt).getTime() >= cutoff24h,
  ).length;
  const socialMentions = input.socialSources.reduce(
    (acc, s) => acc + s.mentionCount,
    0,
  );
  const mentionCount24h = recentNewsCount + socialMentions;

  const avgSocialScore =
    input.socialSources.length > 0
      ? input.socialSources.reduce((acc, s) => acc + s.score, 0) /
        input.socialSources.length
      : overallScore;

  // Build 21-day timeline paired with real OHLCV prices (or deterministic price series)
  const sortedBars = [...input.bars].sort((a, b) => a.date.localeCompare(b.date));
  const timelinePrices =
    sortedBars.length >= 14
      ? sortedBars.slice(-21).map((b) => ({ date: b.date, close: b.close }))
      : buildDeterministicPriceSeries(symbol, input.baselinePrice, 21, now);

  const articlesByDay = new Map<string, NewsArticle[]>();
  for (const article of input.articles) {
    const day = article.publishedAt.slice(0, 10);
    const list = articlesByDay.get(day) ?? [];
    list.push(article);
    articlesByDay.set(day, list);
  }

  const timeline: SentimentTimelinePoint[] = timelinePrices.map((pt, idx) => {
    const dayArticles = articlesByDay.get(pt.date) ?? [];
    const dayNewsScore =
      dayArticles.length > 0
        ? dayArticles.reduce((acc, a) => acc + a.sentimentScore, 0) /
          dayArticles.length
        : round4(
            clampScore(
              newsBreakdown.score * (0.7 + 0.3 * Math.sin(idx * 0.45)),
            ),
          );
    const daySocialScore = round4(
      clampScore(avgSocialScore + Math.cos(idx * 0.55) * 0.08),
    );
    const combinedPointScore = round4(
      clampScore(dayNewsScore * 0.55 + daySocialScore * 0.45),
    );

    const mentionVolume =
      dayArticles.length > 0
        ? dayArticles.length * 14 + Math.round(socialMentions / 14)
        : Math.max(5, Math.round(socialMentions / 21));

    return {
      timestamp: `${pt.date}T16:00:00.000Z`,
      date: pt.date,
      sentimentScore: combinedPointScore,
      newsScore: round4(dayNewsScore),
      socialScore: daySocialScore,
      priceUsd: pt.close,
      mentionVolume,
    };
  });

  const computedReactions = computeEventReactions({
    symbol,
    articles: input.articles,
    bars: sortedBars,
    baselinePrice: input.baselinePrice,
    now,
  });

  const eventReactions =
    computedReactions.length >= 2
      ? computedReactions
      : [
          ...computedReactions,
          ...(input.fallbackEventReactions ?? []).filter(
            (fb) => !computedReactions.some((cr) => cr.eventDate === fb.eventDate),
          ),
        ].slice(0, 4);

  const confidence = round4(
    Math.max(
      0.45,
      Math.min(
        0.95,
        0.5 +
          Math.min(0.25, input.articles.length * 0.03) +
          Math.min(0.2, Math.abs(overallScore) * 0.3),
      ),
    ),
  );

  return {
    symbol,
    overallScore,
    overallLabel,
    confidence,
    mentionCount24h,
    breakdown,
    timeline,
    eventReactions,
    disclaimer: SENTIMENT_DISCLAIMER,
    updatedAt: now.toISOString(),
  };
}

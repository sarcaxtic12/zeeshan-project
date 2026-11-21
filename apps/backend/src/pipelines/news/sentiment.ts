import type {
  DataProvenance,
  EventReaction,
  ImpactTag,
  NewsArticle,
  NewsSentimentBreakdown,
  OhlcvBar,
  SentimentLabel,
  SentimentResponse,
  SentimentTimelinePoint,
} from '@meridian/shared';

export const SENTIMENT_DISCLAIMER =
  'Sentiment scores are derived from verified news & filing feeds and are not financial advice.';

const PHRASE_LEXICON: ReadonlyArray<{ pattern: RegExp; weight: number }> = [
  {
    pattern:
      /\bbeats?\s+(?:q[1-4]\s+)?(?:earnings|eps|revenue|profit|sales)?\s*(?:estimates?|expectations?|consensus|forecasts?)\b/i,
    weight: 0.85,
  },
  {
    pattern:
      /\btops?\s+(?:q[1-4]\s+)?(?:earnings|eps|revenue|profit|sales)?\s*(?:estimates?|expectations?|consensus)\b/i,
    weight: 0.8,
  },
  {
    pattern:
      /\braises?\s+(?:full[- ]year\s+)?(?:guidance|outlook|forecast|target)\b/i,
    weight: 0.85,
  },
  { pattern: /\bguidance\s+raised\b/i, weight: 0.85 },
  { pattern: /\bstrong\s+buy\b/i, weight: 0.8 },
  {
    pattern:
      /\brecord\s+(?:revenue|profit|earnings|sales|backlog|demand|high)\b/i,
    weight: 0.78,
  },
  {
    pattern: /\baccelerating\s+growth\b|\bmargin\s+expansion\b/i,
    weight: 0.7,
  },
  { pattern: /\bfda\s+approv(?:es|ed|al)\b/i, weight: 0.82 },
  {
    pattern:
      /\bshare\s+buyback\b|\bstock\s+repurchase\b|\bdividend\s+(?:hike|increase|boost)\b/i,
    weight: 0.62,
  },
  {
    pattern: /\bprice\s+target\s+(?:raised|hiked|boosted|lifted)\b/i,
    weight: 0.65,
  },
  {
    pattern:
      /\bmisses?\s+(?:q[1-4]\s+)?(?:earnings|eps|revenue|profit|sales)?\s*(?:estimates?|expectations?|consensus|forecasts?)\b/i,
    weight: -0.85,
  },
  {
    pattern:
      /\bfalls?\s+short\s+of\b|\bshort\s+of\s+(?:estimates?|expectations?)\b/i,
    weight: -0.78,
  },
  {
    pattern:
      /\b(?:cuts?|lowers?|slashes?|trims?)\s+(?:full[- ]year\s+)?(?:guidance|outlook|forecast)\b/i,
    weight: -0.88,
  },
  {
    pattern:
      /\b(?:antitrust|doj|ftc|sec)\s+(?:lawsuit|probe|investigation|suit|charges|inquiry|subpoena)\b/i,
    weight: -0.75,
  },
  {
    pattern:
      /\b(?:board|governance|internal|ethics)\s+(?:probe|inquiry|investigation|review)\b/i,
    weight: -0.82,
  },
  {
    pattern:
      /\b(?:affair|scandal|misconduct|ousted|indicted|restatement|accounting\s+error)\b/i,
    weight: -0.88,
  },
  {
    pattern: /\bprice\s+target\s+(?:cut|lowered|slashed|trimmed)\b/i,
    weight: -0.65,
  },
  {
    pattern:
      /\bproduction\s+(?:delay|halt|pause)\b|\bsupply\s+chain\s+(?:disruption|bottleneck)\b/i,
    weight: -0.62,
  },
  { pattern: /\bdata\s+breach\b|\bsecurity\s+breach\b|\bcyberattack\b/i, weight: -0.76 },
  {
    pattern: /\bnot\s+as\s+bad\s+as\s+feared\b|\bbetter\s+than\s+feared\b/i,
    weight: 0.45,
  },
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
  ['inquiry', -0.52],
  ['investigation', -0.58],
  ['scandal', -0.82],
  ['affair', -0.78],
  ['misconduct', -0.8],
  ['ousted', -0.78],
  ['resigns', -0.62],
  ['subpoena', -0.72],
  ['restatement', -0.85],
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
    const score =
      hintedSentiment !== undefined ? clampScore(hintedSentiment) : 0;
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

  for (const phrase of PHRASE_LEXICON) {
    const match = phrase.pattern.exec(clean);
    if (!match) continue;
    const prefix = clean
      .slice(Math.max(0, match.index - 24), match.index)
      .toLowerCase();
    const negated =
      /\b(?:not|never|fails?\s+to|failed\s+to|unable\s+to|did\s+not)\s*$/.test(
        prefix,
      );
    const effective = negated ? -phrase.weight * 0.8 : phrase.weight;
    weightedSum += effective * 1.4;
    signalCount += 1.4;
    if (effective > 0) positiveSignals += 1.4;
    else if (effective < 0) negativeSignals += 1.4;
  }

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
    rawScore = Math.tanh(
      weightedSum / Math.max(1.5, Math.sqrt(signalCount) * 1.15),
    );
  }

  if (hintedSentiment !== undefined && Number.isFinite(hintedSentiment)) {
    const clampedHint = clampScore(hintedSentiment);
    rawScore =
      signalCount > 0 ? rawScore * 0.7 + clampedHint * 0.3 : clampedHint;
  }

  const finalScore = round4(clampScore(rawScore));
  const agreement =
    positiveSignals + negativeSignals > 0
      ? Math.abs(positiveSignals - negativeSignals) /
        (positiveSignals + negativeSignals)
      : 0.4;
  const strength = Math.min(1, signalCount / 4);
  const confidence = round4(
    Math.max(0.38, Math.min(0.96, 0.42 + strength * 0.32 + agreement * 0.22)),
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
  matchedExecutives?: string[];
  matchedSupplyChain?: string[];
  matchedRegulatoryMacro?: string[];
}): ImpactTag {
  const text = `${input.title} ${input.snippet}`.trim();

  if (
    /\b(?:affair|scandal|misconduct|resigns?|resignation|ousted|fired|steps?\s+down|board\s+(?:probe|inquiry|review)|governance\s+(?:probe|inquiry|review)|item\s+5\.02)\b/i.test(
      text,
    ) ||
    ((input.matchedExecutives?.length ?? 0) > 0 &&
      /\b(?:ceo|cfo|founder|probe|inquiry|review|investigation|departure|succession)\b/i.test(
        text,
      ))
  ) {
    return 'Executive';
  }

  if (
    input.isInvestorNews ||
    /\b(?:13f|13d|13g|form\s*4|insider\s+(?:buy|buying|cluster)|activist\s+(?:stake|investor|campaign)|hedge\s+fund|fund\s+letter|shareholder\s+letter|pershing\s+square|berkshire\s+hathaway.*stake)\b/i.test(
      text,
    )
  ) {
    return 'Smart Money';
  }

  if (
    /\b(?:q[1-4]\s+(?:earnings|results|profit|revenue|eps)|quarterly\s+(?:earnings|results)|earnings\s+(?:beat|miss|report|call|release)|eps\s+(?:of|beat|miss)|beats?\s+(?:earnings|revenue|estimates)|misses?\s+(?:earnings|revenue|estimates)|net\s+income|item\s+2\.02)\b/i.test(
      text,
    )
  ) {
    return 'Earnings';
  }

  if (
    /\b(?:guidance|outlook|forecast|full-year\s+(?:target|revenue|eps)|raises?\s+(?:guidance|outlook|forecast)|cuts?\s+(?:guidance|outlook|forecast)|reaffirms?\s+guidance|upgrade[sd]?|downgrade[sd]?|price\s+target)\b/i.test(
      text,
    )
  ) {
    return 'Guidance';
  }

  if (
    /\b(?:acquir(?:e|es|ed|ing)|acquisition|merger|merge[sd]?|buyout|takeover|divest(?:iture|s|ed)?|spin-?off|deal\s+talks|item\s+1\.01)\b/i.test(
      text,
    )
  ) {
    return 'M&A';
  }

  if (
    (input.matchedSupplyChain?.length ?? 0) > 0 ||
    /\b(?:tsmc|cowos|asml|euv|sk\s+hynix|hbm3e|hbm4|foxconn|supply\s+chain|foundry|wafer|packaging\s+lines?|fab\s+halt)\b/i.test(
      text,
    )
  ) {
    return 'Supply Chain';
  }

  if (
    /\b(?:export\s+(?:controls?|curbs?|ban)|bis\s+restrictions|fda\s+(?:rejects?|warning|crl|complete\s+response)|nhtsa|eu\s+dma|digital\s+markets\s+act)\b/i.test(
      text,
    )
  ) {
    return 'Regulatory';
  }

  if (
    /\b(?:lawsuit|antitrust|doj|ftc|sec\s+(?:probe|investigation|charges|settlement|8-k|subpoena)|patent\s+(?:dispute|suit|infringement)|class\s+action|settlement|regulator|regulatory|fine[sd]?|injunction|subpoena|probe|recall|restatement|item\s+4\.02|item\s+1\.05)\b/i.test(
      text,
    ) ||
    input.isFiling
  ) {
    return 'Legal';
  }

  if (
    /\b(?:launch(?:es|ed)?|unveil(?:s|ed)?|introduc(?:e|es|ed)|new\s+(?:chip|gpu|ai|model|platform|device|feature|service|drug|therapy)|fda\s+approv|clinical\s+trial|keynote|blackwell|rubin|iphone|azure|copilot|robotaxi|fsd|llama|gemini|ozempic|zepbound|mounjaro)\b/i.test(
      text,
    )
  ) {
    return 'Product';
  }

  if (
    /\b(?:federal\s+reserve|fed\s+rate|interest\s+rates?|inflation|cpi|pce|treasury\s+yields?|gdp|payrolls|jobs\s+report|tariff|tariffs|macro|fomc|powell|bank\s+of\s+canada|s&p\s*500)\b/i.test(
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
): NewsSentimentBreakdown {
  if (articles.length === 0) {
    return {
      source: 'News',
      score: 0,
      label: 'neutral',
      bullishPct: 0,
      neutralPct: 0,
      bearishPct: 0,
      mentionCount: 0,
      updatedAt: now.toISOString(),
    };
  }

  let weightedScore = 0;
  let totalWeight = 0;
  let bullishCount = 0;
  let bearishCount = 0;

  for (const article of articles) {
    const conf = Math.max(0.25, article.sentimentConfidence || 0.5);
    weightedScore += article.sentimentScore * conf;
    totalWeight += conf;
    if (article.sentiment === 'bullish') bullishCount += 1;
    else if (article.sentiment === 'bearish') bearishCount += 1;
  }

  const score = round4(
    clampScore(totalWeight > 0 ? weightedScore / totalWeight : 0),
  );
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

export function computeEventReactions(input: {
  symbol: string;
  articles: readonly NewsArticle[];
  bars: readonly OhlcvBar[];
  now?: Date;
}): EventReaction[] {
  const now = input.now ?? new Date();
  const sortedBars = [...input.bars].sort((a, b) =>
    a.date.localeCompare(b.date),
  );
  if (input.articles.length === 0 || sortedBars.length < 2) {
    return [];
  }

  const majorTags = new Set<ImpactTag>([
    'Executive',
    'Earnings',
    'Guidance',
    'Product',
    'Legal',
    'Regulatory',
    'Supply Chain',
    'M&A',
    'Smart Money',
  ]);

  const sortedArticles = [...input.articles].sort((a, b) =>
    b.publishedAt.localeCompare(a.publishedAt),
  );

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

  if (chosenEvents.length === 0 && sortedArticles.length > 0) {
    chosenEvents.push(sortedArticles[0]!);
  }

  return chosenEvents.map((eventArticle, idx) => {
    const eventTimeMs = new Date(eventArticle.publishedAt).getTime();
    const eventDate = eventArticle.publishedAt.slice(0, 10);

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
        ? postArticles.reduce((acc, a) => acc + a.sentimentScore, 0) /
            postArticles.length
        : eventArticle.sentimentScore,
    );

    const preSentimentScore = round4(
      preArticles.length > 0
        ? preArticles.reduce((acc, a) => acc + a.sentimentScore, 0) /
            preArticles.length
        : 0,
    );

    const sentimentSwing = round4(postSentimentScore - preSentimentScore);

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

    const priceBeforeUsd = beforeBar.close;
    const priceAfterUsd = afterBar.close;
    const priceReactionPct =
      priceBeforeUsd > 0
        ? Math.round(
            ((priceAfterUsd - priceBeforeUsd) / priceBeforeUsd) * 10000,
          ) / 100
        : 0;

    const swingSign = sentimentSwing >= 0 ? '+' : '';
    const priceSign = priceReactionPct >= 0 ? '+' : '';

    return {
      id: `reaction-${input.symbol.toLowerCase()}-${idx + 1}-${eventArticle.id.slice(0, 8)}`,
      symbol: input.symbol,
      eventType: eventArticle.impactTag,
      title: `${input.symbol} ${eventArticle.impactTag.toLowerCase()} catalyst reaction`,
      eventDate: Number.isNaN(eventTimeMs)
        ? now.toISOString().slice(0, 10)
        : eventDate,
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

/**
 * Build a strictly verified SentimentResponse from real articles, optional live social
 * mentions, and real OHLCV bars. Never fabricates social scores or synthetic prices.
 */
export function buildSentimentResponse(input: {
  symbol: string;
  articles: readonly NewsArticle[];
  socialSources?: readonly NewsSentimentBreakdown[];
  bars: readonly OhlcvBar[];
  provenance?: DataProvenance;
  now?: Date;
}): SentimentResponse {
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const symbol = input.symbol.toUpperCase();
  const newsBreakdown = buildNewsBreakdown(input.articles, now);
  const liveSocial = (input.socialSources ?? []).filter(
    (s) => s.mentionCount > 0,
  );

  const breakdown: NewsSentimentBreakdown[] =
    input.articles.length > 0
      ? [newsBreakdown, ...liveSocial]
      : [...liveSocial];

  let weightedSum = 0;
  let weightDenom = 0;
  for (const item of breakdown) {
    const w = item.source === 'News' ? 0.7 : 0.15;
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
  const socialMentions = liveSocial.reduce((acc, s) => acc + s.mentionCount, 0);
  const mentionCount24h = recentNewsCount + socialMentions;

  const sortedBars = [...input.bars].sort((a, b) =>
    a.date.localeCompare(b.date),
  );
  const recentBars = sortedBars.slice(-21);

  const articlesByDay = new Map<string, NewsArticle[]>();
  for (const article of input.articles) {
    const day = article.publishedAt.slice(0, 10);
    const list = articlesByDay.get(day) ?? [];
    list.push(article);
    articlesByDay.set(day, list);
  }

  const timeline: SentimentTimelinePoint[] = recentBars.map((bar) => {
    const dayArticles = articlesByDay.get(bar.date) ?? [];
    const dayNewsScore =
      dayArticles.length > 0
        ? round4(
            clampScore(
              dayArticles.reduce((acc, a) => acc + a.sentimentScore, 0) /
                dayArticles.length,
            ),
          )
        : newsBreakdown.score;

    return {
      timestamp: `${bar.date}T16:00:00.000Z`,
      date: bar.date,
      sentimentScore: dayNewsScore,
      newsScore: dayNewsScore,
      priceUsd: bar.close,
      mentionVolume: dayArticles.length,
    };
  });

  const eventReactions = computeEventReactions({
    symbol,
    articles: input.articles,
    bars: sortedBars,
    now,
  });

  const confidence =
    input.articles.length === 0 && liveSocial.length === 0
      ? 0
      : round4(
          Math.min(
            0.95,
            0.4 + Math.min(0.45, (input.articles.length + socialMentions) / 40),
          ),
        );

  const provenance: DataProvenance =
    input.provenance ??
    (input.articles.length > 0 || liveSocial.length > 0
      ? 'live'
      : 'unavailable');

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
    provenance,
    asOf: nowIso,
    updatedAt: nowIso,
  };
}

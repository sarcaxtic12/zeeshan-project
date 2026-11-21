import {
  ALL_SYMBOLS,
  TOP_12_BELLWETHERS,
  normalizeTickerSymbol,
  type CatalystType,
  type CriticalSeverity,
  type CustomWatchTopic,
  type ImpactDirection,
  type SurpriseFactor,
  type TimeHorizon,
} from '@meridian/shared';
import { extractSec8kItemCodes } from '../../../adapters/news/rss.js';
import { scoreFinancialSentiment } from '../sentiment.js';
import { tagArticleDeterministic, type TaggingResult } from '../tagger.js';

const TOP_100_SET = new Set(
  ALL_SYMBOLS.map((item) => normalizeTickerSymbol(item.symbol)),
);
const TOP_12_SET = new Set<string>(TOP_12_BELLWETHERS);

interface CatalystLexiconRule {
  catalystType: CatalystType;
  weight: number;
  defaultDirection?: ImpactDirection;
  defaultHorizon: TimeHorizon;
  defaultSurprise: SurpriseFactor;
  patterns: RegExp[];
}

const CATALYST_LEXICON_RULES: readonly CatalystLexiconRule[] = [
  {
    catalystType: 'executive_conduct',
    weight: 35,
    defaultDirection: 'bearish',
    defaultHorizon: 'multi_day',
    defaultSurprise: 'genuine_surprise',
    patterns: [
      /\b(?:affair|scandal|misconduct|sexual\s+misconduct|harassment|improper\s+relationship|undisclosed\s+relationship|personal\s+conduct)\b/i,
      /\b(?:resigns?|resignation|ousted|fired|steps?\s+down|stepping\s+down|abrupt(?:ly)?\s+(?:departs?|leaves?|exits?))\b/i,
      /\b(?:board\s+(?:probe|inquiry|investigation|review)|governance\s+(?:probe|inquiry|investigation|review)|internal\s+investigation|ethics\s+(?:probe|inquiry|review)|special\s+committee)\b/i,
      /\b(?:indicted|arrested|whistleblower|fraud|embezzlement|self-dealing|key-man\s+risk)\b/i,
    ],
  },
  {
    catalystType: 'sec_8k_material',
    weight: 38,
    defaultHorizon: 'multi_day',
    defaultSurprise: 'genuine_surprise',
    patterns: [
      /\b(?:form\s+8-k|8-k\s+filing|item\s+(?:1\.01|1\.02|1\.05|2\.02|2\.06|4\.02|5\.02))\b/i,
      /\b(?:non-reliance\s+on\s+previously\s+issued|accounting\s+restatement|restates?\s+financials?|material\s+weakness|auditor\s+resigns?)\b/i,
      /\b(?:material\s+cybersecurity\s+incident|ransomware\s+attack|data\s+breach|cyberattack)\b/i,
    ],
  },
  {
    catalystType: 'regulatory_legal',
    weight: 35,
    defaultDirection: 'bearish',
    defaultHorizon: 'structural',
    defaultSurprise: 'genuine_surprise',
    patterns: [
      /\b(?:sec\s+subpoena|doj\s+(?:probe|lawsuit|antitrust|subpoena|investigation)|antitrust\s+(?:suit|ruling|remedy|divestiture)|ftc\s+(?:blocks?|sues?|lawsuit))\b/i,
      /\b(?:fda\s+(?:rejects?|rejection|clinical\s+hold|warning\s+letter)|complete\s+response\s+letter|\bcrl\b)\b/i,
      /\b(?:export\s+(?:ban|curbs?|controls?|restrictions?)|chip\s+ban|bis\s+restrictions?|sanctions?|entity\s+list|wells\s+notice)\b/i,
      /\b(?:class\s+action|mass\s+recall|nhtsa\s+(?:probe|recall|investigation)|forced\s+divestiture)\b/i,
    ],
  },
  {
    catalystType: 'earnings_shock',
    weight: 35,
    defaultHorizon: 'multi_day',
    defaultSurprise: 'genuine_surprise',
    patterns: [
      /\b(?:guidance\s+(?:cut|slashed|lowered|withdrawn|raised|hiked)|(?:cuts?|slashes?|lowers?|withdraws?|raises?|hikes?)\s+(?:full[- ]year\s+|q[1-4]\s+)?(?:guidance|outlook|forecast))\b/i,
      /\b(?:misses?\s+(?:earnings|revenue|eps|estimates)|earnings\s+(?:miss|shock|blowout|beat)|profit\s+warning|preliminary\s+results\s+below)\b/i,
      /\b(?:bankruptcy|chapter\s+11|debt\s+default|halted\s+trading|trading\s+halt|short\s+seller\s+report|hindenburg\s+research)\b/i,
    ],
  },
  {
    catalystType: 'supply_chain',
    weight: 32,
    defaultDirection: 'bearish',
    defaultHorizon: 'multi_day',
    defaultSurprise: 'genuine_surprise',
    patterns: [
      /\b(?:earthquake\s+halts?|fab\s+(?:halt|outage|fire)|production\s+(?:halt|freeze|delay)|cowos\s+(?:bottleneck|halt|shortage)|yield\s+(?:issue|defect|flaw))\b/i,
      /\b(?:supply\s+chain\s+(?:shock|halt|disruption)|hbm3e?\s+shortage|euv\s+halt|blackwell\s+(?:delay|overheating|flaw))\b/i,
    ],
  },
  {
    catalystType: 'ma_deal',
    weight: 35,
    defaultHorizon: 'structural',
    defaultSurprise: 'genuine_surprise',
    patterns: [
      /\b(?:acquires?|acquisition\s+of|buyout|takeover\s+bid|definitive\s+merger\s+agreement|all-cash\s+deal|going\s+private)\b/i,
    ],
  },
  {
    catalystType: 'macro_shock',
    weight: 32,
    defaultHorizon: 'multi_day',
    defaultSurprise: 'genuine_surprise',
    patterns: [
      /\b(?:emergency\s+(?:fed|rate\s+cut|rate\s+hike)|surprise\s+rate\s+(?:hike|cut)|sudden\s+tariffs?|retaliatory\s+tariffs?|hotter-than-expected\s+cpi|cpi\s+shock)\b/i,
    ],
  },
  {
    catalystType: 'product_launch',
    weight: 22,
    defaultDirection: 'bullish',
    defaultHorizon: 'multi_day',
    defaultSurprise: 'developing',
    patterns: [
      /\b(?:unveils?|launches?|breakthrough|fda\s+approv(?:es|ed|al)|phase\s+3\s+trial\s+(?:succeeds?|meets?\s+primary\s+endpoint))\b/i,
    ],
  },
];

const SOFT_OPINION_PATTERN =
  /\b(?:opinion\s*:|analysis\s*:|commentary\s*:|editorial\s*:|podcast\s*:|here['’]s\s+why\s+i['’]m|why\s+it\s+could\s+someday|what\s+to\s+expect\s+next\s+year)\b/i;

const CRITICAL_8K_ITEMS = new Set(['5.02', '4.02', '1.05', '1.01', '1.02']);
const HIGH_8K_ITEMS = new Set(['2.02', '2.06', '7.01', '8.01']);

export interface Stage1PreScoreInput {
  title: string;
  snippet?: string;
  url: string;
  source: string;
  publishedAt: string;
  isFiling?: boolean;
  secItemCodes?: string[];
  hintedTickers?: string[];
  sourceCount?: number;
}

export interface Stage1OwnerContext {
  portfolioSymbols?: ReadonlySet<string> | readonly string[];
  watchlistSymbols?: ReadonlySet<string> | readonly string[];
  top12Symbols?: ReadonlySet<string> | readonly string[];
  customWatchTopics?: readonly CustomWatchTopic[];
}

export interface Stage1PreScoreResult {
  passToStage2: boolean;
  localScore: number; // 0-100
  relevancyScore: number; // 0-100 personalized to owner's portfolio & watchlist
  preliminarySeverity: CriticalSeverity;
  catalystType: CatalystType;
  impactDirection: ImpactDirection;
  surpriseFactor: SurpriseFactor;
  timeHorizon: TimeHorizon;
  confidence: number;
  affectedTickers: string[];
  matchedEntities: string[];
  matchedPortfolioTickers: string[];
  matchedWatchlistTickers: string[];
  secItemCodes: string[];
  scoreBreakdown: string[];
  tagging: TaggingResult;
}

function toSymbolSet(
  input?: ReadonlySet<string> | readonly string[],
): Set<string> {
  if (!input) return new Set();
  const out = new Set<string>();
  for (const sym of input) {
    const clean = normalizeTickerSymbol(sym);
    if (clean) out.add(clean);
  }
  return out;
}

/**
 * Stage 1 — Deterministic Local Pre-Scorer (0-100 score, <1ms, 0 Gemini tokens).
 * Evaluates portfolio/watchlist relevance, `ENTITY_GRAPH` C-suite executive & supply-chain
 * hits, SEC 8-K item codes, and high-impact catalyst lexicons.
 * Items with `localScore >= 40` advance to Stage 2; `< 40` are stored as LOW/NOISE with 0 AI calls.
 */
export function preScoreArticleStage1(
  item: Stage1PreScoreInput,
  ownerContext: Stage1OwnerContext = {},
): Stage1PreScoreResult {
  const portfolioSet = toSymbolSet(ownerContext.portfolioSymbols);
  const watchlistSet = toSymbolSet(ownerContext.watchlistSymbols);
  const top12Set =
    ownerContext.top12Symbols !== undefined
      ? toSymbolSet(ownerContext.top12Symbols)
      : TOP_12_SET;

  const customKnownSymbols = Array.from(
    new Set([...portfolioSet, ...watchlistSet]),
  );

  const tagging = tagArticleDeterministic(
    {
      title: item.title,
      snippet: item.snippet ?? '',
      hintedTickers: item.hintedTickers,
      isFiling: item.isFiling,
    },
    {
      customTopics: ownerContext.customWatchTopics,
      customSymbols: customKnownSymbols,
    },
  );

  const combinedText = `${item.title} ${item.snippet ?? ''}`.trim();
  const secItemCodes = Array.from(
    new Set([
      ...(item.secItemCodes ?? []),
      ...extractSec8kItemCodes(combinedText),
    ]),
  );

  const affectedTickers = tagging.tickers;
  const matchedPortfolioTickers = affectedTickers.filter((t) =>
    portfolioSet.has(t),
  );
  const matchedWatchlistTickers = affectedTickers.filter((t) =>
    watchlistSet.has(t),
  );
  const matchesTopUniverse = affectedTickers.some(
    (t) => top12Set.has(t) || TOP_100_SET.has(t),
  );

  let rawScore = 0;
  const scoreBreakdown: string[] = [];

  // 1. Portfolio / Watchlist / Universe Relevance Boosts
  if (matchedPortfolioTickers.length > 0) {
    rawScore += 35;
    scoreBreakdown.push(`+35 Portfolio (${matchedPortfolioTickers.join(',')})`);
  }
  if (matchedWatchlistTickers.length > 0) {
    const boost = matchedPortfolioTickers.length > 0 ? 15 : 25;
    rawScore += boost;
    scoreBreakdown.push(
      `+${boost} Watchlist (${matchedWatchlistTickers.join(',')})`,
    );
  }
  if (
    matchedPortfolioTickers.length === 0 &&
    matchedWatchlistTickers.length === 0 &&
    (matchesTopUniverse || tagging.matchedRegulatoryMacro.length > 0)
  ) {
    rawScore += 15;
    scoreBreakdown.push('+15 Top Universe / Macro');
  }

  // 2. Entity Graph Boosts (C-Suite Executives +30, Supply-Chain / Custom Topic +20)
  if (tagging.matchedExecutives.length > 0) {
    rawScore += 30;
    scoreBreakdown.push(
      `+30 Executive (${tagging.matchedExecutives.join(', ')})`,
    );
  }
  if (
    tagging.matchedSupplyChain.length > 0 ||
    tagging.matchedCustomTopics.length > 0
  ) {
    let topicBoost = 20;
    if (
      ownerContext.customWatchTopics &&
      tagging.matchedCustomTopics.length > 0
    ) {
      for (const topic of ownerContext.customWatchTopics) {
        if (tagging.matchedCustomTopics.includes(topic.query.trim())) {
          topicBoost = Math.max(topicBoost, topic.severityBoost || 20);
        }
      }
    }
    rawScore += topicBoost;
    scoreBreakdown.push(
      `+${topicBoost} Supply-Chain / Watch Topic (${[...tagging.matchedSupplyChain, ...tagging.matchedCustomTopics].join(', ')})`,
    );
  } else if (tagging.matchedProducts.length > 0) {
    rawScore += 12;
    scoreBreakdown.push(`+12 Product (${tagging.matchedProducts.join(', ')})`);
  }

  // 3. Official SEC Form 8-K Item Code Boost (+40 for 5.02 / 4.02 / 1.05 / 1.01)
  const hasCritical8k = secItemCodes.some((c) => CRITICAL_8K_ITEMS.has(c));
  const hasHigh8k = secItemCodes.some((c) => HIGH_8K_ITEMS.has(c));
  if (hasCritical8k) {
    rawScore += 40;
    scoreBreakdown.push(`+40 SEC 8-K Critical Item (${secItemCodes.join(',')})`);
  } else if (hasHigh8k || item.isFiling) {
    rawScore += 26;
    scoreBreakdown.push(
      `+26 SEC Filing (${secItemCodes.join(',') || '8-K'})`,
    );
  }

  // 4. High-Impact Catalyst Lexicon (+35)
  let matchedCatalystRule: CatalystLexiconRule | null = null;
  for (const rule of CATALYST_LEXICON_RULES) {
    const hit = rule.patterns.some((re) => re.test(combinedText));
    if (hit) {
      if (!matchedCatalystRule || rule.weight > matchedCatalystRule.weight) {
        matchedCatalystRule = rule;
      }
    }
  }

  if (matchedCatalystRule) {
    rawScore += matchedCatalystRule.weight;
    scoreBreakdown.push(
      `+${matchedCatalystRule.weight} Catalyst (${matchedCatalystRule.catalystType})`,
    );
  }

  // 5. Multi-Source Corroboration Boost (+25 when >= 2 independent sources report the story)
  const sourceCount = Math.max(1, item.sourceCount ?? 1);
  if (sourceCount >= 2) {
    rawScore += 25;
    scoreBreakdown.push(`+25 Corroborated (${sourceCount} sources)`);
  }

  // 6. Soft Opinion Penalty (-30) unless overridden by official SEC 8-K or hard executive/legal shock
  if (
    SOFT_OPINION_PATTERN.test(combinedText) &&
    !hasCritical8k &&
    matchedCatalystRule?.catalystType !== 'executive_conduct'
  ) {
    rawScore -= 30;
    scoreBreakdown.push('-30 Soft Opinion Marker');
  }

  const localScore = Math.max(0, Math.min(100, Math.round(rawScore)));

  // Determine Catalyst Type
  let catalystType: CatalystType = 'general_news';
  if (hasCritical8k || (item.isFiling && secItemCodes.length > 0)) {
    if (secItemCodes.includes('5.02')) {
      catalystType = 'executive_conduct';
    } else {
      catalystType = 'sec_8k_material';
    }
  } else if (matchedCatalystRule) {
    catalystType = matchedCatalystRule.catalystType;
  } else if (tagging.matchedExecutives.length > 0) {
    catalystType = 'executive_conduct';
  } else if (tagging.matchedSupplyChain.length > 0) {
    catalystType = 'supply_chain';
  } else if (tagging.matchedProducts.length > 0) {
    catalystType = 'product_launch';
  } else if (tagging.matchedRegulatoryMacro.length > 0) {
    const hasMacro = tagging.matchedRegulatoryMacro.some((p) =>
      /fomc|cpi|bank of canada|tariff/i.test(p),
    );
    catalystType = hasMacro ? 'macro_shock' : 'regulatory_legal';
  } else if (tagging.isInvestorNews) {
    catalystType = 'insider_activity';
  }

  // Determine Impact Direction
  const sentiment = scoreFinancialSentiment(combinedText);
  let impactDirection: ImpactDirection = 'uncertain';
  if (sentiment.sentiment === 'bullish') {
    impactDirection = 'bullish';
  } else if (sentiment.sentiment === 'bearish') {
    impactDirection = 'bearish';
  } else if (matchedCatalystRule?.defaultDirection) {
    impactDirection = matchedCatalystRule.defaultDirection;
  } else if (Math.abs(sentiment.sentimentScore) > 0.05) {
    impactDirection = 'mixed';
  }

  // Determine Surprise Factor & Time Horizon
  const surpriseFactor: SurpriseFactor = hasCritical8k
    ? 'genuine_surprise'
    : matchedCatalystRule?.defaultSurprise ??
      (localScore >= 75 ? 'genuine_surprise' : localScore >= 45 ? 'developing' : 'priced_in');

  const timeHorizon: TimeHorizon =
    matchedCatalystRule?.defaultHorizon ??
    (hasCritical8k ? 'multi_day' : localScore >= 60 ? 'intraday' : 'multi_day');

  // Compute Personalized Relevancy Score (0-100)
  let relevancyBase = localScore;
  if (matchedPortfolioTickers.length > 0) {
    relevancyBase = Math.max(relevancyBase, 85 + Math.min(15, Math.round(localScore * 0.15)));
  } else if (matchedWatchlistTickers.length > 0) {
    relevancyBase = Math.max(relevancyBase, 75 + Math.min(20, Math.round(localScore * 0.2)));
  } else if (tagging.matchedExecutives.length > 0 && affectedTickers.some((t) => top12Set.has(t))) {
    relevancyBase = Math.max(relevancyBase, 82);
  }
  const relevancyScore = Math.max(0, Math.min(100, Math.round(relevancyBase)));

  // Preliminary Severity mapping
  let preliminarySeverity: CriticalSeverity = 'NOISE';
  if (
    hasCritical8k ||
    localScore >= 80 ||
    (catalystType === 'executive_conduct' && localScore >= 65)
  ) {
    preliminarySeverity = 'CRITICAL';
  } else if (localScore >= 58) {
    preliminarySeverity = 'HIGH';
  } else if (localScore >= 40) {
    preliminarySeverity = 'MEDIUM';
  } else if (localScore >= 22) {
    preliminarySeverity = 'LOW';
  }

  const confidence = Math.max(
    0.45,
    Math.min(0.96, Math.round((0.5 + localScore / 200) * 100) / 100),
  );

  return {
    passToStage2: localScore >= 40,
    localScore,
    relevancyScore,
    preliminarySeverity,
    catalystType,
    impactDirection,
    surpriseFactor,
    timeHorizon,
    confidence,
    affectedTickers,
    matchedEntities: tagging.matchedEntities,
    matchedPortfolioTickers,
    matchedWatchlistTickers,
    secItemCodes,
    scoreBreakdown,
    tagging,
  };
}

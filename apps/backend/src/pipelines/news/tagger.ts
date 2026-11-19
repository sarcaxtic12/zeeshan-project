import { GoogleGenAI } from '@google/genai';
import { ALL_SYMBOLS, FUNDS, type CompanyProfile } from '@meridian/shared';
import type { AppConfig } from '../../config.js';
import type { RawNewsItem } from '../../adapters/news/types.js';

const KNOWN_SYMBOLS = new Set(ALL_SYMBOLS.map((item) => item.symbol.toUpperCase()));

/**
 * Short or common-English-word ticker symbols that must NEVER be tagged from
 * bare tokens without explicit market context ($SYMBOL, exchange prefix,
 * parenthesized ticker, or company name/unambiguous alias).
 */
export const AMBIGUOUS_SHORT_SYMBOLS = new Set<string>([
  'T',
  'C',
  'V',
  'SO',
  'NOW',
  'APP',
  'FI',
  'CAT',
  'GE',
  'LOW',
  'DIS',
  'MA',
  'PM',
  'MO',
  'DE',
  'BA',
  'HD',
  'PG',
  'KO',
  'CI',
  'CB',
  'MU',
  'GS',
  'ICE',
  'COST',
  'HON',
  'LIN',
  'AMT',
  'ADP',
  'DUK',
  'COP',
  'UNP',
  'SYK',
  'AXP',
  'PLD',
]);

/**
 * Aliases that collide with common words or other entities unless accompanied
 * by company/sector context.
 */
const CONTEXT_SENSITIVE_ALIASES = new Map<string, RegExp>([
  ['VISA', /\b(?:payment|payments|card|cards|credit|debit|merchant|network|fintech|mastercard|cross-border|earnings|shares|stock|inc\.?)\b/i],
  ['APPLE', /\b(?:iphone|ipad|mac|macbook|ios|wwdc|tim cook|app store|silicon|airpods|cupertino|services|ai|intelligence|stock|shares|earnings|revenue|tech|inc\.?)\b/i],
  ['AMAZON', /\b(?:aws|prime|e-commerce|ecommerce|retail|cloud|andy jassy|jeff bezos|delivery|marketplace|logistics|stock|shares|earnings|revenue|tech)\b/i],
  ['META', /\b(?:platforms|facebook|instagram|whatsapp|threads|zuckerberg|llama|reality labs|ad|ads|advertising|ai|stock|shares|earnings|revenue)\b/i],
  ['ORACLE', /\b(?:corp|corporation|cloud|oci|database|ellison|cerner|erp|software|ai|gpu|stock|shares|earnings|revenue)\b/i],
  ['BOOKING', /\b(?:holdings|booking\.com|priceline|kayak|travel|hotel|nights|stock|shares|earnings|revenue)\b/i],
  ['MARSH', /\b(?:mclennan|marsh & mclennan|insurance|brokerage|reinsurance|guy carpenter|mercer|stock|shares|earnings)\b/i],
  ['CLOVER', /\b(?:fiserv|pos|point-of-sale|merchant|payments|fintech|acquiring)\b/i],
  ['AXON', /\b(?:applovin|ad|ads|advertising|adtech|engine|mobile)\b/i],
  ['TI', /\b(?:texas instruments|analog|chip|chips|semiconductor|semiconductors|embedded|wafer|fab)\b/i],
  ['CATERPILLAR', /\b(?:inc|machinery|construction|mining|equipment|dealer|turbines|generators|backlog|earnings|stock|shares)\b/i],
  ['FALCON', /\b(?:crowdstrike|cybersecurity|endpoint|security|platform|crwd)\b/i],
  ['NIKE', /\b(?:footwear|sneakers|apparel|jordan|athletic|retail|dtC|earnings|stock|shares)\b/i],
]);

const NEGATIVE_PHRASE_EXCLUSIONS: Array<{ symbol: string; pattern: RegExp }> = [
  { symbol: 'T', pattern: /\bt-mobile\b|\bt-cell\b|\bvitamin\s+t\b/i },
  { symbol: 'C', pattern: /\bvitamin\s+c\b|\b501\s*\(\s*c\s*\)/i },
  { symbol: 'V', pattern: /\b(?:h-?1b|tourist|student|work|immigrant|travel)\s+visa\b|\bvisa\s+(?:application|applications|requirements|interview|waiver|ban)\b/i },
  { symbol: 'FI', pattern: /\bsci-fi\b|\bwi-fi\b|\bhi-fi\b/i },
  { symbol: 'MA', pattern: /\bm&a\b/i },
  { symbol: 'ORCL', pattern: /\boracle\s+of\s+omaha\b/i },
];

const INVESTOR_NEWS_PATTERNS: RegExp[] = [
  /\b(?:form\s*)?13f(?:-hr)?\b/i,
  /\b(?:schedule\s*)?13[dg]\b/i,
  /\bactivist\s+(?:investor|stake|fund|campaign|hedge\s+fund)\b/i,
  /\b(?:hedge\s+fund|fund\s+letter|investor\s+letter|shareholder\s+letter)\b/i,
  /\b(?:new\s+stake|boosts?\s+stake|cuts?\s+stake|trims?\s+stake|exits?\s+(?:position|stake)|increases?\s+stake|takes?\s+(?:a\s+)?(?:\d+(?:\.\d+)?%\s+)?stake)\b/i,
  /\bproxy\s+(?:fight|battle|contest)\b/i,
  /\bboard\s+seat\b/i,
  /\b(?:elliott\s+management|starboard\s+value|third\s+point|dan\s+loeb|carl\s+icahn|trian\s+partners|nelson\s+peltz|david\s+tepper|stanley\s+druckenmiller|michael\s+burry|david\s+einhorn)\b/i,
  ...FUNDS.flatMap((fund) => [
    new RegExp(`\\b${escapeRegex(fund.name)}\\b`, 'i'),
    new RegExp(`\\b${escapeRegex(fund.manager)}\\b`, 'i'),
  ]),
];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeSymbol(symbol: string): string {
  const upper = symbol.trim().toUpperCase();
  if (upper === 'BRK-B' || upper === 'BRK') return 'BRK.B';
  if (upper === 'GOOG') return 'GOOGL';
  if (upper === 'SPX' || upper === 'SP500' || upper === 'SPY') return '^GSPC';
  return upper;
}

function isAllUppercaseText(text: string): boolean {
  const letters = text.replace(/[^a-zA-Z]/g, '');
  return letters.length >= 12 && letters === letters.toUpperCase();
}

interface AliasRule {
  symbol: string;
  alias: string;
  upperAlias: string;
  regex: RegExp;
  caseSensitive: boolean;
  requiresContext: boolean;
}

function buildAliasRules(profiles: readonly CompanyProfile[]): AliasRule[] {
  const rules: AliasRule[] = [];

  for (const profile of profiles) {
    const candidates = new Set<string>([
      profile.name,
      profile.name.replace(/,?\s+(?:Inc\.?|Corporation|Corp\.?|Company|Co\.?|plc|Limited|Group|Incorporated)\s*$/i, '').trim(),
      ...profile.aliases,
    ]);

    for (const rawAlias of candidates) {
      const alias = rawAlias.trim();
      if (!alias || alias.length < 2) continue;
      const upperAlias = alias.toUpperCase();

      // Bare symbol aliases are handled separately via disambiguation rules.
      if (upperAlias === profile.symbol.toUpperCase()) continue;
      if (AMBIGUOUS_SHORT_SYMBOLS.has(upperAlias)) continue;

      // Skip overly short generic corporate fragments.
      if (alias.length <= 2 && !['TI', 'J&J', 'P&G'].includes(upperAlias)) continue;

      const caseSensitive =
        alias.length <= 3 ||
        upperAlias === 'META' ||
        upperAlias === 'TI' ||
        upperAlias === 'ORACLE' ||
        upperAlias === 'BOOKING';

      const escaped = escapeRegex(alias);
      const flags = caseSensitive ? 'g' : 'gi';
      const regex = new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, flags);
      const requiresContext = CONTEXT_SENSITIVE_ALIASES.has(upperAlias);

      rules.push({
        symbol: profile.symbol,
        alias,
        upperAlias,
        regex,
        caseSensitive,
        requiresContext,
      });
    }
  }

  return rules;
}

const ALIAS_RULES = buildAliasRules(ALL_SYMBOLS);

function hasNegativeExclusion(symbol: string, text: string): boolean {
  for (const rule of NEGATIVE_PHRASE_EXCLUSIONS) {
    if (rule.symbol === symbol && rule.pattern.test(text)) {
      return true;
    }
  }
  return false;
}

function extractExplicitMarketSymbols(text: string): {
  matched: Set<string>;
  ambiguousCandidates: Set<string>;
} {
  const matched = new Set<string>();
  const ambiguousCandidates = new Set<string>();

  // 1. Cashtags: $NVDA, $T, $C, $V, $BRK.B, $BRK-B
  const cashtagRe = /(?:^|[\s([{"'])\$([A-Z]{1,5}(?:[.\-][A-Z])?)(?![A-Za-z0-9])/g;
  for (const m of text.matchAll(cashtagRe)) {
    const sym = normalizeSymbol(m[1] ?? '');
    if (KNOWN_SYMBOLS.has(sym)) matched.add(sym);
  }

  // 2. Benchmark ^GSPC or S&P 500
  if (/\^GSPC\b|\bS&P\s*500\b/i.test(text)) {
    matched.add('^GSPC');
  }

  // 3. Exchange prefixes: NYSE: T, NASDAQ: APP, Nasdaq: NVDA
  const exchangeRe = /\b(?:NYSE|NASDAQ|Nasdaq|AMEX|BATS|OTC)\s*:\s*([A-Z]{1,5}(?:[.\-][A-Z])?)\b/g;
  for (const m of text.matchAll(exchangeRe)) {
    const sym = normalizeSymbol(m[1] ?? '');
    if (KNOWN_SYMBOLS.has(sym)) matched.add(sym);
  }

  // 4. Parenthesized tickers: "AT&T (T)", "Visa (V)", "ServiceNow (NOW)"
  // Exclude legal enumerations like "501(C)" or copyright "(C)"
  const parenRe = /(?<!©)\(\s*([A-Z]{1,5}(?:[.\-][A-Z])?)\s*\)/g;
  for (const m of text.matchAll(parenRe)) {
    const raw = m[1] ?? '';
    const idx = m.index ?? 0;
    const prefix = text.slice(Math.max(0, idx - 6), idx);
    if (/\d+$/.test(prefix)) continue; // e.g. 501(C)
    const sym = normalizeSymbol(raw);
    if (KNOWN_SYMBOLS.has(sym)) matched.add(sym);
  }

  // 5. Bare symbol matching
  const allCaps = isAllUppercaseText(text);
  const bareRe = /\b([A-Z]{1,5}(?:[.\-][A-Z])?)\b/g;
  for (const m of text.matchAll(bareRe)) {
    const rawToken = m[1] ?? '';
    const sym = normalizeSymbol(rawToken);
    if (!KNOWN_SYMBOLS.has(sym)) continue;

    if (AMBIGUOUS_SHORT_SYMBOLS.has(sym)) {
      // Only allow bare ambiguous symbols when paired with unambiguous equity-specific
      // context AND text is mixed-case AND symbol isn't an everyday English word
      // like T, C, V, SO, NOW, APP, FI, LOW, COST, ICE, PM, MO, DE, MA, CI, CB.
      const ultraAmbiguous = new Set([
        'T', 'C', 'V', 'SO', 'NOW', 'APP', 'FI', 'LOW', 'COST', 'ICE',
        'PM', 'MO', 'DE', 'MA', 'CI', 'CB', 'CAT', 'HD', 'PG', 'KO', 'MU', 'HON',
      ]);
      if (!allCaps && !ultraAmbiguous.has(sym)) {
        const after = text.slice((m.index ?? 0) + rawToken.length, (m.index ?? 0) + rawToken.length + 28);
        if (/^\s+(?:stock|shares|earnings|guidance|dividend|upgrades?|downgrades?|rallies|slumps|beats|misses|CEO|CFO)\b/i.test(after)) {
          matched.add(sym);
          continue;
        }
      }
      ambiguousCandidates.add(sym);
    } else if (!allCaps || rawToken.length >= 4) {
      matched.add(sym);
    } else {
      ambiguousCandidates.add(sym);
    }
  }

  return { matched, ambiguousCandidates };
}

export interface TaggingResult {
  tickers: string[];
  isInvestorNews: boolean;
  ambiguousCandidates: string[];
  usedGemini: boolean;
}

export type GeminiDisambiguator = (input: {
  title: string;
  snippet: string;
  candidates: string[];
}) => Promise<string[]>;

export function detectInvestorNews(text: string): boolean {
  return INVESTOR_NEWS_PATTERNS.some((pattern) => pattern.test(text));
}

export function tagArticleDeterministic(
  item: Pick<RawNewsItem, 'title' | 'snippet' | 'hintedTickers' | 'isFiling'>,
): TaggingResult {
  const combinedText = `${item.title} ${item.snippet}`.trim();
  const { matched, ambiguousCandidates } = extractExplicitMarketSymbols(combinedText);

  // Include explicit hints from structured providers (Finnhub, Marketaux, SEC CIK)
  for (const hinted of item.hintedTickers ?? []) {
    const sym = normalizeSymbol(hinted);
    if (KNOWN_SYMBOLS.has(sym)) {
      matched.add(sym);
    }
  }

  // Match company names and aliases
  for (const rule of ALIAS_RULES) {
    rule.regex.lastIndex = 0;
    if (!rule.regex.test(combinedText)) continue;
    if (rule.requiresContext) {
      const ctxPattern = CONTEXT_SENSITIVE_ALIASES.get(rule.upperAlias);
      if (ctxPattern && !ctxPattern.test(combinedText)) {
        ambiguousCandidates.add(rule.symbol);
        continue;
      }
    }
    matched.add(rule.symbol);
  }

  // Apply negative phrase exclusions (unless explicitly cashtagged like $T or $V)
  const finalTickers = Array.from(matched).filter((sym) => {
    const hasCashtag = new RegExp(`\\$${escapeRegex(sym)}\\b`).test(combinedText);
    if (hasCashtag) return true;
    if (hasNegativeExclusion(sym, combinedText)) {
      // Only keep if company name / unambiguous alias explicitly appeared
      const profile = ALL_SYMBOLS.find((p) => p.symbol === sym);
      if (!profile) return false;
      const coreName = profile.name.replace(/,?\s+(?:Inc\.?|Corporation|Corp\.?|Company|plc).*$/i, '').trim();
      const namePattern = new RegExp(`\\b${escapeRegex(coreName)}\\b`, 'i');
      return namePattern.test(combinedText);
    }
    return true;
  });

  // Order tickers with title matches prioritized before snippet-only matches
  finalTickers.sort((a, b) => {
    const aInTitle = item.title.toUpperCase().includes(a) ? 0 : 1;
    const bInTitle = item.title.toUpperCase().includes(b) ? 0 : 1;
    if (aInTitle !== bInTitle) return aInTitle - bInTitle;
    return a.localeCompare(b);
  });

  return {
    tickers: finalTickers,
    isInvestorNews: detectInvestorNews(combinedText),
    ambiguousCandidates: Array.from(ambiguousCandidates).filter(
      (sym) => !finalTickers.includes(sym),
    ),
    usedGemini: false,
  };
}

export function createGeminiTickerDisambiguator(
  config: AppConfig,
): GeminiDisambiguator | null {
  const apiKey = config.gemini.apiKey;
  if (!apiKey) return null;

  const ai = new GoogleGenAI({ apiKey });
  const model = config.gemini.modelFast;

  return async ({ title, snippet, candidates }) => {
    const candidateProfiles = candidates
      .map((sym) => ALL_SYMBOLS.find((p) => p.symbol === sym))
      .filter((p): p is CompanyProfile => Boolean(p))
      .map((p) => `${p.symbol} (${p.name})`);

    const prompt = [
      'Identify which U.S. stock tickers from the candidate list are genuinely referenced as companies/stocks in this financial news item.',
      'Ignore ordinary English words like "now", "app", "low", "so", "cat", "cost", or travel "visa".',
      candidateProfiles.length > 0
        ? `Candidate tickers: ${candidateProfiles.join(', ')}`
        : 'Only return symbols from the S&P 100 universe if clearly referenced.',
      `Headline: ${title}`,
      `Snippet: ${snippet}`,
      'Return ONLY a JSON object of shape {"tickers": ["SYMBOL1"]}.',
    ].join('\n');

    try {
      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          temperature: 0,
          maxOutputTokens: 120,
        },
      });
      const rawText = response.text?.trim();
      if (!rawText) return [];
      const parsed = JSON.parse(rawText) as { tickers?: unknown };
      if (!Array.isArray(parsed.tickers)) return [];
      return parsed.tickers
        .filter((v): v is string => typeof v === 'string')
        .map((s) => normalizeSymbol(s))
        .filter((s) => KNOWN_SYMBOLS.has(s));
    } catch {
      return [];
    }
  };
}

export async function tagArticle(
  item: Pick<RawNewsItem, 'title' | 'snippet' | 'hintedTickers' | 'isFiling'>,
  options: {
    config?: AppConfig;
    geminiDisambiguator?: GeminiDisambiguator | null;
  } = {},
): Promise<TaggingResult> {
  const base = tagArticleDeterministic(item);

  const disambiguator =
    options.geminiDisambiguator !== undefined
      ? options.geminiDisambiguator
      : options.config
        ? createGeminiTickerDisambiguator(options.config)
        : null;

  if (
    disambiguator &&
    base.tickers.length === 0 &&
    base.ambiguousCandidates.length > 0
  ) {
    try {
      const geminiTickers = await disambiguator({
        title: item.title,
        snippet: item.snippet,
        candidates: base.ambiguousCandidates,
      });
      const valid = geminiTickers
        .map((s) => normalizeSymbol(s))
        .filter((s) => KNOWN_SYMBOLS.has(s));
      if (valid.length > 0) {
        return {
          ...base,
          tickers: Array.from(new Set([...base.tickers, ...valid])),
          usedGemini: true,
        };
      }
    } catch {
      // Graceful fallback to deterministic tagging
    }
  }

  return base;
}

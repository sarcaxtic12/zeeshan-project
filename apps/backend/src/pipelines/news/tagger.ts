import { GoogleGenAI } from '@google/genai';
import {
  ALL_SYMBOLS,
  ENTITY_GRAPH,
  FUNDS,
  normalizeTickerSymbol,
  type CompanyProfile,
  type CustomWatchTopic,
} from '@meridian/shared';
import type { RawNewsItem } from '../../adapters/news/types.js';
import {
  GEMINI_CALL_TIMEOUT_MS,
  withGeminiTimeout,
} from '../../ai/geminiTimeout.js';
import type { GeminiQuotaGovernor } from '../../ai/quotaGovernor.js';

const KNOWN_SYMBOLS = new Set(
  ALL_SYMBOLS.map((item) => normalizeTickerSymbol(item.symbol)),
);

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
  [
    'VISA',
    /\b(?:payment|payments|card|cards|credit|debit|merchant|network|fintech|mastercard|cross-border|earnings|shares|stock|inc\.?)\b/i,
  ],
  [
    'APPLE',
    /\b(?:iphone|ipad|mac|macbook|ios|wwdc|tim cook|app store|silicon|airpods|cupertino|services|ai|intelligence|stock|shares|earnings|revenue|tech|inc\.?)\b/i,
  ],
  [
    'AMAZON',
    /\b(?:aws|prime|e-commerce|ecommerce|retail|cloud|andy jassy|jeff bezos|delivery|marketplace|logistics|stock|shares|earnings|revenue|tech)\b/i,
  ],
  [
    'META',
    /\b(?:platforms|facebook|instagram|whatsapp|threads|zuckerberg|llama|reality labs|ad|ads|advertising|ai|stock|shares|earnings|revenue)\b/i,
  ],
  [
    'ORACLE',
    /\b(?:corp|corporation|cloud|oci|database|ellison|cerner|erp|software|ai|gpu|stock|shares|earnings|revenue)\b/i,
  ],
  [
    'BOOKING',
    /\b(?:holdings|booking\.com|priceline|kayak|travel|hotel|nights|stock|shares|earnings|revenue)\b/i,
  ],
  [
    'MARSH',
    /\b(?:mclennan|marsh & mclennan|insurance|brokerage|reinsurance|guy carpenter|mercer|stock|shares|earnings)\b/i,
  ],
  [
    'CLOVER',
    /\b(?:fiserv|pos|point-of-sale|merchant|payments|fintech|acquiring)\b/i,
  ],
  ['AXON', /\b(?:applovin|ad|ads|advertising|adtech|engine|mobile)\b/i],
  [
    'TI',
    /\b(?:texas instruments|analog|chip|chips|semiconductor|semiconductors|embedded|wafer|fab)\b/i,
  ],
  [
    'CATERPILLAR',
    /\b(?:inc|machinery|construction|mining|equipment|dealer|turbines|generators|backlog|earnings|stock|shares)\b/i,
  ],
  ['FALCON', /\b(?:crowdstrike|cybersecurity|endpoint|security|platform|crwd)\b/i],
  [
    'NIKE',
    /\b(?:footwear|sneakers|apparel|jordan|athletic|retail|dtc|earnings|stock|shares)\b/i,
  ],
]);

const NEGATIVE_PHRASE_EXCLUSIONS: Array<{ symbol: string; pattern: RegExp }> = [
  { symbol: 'T', pattern: /\bt-mobile\b|\bt-cell\b|\bvitamin\s+t\b/i },
  { symbol: 'C', pattern: /\bvitamin\s+c\b|\b501\s*\(\s*c\s*\)/i },
  {
    symbol: 'V',
    pattern:
      /\b(?:h-?1b|tourist|student|work|immigrant|travel)\s+visa\b|\bvisa\s+(?:application|applications|requirements|interview|waiver|ban)\b/i,
  },
  { symbol: 'FI', pattern: /\bsci-fi\b|\bwi-fi\b|\bhi-fi\b/i },
  { symbol: 'MA', pattern: /\bm&a\b/i },
  { symbol: 'ORCL', pattern: /\boracle\s+of\s+omaha\b/i },
];

function isWordChar(ch: string | undefined): boolean {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  return (
    (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 95 // _
  );
}

function isAlphaNumChar(ch: string | undefined): boolean {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122)
  );
}

function containsTokenBoundary(
  text: string,
  term: string,
  caseSensitive = false,
  strictAlphaNum = false,
): boolean {
  const needle = term.trim();
  if (!needle) return false;
  const hay = caseSensitive ? text : text.toLowerCase();
  const target = caseSensitive ? needle : needle.toLowerCase();
  const boundaryCheck = strictAlphaNum ? isAlphaNumChar : isWordChar;

  let pos = hay.indexOf(target);
  while (pos !== -1) {
    const before = pos > 0 ? text[pos - 1] : undefined;
    const after = pos + target.length < text.length ? text[pos + target.length] : undefined;
    if (!boundaryCheck(before) && !boundaryCheck(after)) {
      return true;
    }
    pos = hay.indexOf(target, pos + 1);
  }
  return false;
}

function containsCashtag(text: string, symbol: string): boolean {
  const target = `$${symbol}`;
  let pos = text.indexOf(target);
  while (pos !== -1) {
    const after = pos + target.length < text.length ? text[pos + target.length] : undefined;
    if (!isWordChar(after)) {
      return true;
    }
    pos = text.indexOf(target, pos + 1);
  }
  return false;
}

const INVESTOR_FUND_TERMS: string[] = FUNDS.flatMap((fund) => [
  fund.name,
  fund.manager,
]).filter((t) => t.trim().length > 0);

const INVESTOR_NEWS_PATTERNS: RegExp[] = [
  /\b(?:form\s*)?13f(?:-hr)?\b/i,
  /\b(?:schedule\s*)?13[dg]\b/i,
  /\bactivist\s+(?:investor|stake|fund|campaign|hedge\s+fund)\b/i,
  /\b(?:hedge\s+fund|fund\s+letter|investor\s+letter|shareholder\s+letter)\b/i,
  /\b(?:new\s+stake|boosts?\s+stake|cuts?\s+stake|trims?\s+stake|exits?\s+(?:position|stake)|increases?\s+stake|takes?\s+(?:a\s+)?(?:\d+(?:\.\d+)?%\s+)?stake)\b/i,
  /\bproxy\s+(?:fight|battle|contest)\b/i,
  /\bboard\s+seat\b/i,
  /\b(?:elliott\s+management|starboard\s+value|third\s+point|dan\s+loeb|carl\s+icahn|trian\s+partners|nelson\s+peltz|david\s+tepper|stanley\s+druckenmiller|michael\s+burry|david\s+einhorn)\b/i,
];

function normalizeSymbol(symbol: string): string {
  const upper = normalizeTickerSymbol(symbol);
  if (upper === 'BRK') return 'BRK-B';
  if (upper === 'GOOG') return 'GOOGL';
  if (upper === 'SPX' || upper === 'SP500') return '^GSPC';
  return upper;
}

function isAllUppercaseText(text: string): boolean {
  const letters = text.replace(/[^a-zA-Z]/g, '');
  return letters.length >= 12 && letters === letters.toUpperCase();
}

interface TermMatcher {
  term: string;
  caseSensitive: boolean;
}

interface AliasRule {
  symbol: string;
  alias: string;
  upperAlias: string;
  matcher: TermMatcher;
  caseSensitive: boolean;
  requiresContext: boolean;
}

function buildBoundaryMatcher(term: string, caseSensitive = false): TermMatcher {
  return { term: term.trim(), caseSensitive };
}

function matchesTerm(text: string, matcher: TermMatcher): boolean {
  return containsTokenBoundary(text, matcher.term, matcher.caseSensitive, true);
}

function buildAliasRules(profiles: readonly CompanyProfile[]): AliasRule[] {
  const rules: AliasRule[] = [];

  for (const profile of profiles) {
    const canonicalSym = normalizeSymbol(profile.symbol);
    const candidates = new Set<string>([
      profile.name,
      profile.name
        .replace(
          /,?\s+(?:Inc\.?|Corporation|Corp\.?|Company|Co\.?|plc|Limited|Group|Incorporated)\s*$/i,
          '',
        )
        .trim(),
      ...profile.aliases,
    ]);

    for (const rawAlias of candidates) {
      const alias = rawAlias.trim();
      if (!alias || alias.length < 2) continue;
      const upperAlias = alias.toUpperCase();

      if (upperAlias === canonicalSym || upperAlias === profile.symbol.toUpperCase()) {
        continue;
      }
      if (AMBIGUOUS_SHORT_SYMBOLS.has(upperAlias)) continue;
      if (alias.length <= 2 && !['TI', 'J&J', 'P&G'].includes(upperAlias)) {
        continue;
      }

      const caseSensitive =
        alias.length <= 3 ||
        upperAlias === 'META' ||
        upperAlias === 'TI' ||
        upperAlias === 'ORACLE' ||
        upperAlias === 'BOOKING';

      const matcher = buildBoundaryMatcher(alias, caseSensitive);
      const requiresContext = CONTEXT_SENSITIVE_ALIASES.has(upperAlias);

      rules.push({
        symbol: canonicalSym,
        alias,
        upperAlias,
        matcher,
        caseSensitive,
        requiresContext,
      });
    }
  }

  return rules;
}

const ALIAS_RULES = buildAliasRules(ALL_SYMBOLS);

interface CompiledExecutiveRule {
  name: string;
  role: string;
  tickers: string[];
  sensitivity: number;
  patterns: TermMatcher[];
}

interface CompiledSupplyChainRule {
  entity: string;
  category: string;
  tickers: string[];
  sensitivity: number;
  patterns: TermMatcher[];
}

interface CompiledProductRule {
  name: string;
  tickers: string[];
  sensitivity: number;
  patterns: TermMatcher[];
}

interface CompiledRegulatoryRule {
  phrase: string;
  category: string;
  tickers: string[];
  sensitivity: number;
  patterns: TermMatcher[];
}

const EXECUTIVE_RULES: CompiledExecutiveRule[] = ENTITY_GRAPH.executives.map(
  (exec) => ({
    name: exec.name,
    role: exec.role,
    tickers: exec.tickers.map((t) => normalizeSymbol(t)),
    sensitivity: exec.sensitivity,
    patterns: [exec.name, ...(exec.aliases ?? [])]
      .filter((term) => term && term.trim().length >= 3)
      .map((term) => buildBoundaryMatcher(term, false)),
  }),
);

const SUPPLY_CHAIN_RULES: CompiledSupplyChainRule[] =
  ENTITY_GRAPH.supplyChain.map((sc) => ({
    entity: sc.entity,
    category: sc.category,
    tickers: sc.tickers.map((t) => normalizeSymbol(t)),
    sensitivity: sc.sensitivity,
    patterns: [sc.entity, ...(sc.aliases ?? [])]
      .filter((term) => term && term.trim().length >= 3)
      .map((term) => buildBoundaryMatcher(term, term.length <= 3)),
  }));

const PRODUCT_RULES: CompiledProductRule[] = ENTITY_GRAPH.products.map(
  (prod) => ({
    name: prod.name,
    tickers: prod.tickers.map((t) => normalizeSymbol(t)),
    sensitivity: prod.sensitivity,
    patterns: [prod.name, ...(prod.aliases ?? [])]
      .filter((term) => term && term.trim().length >= 3)
      .map((term) =>
        buildBoundaryMatcher(
          term,
          term.length <= 3 && term === term.toUpperCase(),
        ),
      ),
  }),
);

const REGULATORY_RULES: CompiledRegulatoryRule[] =
  ENTITY_GRAPH.regulatoryMacro.map((reg) => ({
    phrase: reg.phrase,
    category: reg.category,
    tickers: reg.tickers.map((t) => normalizeSymbol(t)),
    sensitivity: reg.sensitivity,
    patterns: [reg.phrase, ...(reg.aliases ?? [])]
      .filter((term) => term && term.trim().length >= 3)
      .map((term) =>
        buildBoundaryMatcher(
          term,
          term.length <= 3 && term === term.toUpperCase(),
        ),
      ),
  }));

function hasNegativeExclusion(symbol: string, text: string): boolean {
  for (const rule of NEGATIVE_PHRASE_EXCLUSIONS) {
    if (rule.symbol === symbol && rule.pattern.test(text)) {
      return true;
    }
  }
  return false;
}

function extractExplicitMarketSymbols(
  text: string,
  extraKnownSymbols?: ReadonlySet<string>,
): {
  matched: Set<string>;
  ambiguousCandidates: Set<string>;
} {
  const matched = new Set<string>();
  const ambiguousCandidates = new Set<string>();
  const isKnown = (sym: string): boolean =>
    KNOWN_SYMBOLS.has(sym) || Boolean(extraKnownSymbols?.has(sym));

  // 1. Cashtags: $NVDA, $T, $C, $V, $BRK.B, $BRK-B, $XEQT.TO
  const cashtagRe =
    /(?:^|[\s([{"'])\$([A-Z]{1,5}(?:[.\-][A-Z]{1,2})?)(?![A-Za-z0-9])/g;
  for (const m of text.matchAll(cashtagRe)) {
    const sym = normalizeSymbol(m[1] ?? '');
    if (isKnown(sym) || /^[A-Z]{1,5}\.TO$/.test(sym)) {
      matched.add(sym);
    }
  }

  // 2. Benchmark ^GSPC or S&P 500
  if (/\^GSPC\b|\bS&P\s*500\b/i.test(text)) {
    matched.add('^GSPC');
  }

  // 3. Exchange prefixes: NYSE: T, NASDAQ: APP, TSX: SHOP, TSX: XEQT
  const exchangeRe =
    /\b(?:NYSE|NASDAQ|Nasdaq|AMEX|BATS|OTC|TSX)\s*:\s*([A-Z]{1,5}(?:[.\-][A-Z]{1,2})?)\b/g;
  for (const m of text.matchAll(exchangeRe)) {
    const rawSym = m[1] ?? '';
    const fullMatch = m[0] ?? '';
    const sym =
      /^TSX\s*:/i.test(fullMatch) && !rawSym.includes('.')
        ? `${rawSym.toUpperCase()}.TO`
        : normalizeSymbol(rawSym);
    if (isKnown(sym) || sym.endsWith('.TO')) matched.add(sym);
  }

  // 4. Explicit Canadian TSX `.TO` symbols in text (e.g., XEQT.TO, VFV.TO, SHOP.TO)
  const tsxRe = /\b([A-Z]{2,5}\.TO)\b/g;
  for (const m of text.matchAll(tsxRe)) {
    if (m[1]) matched.add(m[1].toUpperCase());
  }

  // 5. Parenthesized tickers: "AT&T (T)", "Visa (V)", "ServiceNow (NOW)"
  const parenRe = /(?<!©)\(\s*([A-Z]{1,5}(?:[.\-][A-Z]{1,2})?)\s*\)/g;
  for (const m of text.matchAll(parenRe)) {
    const raw = m[1] ?? '';
    const idx = m.index ?? 0;
    const prefix = text.slice(Math.max(0, idx - 6), idx);
    if (/\d+$/.test(prefix)) continue; // e.g. 501(C)
    const sym = normalizeSymbol(raw);
    if (isKnown(sym)) matched.add(sym);
  }

  // 6. Bare symbol matching
  const allCaps = isAllUppercaseText(text);
  const bareRe = /\b([A-Z]{1,5}(?:[.\-][A-Z]{1,2})?)\b/g;
  for (const m of text.matchAll(bareRe)) {
    const rawToken = m[1] ?? '';
    const sym = normalizeSymbol(rawToken);
    if (!isKnown(sym)) continue;

    if (AMBIGUOUS_SHORT_SYMBOLS.has(sym)) {
      const ultraAmbiguous = new Set([
        'T',
        'C',
        'V',
        'SO',
        'NOW',
        'APP',
        'FI',
        'LOW',
        'COST',
        'ICE',
        'PM',
        'MO',
        'DE',
        'MA',
        'CI',
        'CB',
        'CAT',
        'HD',
        'PG',
        'KO',
        'MU',
        'HON',
      ]);
      if (!allCaps && !ultraAmbiguous.has(sym)) {
        const after = text.slice(
          (m.index ?? 0) + rawToken.length,
          (m.index ?? 0) + rawToken.length + 28,
        );
        if (
          /^\s+(?:stock|shares|earnings|guidance|dividend|upgrades?|downgrades?|rallies|slumps|beats|misses|CEO|CFO)\b/i.test(
            after,
          )
        ) {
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

export interface TaggingOptions {
  customTopics?: readonly CustomWatchTopic[];
  customSymbols?: readonly string[];
}

export interface TaggingResult {
  tickers: string[];
  matchedEntities: string[];
  matchedExecutives: string[];
  matchedSupplyChain: string[];
  matchedProducts: string[];
  matchedRegulatoryMacro: string[];
  matchedCustomTopics: string[];
  maxEntitySensitivity: number;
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
  return (
    INVESTOR_NEWS_PATTERNS.some((pattern) => pattern.test(text)) ||
    INVESTOR_FUND_TERMS.some((term) =>
      containsTokenBoundary(text, term, false, false),
    )
  );
}

export function tagArticleDeterministic(
  item: Pick<RawNewsItem, 'title' | 'snippet' | 'hintedTickers' | 'isFiling'>,
  options: TaggingOptions = {},
): TaggingResult {
  const combinedText = `${item.title} ${item.snippet ?? ''}`.trim();
  const extraKnownSymbols = options.customSymbols
    ? new Set(options.customSymbols.map((s) => normalizeSymbol(s)))
    : undefined;

  const { matched, ambiguousCandidates } = extractExplicitMarketSymbols(
    combinedText,
    extraKnownSymbols,
  );

  // Include explicit hints from structured providers (Yahoo per-ticker, SEC CIK, etc.)
  for (const hinted of item.hintedTickers ?? []) {
    const sym = normalizeSymbol(hinted);
    if (KNOWN_SYMBOLS.has(sym) || extraKnownSymbols?.has(sym) || sym.endsWith('.TO')) {
      matched.add(sym);
    }
  }

  // Match company names and aliases
  for (const rule of ALIAS_RULES) {
    if (!matchesTerm(combinedText, rule.matcher)) continue;
    if (rule.requiresContext) {
      const ctxPattern = CONTEXT_SENSITIVE_ALIASES.get(rule.upperAlias);
      if (ctxPattern && !ctxPattern.test(combinedText)) {
        ambiguousCandidates.add(rule.symbol);
        continue;
      }
    }
    matched.add(rule.symbol);
  }

  const matchedEntities: string[] = [];
  const matchedExecutives: string[] = [];
  const matchedSupplyChain: string[] = [];
  const matchedProducts: string[] = [];
  const matchedRegulatoryMacro: string[] = [];
  const matchedCustomTopics: string[] = [];
  let maxEntitySensitivity = 0;

  const addEntityLabel = (label: string): void => {
    if (!matchedEntities.includes(label)) {
      matchedEntities.push(label);
    }
  };

  // 1. Match C-Suite Executives from ENTITY_GRAPH (e.g., "Jensen Huang" -> NVDA)
  for (const exec of EXECUTIVE_RULES) {
    const hit = exec.patterns.some((m) => matchesTerm(combinedText, m));
    if (hit) {
      matchedExecutives.push(exec.name);
      maxEntitySensitivity = Math.max(maxEntitySensitivity, exec.sensitivity);
      for (const sym of exec.tickers) {
        matched.add(sym);
      }
      const tickerBadge =
        exec.tickers.length > 0 ? ` → ${exec.tickers.join(', ')}` : '';
      addEntityLabel(`${exec.name} (${exec.role}${tickerBadge})`);
    }
  }

  // 2. Match Supply-Chain Nodes from ENTITY_GRAPH (e.g., "TSMC", "CoWoS", "ASML", "SK Hynix")
  for (const sc of SUPPLY_CHAIN_RULES) {
    const hit = sc.patterns.some((m) => matchesTerm(combinedText, m));
    if (hit) {
      matchedSupplyChain.push(sc.entity);
      maxEntitySensitivity = Math.max(maxEntitySensitivity, sc.sensitivity);
      for (const sym of sc.tickers) {
        matched.add(sym);
      }
      const tickerBadge =
        sc.tickers.length > 0 ? ` → ${sc.tickers.slice(0, 4).join(', ')}` : '';
      addEntityLabel(`${sc.entity} (${sc.category}${tickerBadge})`);
    }
  }

  // 3. Match Flagship Products from ENTITY_GRAPH (e.g., "Blackwell", "Ozempic", "Full Self-Driving")
  for (const prod of PRODUCT_RULES) {
    const hit = prod.patterns.some((m) => matchesTerm(combinedText, m));
    if (hit) {
      matchedProducts.push(prod.name);
      maxEntitySensitivity = Math.max(maxEntitySensitivity, prod.sensitivity);
      for (const sym of prod.tickers) {
        matched.add(sym);
      }
      const tickerBadge =
        prod.tickers.length > 0 ? ` → ${prod.tickers.join(', ')}` : '';
      addEntityLabel(`${prod.name} (Product${tickerBadge})`);
    }
  }

  // 4. Match Regulatory & Macro Entities from ENTITY_GRAPH
  for (const reg of REGULATORY_RULES) {
    const hit = reg.patterns.some((m) => matchesTerm(combinedText, m));
    if (hit) {
      matchedRegulatoryMacro.push(reg.phrase);
      maxEntitySensitivity = Math.max(maxEntitySensitivity, reg.sensitivity);
      // Only auto-attach regulatory tickers if headline doesn't already specify a specific company
      // or if the regulatory node is narrowly targeted (<= 3 tickers, like NHTSA -> TSLA)
      if (reg.tickers.length > 0 && (matched.size === 0 || reg.tickers.length <= 3)) {
        for (const sym of reg.tickers) {
          matched.add(sym);
        }
      }
      const tickerBadge =
        reg.tickers.length > 0
          ? ` → ${reg.tickers.slice(0, 4).join(', ')}`
          : '';
      addEntityLabel(`${reg.phrase} (${reg.category}${tickerBadge})`);
    }
  }

  // 5. Match Owner's Custom Watch Topics
  if (options.customTopics) {
    for (const topic of options.customTopics) {
      if (!topic.enabled || !topic.query.trim()) continue;
      if (containsTokenBoundary(combinedText, topic.query.trim(), false, true)) {
        matchedCustomTopics.push(topic.query.trim());
        maxEntitySensitivity = Math.max(
          maxEntitySensitivity,
          Math.min(1, (topic.severityBoost ?? 20) / 30),
        );
        const linked = topic.linkedTickers.map((t) => normalizeSymbol(t));
        for (const sym of linked) {
          matched.add(sym);
        }
        const tickerBadge =
          linked.length > 0 ? ` → ${linked.join(', ')}` : '';
        addEntityLabel(`${topic.query.trim()} (Watch Topic${tickerBadge})`);
      }
    }
  }

  // Apply negative phrase exclusions (unless explicitly cashtagged or matched via entity graph)
  const entityMappedTickers = new Set<string>([
    ...EXECUTIVE_RULES.filter((e) => matchedExecutives.includes(e.name)).flatMap(
      (e) => e.tickers,
    ),
    ...SUPPLY_CHAIN_RULES.filter((s) =>
      matchedSupplyChain.includes(s.entity),
    ).flatMap((s) => s.tickers),
    ...PRODUCT_RULES.filter((p) => matchedProducts.includes(p.name)).flatMap(
      (p) => p.tickers,
    ),
  ]);

  const finalTickers = Array.from(matched).filter((sym) => {
    if (entityMappedTickers.has(sym)) return true;
    const hasCashtag = containsCashtag(combinedText, sym);
    if (hasCashtag) return true;
    if (hasNegativeExclusion(sym, combinedText)) {
      const profile = ALL_SYMBOLS.find(
        (p) => normalizeSymbol(p.symbol) === sym,
      );
      if (!profile) return false;
      const coreName = profile.name
        .replace(/,?\s+(?:Inc\.?|Corporation|Corp\.?|Company|plc).*$/i, '')
        .trim();
      return containsTokenBoundary(combinedText, coreName, false, false);
    }
    return true;
  });

  // Order tickers with title/executive matches prioritized before snippet-only matches
  finalTickers.sort((a, b) => {
    const aExec = EXECUTIVE_RULES.some(
      (e) => matchedExecutives.includes(e.name) && e.tickers.includes(a),
    )
      ? 0
      : 1;
    const bExec = EXECUTIVE_RULES.some(
      (e) => matchedExecutives.includes(e.name) && e.tickers.includes(b),
    )
      ? 0
      : 1;
    if (aExec !== bExec) return aExec - bExec;

    const aInTitle = item.title.toUpperCase().includes(a) ? 0 : 1;
    const bInTitle = item.title.toUpperCase().includes(b) ? 0 : 1;
    if (aInTitle !== bInTitle) return aInTitle - bInTitle;
    return a.localeCompare(b);
  });

  return {
    tickers: finalTickers,
    matchedEntities,
    matchedExecutives,
    matchedSupplyChain,
    matchedProducts,
    matchedRegulatoryMacro,
    matchedCustomTopics,
    maxEntitySensitivity,
    isInvestorNews: detectInvestorNews(combinedText),
    ambiguousCandidates: Array.from(ambiguousCandidates).filter(
      (sym) => !finalTickers.includes(sym),
    ),
    usedGemini: false,
  };
}

export interface TaggerConfigLike {
  gemini?: {
    apiKey?: string;
    triageModel?: string;
  };
}

export interface GeminiDisambiguatorClientLike {
  models: {
    generateContent(params: {
      model: string;
      contents: string;
      config?: Record<string, unknown>;
    }): Promise<{ text?: string }>;
  };
}

export interface GeminiDisambiguatorOptions {
  quotaGovernor?: Pick<
    GeminiQuotaGovernor,
    'checkAndConsume' | 'recordRateLimitError'
  >;
  timeoutMs?: number;
  createClient?: (apiKey: string) => GeminiDisambiguatorClientLike;
}

export function createGeminiTickerDisambiguator(
  config: TaggerConfigLike,
  options: GeminiDisambiguatorOptions = {},
): GeminiDisambiguator | null {
  const apiKey = config.gemini?.apiKey?.trim();
  if (!apiKey) return null;

  const ai: GeminiDisambiguatorClientLike = options.createClient
    ? options.createClient(apiKey)
    : (new GoogleGenAI({ apiKey }) as unknown as GeminiDisambiguatorClientLike);
  const model = config.gemini?.triageModel || 'gemini-2.5-flash-lite';
  const timeoutMs = options.timeoutMs ?? GEMINI_CALL_TIMEOUT_MS;

  return async ({ title, snippet, candidates }) => {
    if (options.quotaGovernor) {
      const check = await options.quotaGovernor.checkAndConsume('triage', {
        model,
        requests: 1,
      });
      if (!check.allowed) {
        return [];
      }
    }

    const candidateProfiles = candidates
      .map((sym) => ALL_SYMBOLS.find((p) => normalizeSymbol(p.symbol) === sym))
      .filter((p): p is CompanyProfile => Boolean(p))
      .map((p) => `${p.symbol} (${p.name})`);

    const prompt = [
      'Identify which stock tickers from the candidate list are genuinely referenced as companies/stocks in this financial news item.',
      'Ignore ordinary English words like "now", "app", "low", "so", "cat", "cost", or travel "visa".',
      candidateProfiles.length > 0
        ? `Candidate tickers: ${candidateProfiles.join(', ')}`
        : 'Only return symbols from the candidate universe if clearly referenced.',
      `Headline: ${title}`,
      `Snippet: ${snippet}`,
      'Return ONLY a JSON object of shape {"tickers": ["SYMBOL1"]}.',
    ].join('\n');

    try {
      const response = await withGeminiTimeout(
        (abortSignal) =>
          ai.models.generateContent({
            model,
            contents: prompt,
            config: {
              responseMimeType: 'application/json',
              maxOutputTokens: 120,
              abortSignal,
            },
          }),
        timeoutMs,
      );
      const rawText = response.text?.trim();
      if (!rawText) return [];
      const parsed = JSON.parse(rawText) as { tickers?: unknown };
      if (!Array.isArray(parsed.tickers)) return [];
      return parsed.tickers
        .filter((v): v is string => typeof v === 'string')
        .map((s) => normalizeSymbol(s))
        .filter((s) => KNOWN_SYMBOLS.has(s));
    } catch (err) {
      const msg = err instanceof Error ? err.message.toLowerCase() : '';
      if (msg.includes('429') || msg.includes('quota') || msg.includes('rate')) {
        await options.quotaGovernor
          ?.recordRateLimitError('triage', model)
          .catch(() => {});
      }
      return [];
    }
  };
}

export async function tagArticle(
  item: Pick<RawNewsItem, 'title' | 'snippet' | 'hintedTickers' | 'isFiling'>,
  options: TaggingOptions & {
    config?: TaggerConfigLike;
    geminiDisambiguator?: GeminiDisambiguator | null;
  } = {},
): Promise<TaggingResult> {
  const base = tagArticleDeterministic(item, options);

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

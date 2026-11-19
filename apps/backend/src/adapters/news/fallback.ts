import {
  ALL_SYMBOLS,
  TICKERS,
  getTickerProfile,
  type CompanyProfile,
  type EventReaction,
} from '@meridian/shared';
import type { AppConfig } from '../../config.js';
import type { NewsFetchOptions, NewsSourceAdapter, RawNewsItem } from './types.js';

interface CuratedTemplate {
  hoursAgo: number;
  source: string;
  title: string;
  snippet: string;
  tickers: string[];
  slug: string;
  isFiling?: boolean;
}

const CURATED_TEMPLATES: readonly CuratedTemplate[] = [
  // Cluster 1 (4 sources): NVDA Q3 earnings beat + Blackwell surge
  {
    hoursAgo: 1.5,
    source: 'CNBC',
    title: 'Nvidia ($NVDA) beats Q3 earnings expectations on surging Blackwell AI GPU demand',
    snippet:
      'NVIDIA Corporation posted quarterly data center revenue ahead of Wall Street estimates as hyperscalers accelerated Blackwell rack-scale deployments.',
    tickers: ['NVDA'],
    slug: 'cnbc-nvda-q3-blackwell-beat',
  },
  {
    hoursAgo: 1.8,
    source: 'Reuters',
    title: 'Nvidia tops Q3 earnings estimates as Blackwell AI chip demand surges',
    snippet:
      'Strong enterprise and cloud demand for next-generation Blackwell accelerators propelled NVIDIA quarterly profit and revenue past consensus.',
    tickers: ['NVDA'],
    slug: 'reuters-nvda-q3-blackwell-beat',
  },
  {
    hoursAgo: 2.1,
    source: 'Yahoo Finance',
    title: 'Nvidia Q3 profit beats estimates amid strong Blackwell AI GPU sales',
    snippet:
      'CEO Jensen Huang highlighted full-production Blackwell visibility and expanding sovereign AI demand across global data centers.',
    tickers: ['NVDA'],
    slug: 'yahoo-nvda-q3-blackwell-beat',
  },
  {
    hoursAgo: 2.4,
    source: 'MarketWatch',
    title: 'Nvidia beats Q3 earnings expectations, raises data center guidance on Blackwell demand',
    snippet:
      'NVIDIA management raised Q4 revenue guidance and cited robust gross margins as Blackwell systems ramp globally.',
    tickers: ['NVDA'],
    slug: 'mw-nvda-q3-blackwell-beat',
  },

  // Cluster 2 (3 sources): AAPL Services & Apple Intelligence
  {
    hoursAgo: 3.0,
    source: 'Bloomberg',
    title: 'Apple ($AAPL) services revenue hits record high as Apple Intelligence boosts iPhone upgrades',
    snippet:
      'Apple Inc. reported double-digit services growth alongside resilient hardware margins across North America and Europe.',
    tickers: ['AAPL'],
    slug: 'bloomberg-aapl-services-record',
  },
  {
    hoursAgo: 3.3,
    source: 'CNBC',
    title: 'Apple services revenue reaches record milestone amid Apple Intelligence iPhone upgrade cycle',
    snippet:
      'Recurring App Store, iCloud, and Apple Pay monetization pushed Apple services to an all-time quarterly revenue record.',
    tickers: ['AAPL'],
    slug: 'cnbc-aapl-services-record',
  },
  {
    hoursAgo: 3.7,
    source: 'Yahoo Finance',
    title: 'Apple ($AAPL) hits record services revenue as Apple Intelligence drives iPhone demand',
    snippet:
      'Analysts lifted Apple price targets citing installed-base monetization and expanding custom silicon efficiency.',
    tickers: ['AAPL'],
    slug: 'yahoo-aapl-services-record',
  },

  // Cluster 3 (3 sources): MSFT Azure AI capex & cloud growth
  {
    hoursAgo: 4.2,
    source: 'Reuters',
    title: 'Microsoft ($MSFT) Azure cloud revenue accelerates 33% on enterprise AI Copilot adoption',
    snippet:
      'Microsoft Corporation delivered stronger-than-expected commercial bookings as Fortune 500 customers scaled Azure AI workloads.',
    tickers: ['MSFT'],
    slug: 'reuters-msft-azure-ai-growth',
  },
  {
    hoursAgo: 4.5,
    source: 'MarketWatch',
    title: 'Microsoft Azure cloud revenue accelerates on strong Copilot AI enterprise demand',
    snippet:
      'Cloud capacity expansion weighed slightly on near-term free cash flow, while long-term Azure AI demand remained robust.',
    tickers: ['MSFT'],
    slug: 'mw-msft-azure-ai-growth',
  },
  {
    hoursAgo: 4.8,
    source: 'CNBC',
    title: 'Microsoft ($MSFT) posts accelerating Azure AI revenue growth as Copilot seats expand',
    snippet:
      'Microsoft highlighted multi-year enterprise cloud commitments and expanding AI inference utilization across Azure.',
    tickers: ['MSFT'],
    slug: 'cnbc-msft-azure-ai-growth',
  },

  // Cluster 4 (3 sources): TSLA autonomous & Megapack
  {
    hoursAgo: 5.5,
    source: 'CNBC',
    title: 'Tesla ($TSLA) unveils Cybercab autonomous milestones and record Megapack energy storage deployments',
    snippet:
      'Tesla, Inc. reported record stationary battery deployments alongside supervised Full Self-Driving fleet expansion.',
    tickers: ['TSLA'],
    slug: 'cnbc-tsla-megapack-autonomous',
  },
  {
    hoursAgo: 5.9,
    source: 'Reuters',
    title: 'Tesla ($TSLA) achieves record Megapack energy storage deployments alongside autonomous FSD rollout',
    snippet:
      'Utility-scale battery storage margins improved significantly as Megapack production scaled at Lathrop and Shanghai.',
    tickers: ['TSLA'],
    slug: 'reuters-tsla-megapack-autonomous',
  },
  {
    hoursAgo: 6.2,
    source: 'Yahoo Finance',
    title: 'Tesla Megapack energy deployments hit record as Cybercab autonomous roadmap advances',
    snippet:
      'Wall Street analysts debated automotive gross margin trajectory versus higher-margin energy storage and AI software.',
    tickers: ['TSLA'],
    slug: 'yahoo-tsla-megapack-autonomous',
  },

  // Cluster 5 (3 sources): Smart Money / Activist Investor News
  {
    hoursAgo: 6.8,
    source: 'Financial Times',
    title: 'Pershing Square discloses new activist stake in Nike ($NKE) and calls for margin turnaround',
    snippet:
      'Bill Ackman’s Pershing Square revealed a fresh equity stake in NIKE, Inc. in a 13F filing, urging renewed wholesale and product discipline.',
    tickers: ['NKE'],
    slug: 'ft-pershing-square-nke-13f',
  },
  {
    hoursAgo: 7.2,
    source: 'Bloomberg',
    title: 'Bill Ackman Pershing Square builds stake in Nike ($NKE) per latest 13F filing',
    snippet:
      'Quarterly 13F disclosures showed Pershing Square adding Nike shares while Coatue Management increased positions in NVDA and META.',
    tickers: ['NKE', 'NVDA', 'META'],
    slug: 'bloomberg-pershing-square-nke-13f',
  },
  {
    hoursAgo: 7.5,
    source: 'CNBC',
    title: 'Berkshire Hathaway ($BRK.B) 13F reveals trimmed bank exposure and higher Treasury cash reserves',
    snippet:
      'Warren Buffett’s Berkshire Hathaway disclosed adjusted financial holdings while maintaining core stakes in Apple ($AAPL) and American Express ($AXP).',
    tickers: ['BRK.B', 'AAPL', 'AXP'],
    slug: 'cnbc-berkshire-13f-update',
  },

  // Cluster 6 (2 sources): META Llama AI & Ad Monetization
  {
    hoursAgo: 8.5,
    source: 'Reuters',
    title: 'Meta Platforms ($META) boosts digital ad pricing on AI-driven Reels monetization',
    snippet:
      'Meta Platforms posted stronger ad impressions and higher average price per ad powered by automated Advantage+ campaigns.',
    tickers: ['META'],
    slug: 'reuters-meta-ad-ai-boost',
  },
  {
    hoursAgo: 8.9,
    source: 'CNBC',
    title: 'Meta ($META) digital ad revenue rises as AI-driven Reels targeting boosts monetization',
    snippet:
      'Mark Zuckerberg pointed to growing Llama enterprise adoption and higher advertiser return on ad spend.',
    tickers: ['META'],
    slug: 'cnbc-meta-ad-ai-boost',
  },

  // Cluster 7 (2 sources): AMZN AWS margin expansion
  {
    hoursAgo: 9.5,
    source: 'MarketWatch',
    title: 'Amazon ($AMZN) AWS operating margins expand as regionalized fulfillment lowers retail costs',
    snippet:
      'Amazon.com delivered record operating income supported by AWS cloud re-acceleration and high-margin advertising growth.',
    tickers: ['AMZN'],
    slug: 'mw-amzn-aws-margins',
  },
  {
    hoursAgo: 10.0,
    source: 'Yahoo Finance',
    title: 'Amazon AWS operating margins expand alongside faster retail delivery speeds',
    snippet:
      'AWS custom Trainium chips and advertising momentum helped Amazon outperform consensus operating profit forecasts.',
    tickers: ['AMZN'],
    slug: 'yahoo-amzn-aws-margins',
  },

  // GOOGL legal + cloud
  {
    hoursAgo: 11.2,
    source: 'Reuters',
    title: 'Alphabet ($GOOGL) faces DOJ antitrust remedy hearings while Google Cloud operating profit jumps',
    snippet:
      'Alphabet Inc. balanced regulatory legal scrutiny over Search distribution with 35% Google Cloud revenue growth and Gemini enterprise traction.',
    tickers: ['GOOGL'],
    slug: 'reuters-googl-antitrust-cloud',
  },

  // AVGO M&A / custom AI silicon
  {
    hoursAgo: 12.5,
    source: 'Bloomberg',
    title: 'Broadcom ($AVGO) wins expanded hyperscaler custom AI XPU silicon orders alongside VMware integration',
    snippet:
      'Broadcom Inc. lifted its serviceable AI silicon outlook while accelerating VMware Cloud Foundation subscription renewals.',
    tickers: ['AVGO'],
    slug: 'bloomberg-avgo-ai-xpu',
  },

  // LLY product / FDA
  {
    hoursAgo: 14.0,
    source: 'CNBC',
    title: 'Eli Lilly ($LLY) reports positive Phase 3 GLP-1 clinical trial results and expands manufacturing',
    snippet:
      'Eli Lilly and Company shares gained after late-stage metabolic trial data met primary endpoints and supply capacity scaled.',
    tickers: ['LLY'],
    slug: 'cnbc-lly-glp1-trial',
  },

  // Bearish / headwind examples for balanced realism
  {
    hoursAgo: 15.5,
    source: 'MarketWatch',
    title: 'Boeing ($BA) warns of commercial delivery delays amid tighter FAA production oversight',
    snippet:
      'The Boeing Company flagged slower 737 MAX delivery pacing and near-term cash flow pressure as quality inspections continue.',
    tickers: ['BA'],
    slug: 'mw-ba-delivery-delays',
  },
  {
    hoursAgo: 17.0,
    source: 'Reuters',
    title: 'Intel ($INTC) faces foundry margin pressure and server CPU share headwinds against AMD ($AMD)',
    snippet:
      'Intel Corporation outlined restructuring charges as data center EPYC competition from Advanced Micro Devices weighed on quarterly margins.',
    tickers: ['INTC', 'AMD'],
    slug: 'reuters-intc-amd-server-pressure',
  },

  // Ambiguous short ticker showcases (explicitly disambiguated via $SYMBOL / company name)
  {
    hoursAgo: 18.5,
    source: 'CNBC',
    title: 'AT&T ($T) raises free cash flow guidance on strong fiber broadband subscriber additions',
    snippet:
      'AT&T Inc. (NYSE: T) added fiber connections ahead of expectations while reducing net debt.',
    tickers: ['T'],
    slug: 'cnbc-att-t-fiber-guidance',
  },
  {
    hoursAgo: 19.5,
    source: 'Bloomberg',
    title: 'Citigroup ($C) beats Wall Street Q4 profit estimates as investment banking fees rebound',
    snippet:
      'Citigroup Inc. (NYSE: C) CEO Jane Fraser cited simplification cost savings and higher equity trading revenue.',
    tickers: ['C'],
    slug: 'bloomberg-citigroup-c-profit',
  },
  {
    hoursAgo: 20.5,
    source: 'Yahoo Finance',
    title: 'Visa ($V) cross-border payment volume grows 13% as international travel spending stays resilient',
    snippet:
      'Visa Inc. and Mastercard ($MA) benefited from steady global consumer card spending and value-added fraud services.',
    tickers: ['V', 'MA'],
    slug: 'yahoo-visa-v-crossborder',
  },
  {
    hoursAgo: 21.5,
    source: 'PR Newswire',
    title: 'ServiceNow ($NOW) launches autonomous enterprise AI agents across IT and security workflows',
    snippet:
      'ServiceNow, Inc. (NYSE: NOW) reported expanding Pro Plus AI tier adoption across global enterprise customers.',
    tickers: ['NOW'],
    slug: 'prn-servicenow-now-ai-agents',
  },
  {
    hoursAgo: 22.5,
    source: 'MarketWatch',
    title: 'AppLovin ($APP) surges after Axon AI ad engine drives 73% software platform margin',
    snippet:
      'AppLovin Corporation (NASDAQ: APP) raised full-year software revenue guidance following strong e-commerce advertiser pilots.',
    tickers: ['APP'],
    slug: 'mw-applovin-app-axon',
  },
  {
    hoursAgo: 23.5,
    source: 'SEC EDGAR 8-K',
    title: '8-K Current Report: NVIDIA Corporation (0001045810) discloses Q3 financial results and executive equity plan',
    snippet:
      'Form 8-K Item 2.02 Results of Operations and Financial Condition filed with the SEC by NVIDIA Corporation ($NVDA).',
    tickers: ['NVDA'],
    slug: 'sec-8k-nvda-results',
    isFiling: true,
  },
  {
    hoursAgo: 26.0,
    source: 'Reuters',
    title: 'Southern Company ($SO) expands Vogtle nuclear power output to serve Southeast data centers',
    snippet:
      'The Southern Company (NYSE: SO) highlighted rising commercial electricity load demand from cloud data center campuses.',
    tickers: ['SO'],
    slug: 'reuters-so-nuclear-datacenter',
  },
  {
    hoursAgo: 28.0,
    source: 'CNBC',
    title: 'Caterpillar ($CAT) and GE Aerospace ($GE) win major power-generation and aviation backlog orders',
    snippet:
      'Caterpillar Inc. ($CAT) backup turbine demand and GE Aerospace ($GE) LEAP engine service backlog lifted industrial sentiment.',
    tickers: ['CAT', 'GE'],
    slug: 'cnbc-cat-ge-industrial-backlog',
  },
  {
    hoursAgo: 30.0,
    source: 'Yahoo Finance',
    title: "Lowe's ($LOW) and Home Depot ($HD) see pro-contractor demand stabilize ahead of spring season",
    snippet:
      "Lowe's Companies ($LOW) noted resilient professional contractor spending while big-ticket discretionary projects remained cautious.",
    tickers: ['LOW', 'HD'],
    slug: 'yahoo-low-hd-pro-demand',
  },
  {
    hoursAgo: 32.0,
    source: 'Bloomberg',
    title: 'Walt Disney ($DIS) streaming unit posts profitable quarter as parks operating income rises',
    snippet:
      'The Walt Disney Company ($DIS) raised full-year adjusted EPS growth guidance on Disney+ subscriber gains and ESPN resilience.',
    tickers: ['DIS'],
    slug: 'bloomberg-dis-streaming-profit',
  },
  {
    hoursAgo: 34.0,
    source: 'MarketWatch',
    title: 'Fiserv ($FI) Clover merchant volume expands 16% as small-business software adoption climbs',
    snippet:
      'Fiserv, Inc. (NYSE: FI) lifted organic revenue growth outlook on strong Clover POS hardware and software attach rates.',
    tickers: ['FI'],
    slug: 'mw-fiserv-fi-clover',
  },
  {
    hoursAgo: 36.0,
    source: 'CNBC',
    title: 'S&P 500 (^GSPC) steadies as Treasury yields cool following mild inflation CPI report',
    snippet:
      'The S&P 500 Index (^GSPC) advanced as cooler core inflation reinforced Federal Reserve soft-landing expectations.',
    tickers: ['^GSPC'],
    slug: 'cnbc-sp500-macro-cpi',
  },
  {
    hoursAgo: 40.0,
    source: 'Financial Times',
    title: 'Coatue Management and Tiger Global quarterly fund letters spotlight AI infrastructure leaders',
    snippet:
      'Philippe Laffont’s Coatue Management and Chase Coleman’s Tiger Global highlighted semiconductor and cloud software compounders including $NVDA, $MSFT, $ANET, and $PLTR.',
    tickers: ['NVDA', 'MSFT', 'ANET', 'PLTR'],
    slug: 'ft-coatue-tiger-ai-letter',
  },
  {
    hoursAgo: 44.0,
    source: 'CNBC',
    title: 'JPMorgan ($JPM) and Goldman Sachs ($GS) upgraded by Wall Street analysts on M&A advisory rebound',
    snippet:
      'Analysts raised price targets on JPMorgan Chase & Co. ($JPM) and The Goldman Sachs Group ($GS) as IPO and deal pipelines reopen.',
    tickers: ['JPM', 'GS'],
    slug: 'cnbc-jpm-gs-analyst-upgrade',
  },
  {
    hoursAgo: 48.0,
    source: 'Yahoo Finance',
    title: 'CrowdStrike ($CRWD) and Palo Alto Networks ($PANW) win enterprise zero-trust cybersecurity contracts',
    snippet:
      'Platform consolidation boosted annual recurring revenue across CrowdStrike Falcon and Palo Alto Networks Cortex suites.',
    tickers: ['CRWD', 'PANW'],
    slug: 'yahoo-crwd-panw-cybersecurity',
  },
  {
    hoursAgo: 52.0,
    source: 'Reuters',
    title: 'Palantir ($PLTR) raises full-year commercial AI guidance on surging AIP boot-camp conversions',
    snippet:
      'Palantir Technologies Inc. ($PLTR) delivered accelerating U.S. commercial customer growth alongside multi-year defense contracts.',
    tickers: ['PLTR'],
    slug: 'reuters-pltr-aip-guidance',
  },
  {
    hoursAgo: 60.0,
    source: 'CNBC',
    title: 'Walmart ($WMT) and Costco ($COST) gain grocery market share while digital membership revenue climbs',
    snippet:
      'Walmart Inc. ($WMT) and Costco Wholesale ($COST) reported solid traffic growth and expanding high-margin advertising and membership fees.',
    tickers: ['WMT', 'COST'],
    slug: 'cnbc-wmt-cost-retail-share',
  },
  {
    hoursAgo: 72.0,
    source: 'Bloomberg',
    title: 'Oracle ($ORCL) signs multi-year OCI GPU cloud infrastructure expansion deal',
    snippet:
      'Oracle Corporation ($ORCL) raised remaining performance obligations on strong AI training cluster bookings.',
    tickers: ['ORCL'],
    slug: 'bloomberg-orcl-oci-gpu',
  },
  {
    hoursAgo: 84.0,
    source: 'MarketWatch',
    title: 'ExxonMobil ($XOM) and Chevron ($CVX) boost Permian output while returning cash via buybacks',
    snippet:
      'Exxon Mobil ($XOM) and Chevron ($CVX) maintained disciplined upstream capital budgets alongside steady dividend payouts.',
    tickers: ['XOM', 'CVX'],
    slug: 'mw-xom-cvx-permian-buybacks',
  },
];

function deterministicIndex(str: string, mod: number): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  return hash % mod;
}

const SECTOR_TEMPLATES: Record<
  string,
  ReadonlyArray<{
    outlet: string;
    buildTitle: (p: CompanyProfile) => string;
    buildSnippet: (p: CompanyProfile) => string;
  }>
> = {
  'Information Technology': [
    {
      outlet: 'CNBC',
      buildTitle: (p) =>
        `${p.name} ($${p.symbol}) expands enterprise AI and cloud backlog ahead of ${p.nextEarningsDate ?? 'next'} earnings`,
      buildSnippet: (p) =>
        `Institutional analysts noted resilient enterprise demand in ${p.industry} for ${p.name} ($${p.symbol}) with shares trading near $${p.baselinePrice.toFixed(2)}.`,
    },
    {
      outlet: 'MarketWatch',
      buildTitle: (p) =>
        `Wall Street analysts reiterate Overweight rating on ${p.name} ($${p.symbol}) on margin discipline`,
      buildSnippet: (p) =>
        `${p.name} ($${p.symbol}) continues executing across ${p.industry}, maintaining strong free cash flow conversion.`,
    },
  ],
  'Health Care': [
    {
      outlet: 'Reuters',
      buildTitle: (p) =>
        `${p.name} ($${p.symbol}) advances commercial pipeline and raises full-year operational outlook`,
      buildSnippet: (p) =>
        `${p.name} ($${p.symbol}) highlighted steady procedural and therapeutic demand within ${p.industry}.`,
    },
  ],
  Financials: [
    {
      outlet: 'Bloomberg',
      buildTitle: (p) =>
        `${p.name} ($${p.symbol}) posts steady net interest and fee growth in ${p.industry}`,
      buildSnippet: (p) =>
        `Capital ratios and disciplined credit underwriting supported shareholder returns at ${p.name} ($${p.symbol}).`,
    },
  ],
  Industrials: [
    {
      outlet: 'MarketWatch',
      buildTitle: (p) =>
        `${p.name} ($${p.symbol}) reports healthy commercial backlog and pricing power in ${p.industry}`,
      buildSnippet: (p) =>
        `Multi-year infrastructure and defense modernization trends supported revenue visibility at ${p.name} ($${p.symbol}).`,
    },
  ],
  'Consumer Discretionary': [
    {
      outlet: 'Yahoo Finance',
      buildTitle: (p) =>
        `${p.name} ($${p.symbol}) tracks steady consumer demand while investing in digital loyalty`,
      buildSnippet: (p) =>
        `${p.name} ($${p.symbol}) balanced promotional discipline with omnichannel margin expansion in ${p.industry}.`,
    },
  ],
  'Consumer Staples': [
    {
      outlet: 'CNBC',
      buildTitle: (p) =>
        `${p.name} ($${p.symbol}) sustains volume resilience and dividend growth across global markets`,
      buildSnippet: (p) =>
        `Defensive brand pricing power helped ${p.name} ($${p.symbol}) offset input cost fluctuations in ${p.industry}.`,
    },
  ],
  Energy: [
    {
      outlet: 'Reuters',
      buildTitle: (p) =>
        `${p.name} ($${p.symbol}) prioritizes capital discipline and share buybacks across ${p.industry}`,
      buildSnippet: (p) =>
        `Upstream efficiency gains strengthened free cash flow at ${p.name} ($${p.symbol}) near current crude benchmarks.`,
    },
  ],
  Utilities: [
    {
      outlet: 'Yahoo Finance',
      buildTitle: (p) =>
        `${p.name} ($${p.symbol}) outlines grid modernization investments to power AI data center load`,
      buildSnippet: (p) =>
        `Regulated rate-base expansion underpinned predictable earnings growth at ${p.name} ($${p.symbol}).`,
    },
  ],
  'Real Estate': [
    {
      outlet: 'MarketWatch',
      buildTitle: (p) =>
        `${p.name} ($${p.symbol}) posts high occupancy and solid leasing spreads in ${p.industry}`,
      buildSnippet: (p) =>
        `Steady tenant retention and long-term lease escalators supported AFFO growth for ${p.name} ($${p.symbol}).`,
    },
  ],
  Materials: [
    {
      outlet: 'Reuters',
      buildTitle: (p) =>
        `${p.name} ($${p.symbol}) signs long-term industrial supply contracts supporting margin stability`,
      buildSnippet: (p) =>
        `Disciplined contract pricing and clean-energy project backlog lifted outlook at ${p.name} ($${p.symbol}).`,
    },
  ],
  'Communication Services': [
    {
      outlet: 'CNBC',
      buildTitle: (p) =>
        `${p.name} ($${p.symbol}) expands subscriber engagement and advertising monetization`,
      buildSnippet: (p) =>
        `Operating leverage across core digital and network assets bolstered cash flow at ${p.name} ($${p.symbol}).`,
    },
  ],
};

function buildUniverseSupplementItems(
  coveredSymbols: ReadonlySet<string>,
  now: Date,
  targetSymbols?: readonly string[],
): RawNewsItem[] {
  const targetSet =
    targetSymbols && targetSymbols.length > 0
      ? new Set(targetSymbols.map((s) => s.trim().toUpperCase()))
      : null;

  const candidates = targetSet
    ? ALL_SYMBOLS.filter((p) => targetSet.has(p.symbol))
    : TICKERS.filter((p) => !coveredSymbols.has(p.symbol));

  const items: RawNewsItem[] = [];
  for (const profile of candidates) {
    if (coveredSymbols.has(profile.symbol) && !targetSet) continue;
    const templates =
      SECTOR_TEMPLATES[profile.sector] ??
      SECTOR_TEMPLATES['Information Technology']!;
    const idx = deterministicIndex(profile.symbol, templates.length);
    const tpl = templates[idx]!;
    const hoursAgo = 12 + (deterministicIndex(profile.name, 72));
    const publishedAt = new Date(
      now.getTime() - hoursAgo * 60 * 60 * 1000,
    ).toISOString();

    items.push({
      title: tpl.buildTitle(profile),
      snippet: tpl.buildSnippet(profile),
      url: `https://meridian.news/fallback/${profile.symbol.toLowerCase().replace(/[^a-z0-9]/g, '-')}-${idx + 1}`,
      source: tpl.outlet,
      publishedAt,
      hintedTickers: [profile.symbol],
      isFallback: true,
    });
  }

  return items;
}

export function generateFallbackNewsItems(
  options: { symbols?: string[]; now?: Date; includeUniverseSupplement?: boolean } = {},
): RawNewsItem[] {
  const now = options.now ?? new Date();
  const filterSet =
    options.symbols && options.symbols.length > 0
      ? new Set(options.symbols.map((s) => s.trim().toUpperCase()))
      : null;

  const curatedItems: RawNewsItem[] = [];
  const coveredSymbols = new Set<string>();

  for (const tpl of CURATED_TEMPLATES) {
    for (const sym of tpl.tickers) coveredSymbols.add(sym);
    if (filterSet && !tpl.tickers.some((sym) => filterSet.has(sym))) {
      continue;
    }

    const publishedAt = new Date(
      now.getTime() - tpl.hoursAgo * 60 * 60 * 1000,
    ).toISOString();

    curatedItems.push({
      title: tpl.title,
      snippet: tpl.snippet,
      url: `https://meridian.news/fallback/${tpl.slug}`,
      source: tpl.source,
      publishedAt,
      hintedTickers: [...tpl.tickers],
      isFallback: true,
      isFiling: tpl.isFiling,
    });
  }

  const includeSupplement = options.includeUniverseSupplement ?? true;
  if (!includeSupplement) {
    return curatedItems;
  }

  // Ensure every requested symbol (or every Top 100 ticker) has at least 1 story
  const missingSymbols = filterSet
    ? Array.from(filterSet).filter(
        (sym) => !curatedItems.some((item) => item.hintedTickers?.includes(sym)),
      )
    : undefined;

  const supplement = buildUniverseSupplementItems(
    coveredSymbols,
    now,
    missingSymbols,
  );

  return [...curatedItems, ...supplement];
}

export function getCuratedFallbackEventReactions(
  symbol: string,
  baselinePrice: number,
  now: Date = new Date(),
): EventReaction[] {
  const upper = symbol.toUpperCase();
  const profile = getTickerProfile(upper);
  const name = profile?.name ?? upper;

  const dayMinus6 = new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
  const dayMinus18 = new Date(now.getTime() - 18 * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);

  if (upper === 'NVDA') {
    const before1 = Math.round(baselinePrice * 0.934 * 100) / 100;
    const before2 = Math.round(baselinePrice * 0.962 * 100) / 100;
    return [
      {
        id: 'reaction-nvda-earnings-1',
        symbol: 'NVDA',
        eventType: 'Earnings',
        title: 'NVDA post-earnings sentiment swing',
        eventDate: dayMinus6,
        preSentimentScore: 0.28,
        postSentimentScore: 0.74,
        sentimentSwing: 0.46,
        priceBeforeUsd: before1,
        priceAfterUsd: baselinePrice,
        priceReactionPct: Math.round(((baselinePrice - before1) / before1) * 10000) / 100,
        summary:
          'Q3 data center revenue beat and Blackwell demand outlook drove a +0.46 sentiment swing alongside strong post-earnings price expansion.',
      },
      {
        id: 'reaction-nvda-product-2',
        symbol: 'NVDA',
        eventType: 'Product',
        title: 'NVDA Blackwell rack architecture milestone',
        eventDate: dayMinus18,
        preSentimentScore: 0.19,
        postSentimentScore: 0.56,
        sentimentSwing: 0.37,
        priceBeforeUsd: before2,
        priceAfterUsd: Math.round(baselinePrice * 0.992 * 100) / 100,
        priceReactionPct: 3.12,
        summary:
          'Hyperscaler Blackwell deployment confirmations lifted news and social sentiment ahead of quarterly results.',
      },
    ];
  }

  const seed = deterministicIndex(upper, 100);
  const isBearishTilt = upper === 'BA' || upper === 'INTC' || upper === 'PFE';
  const preScore = isBearishTilt ? -0.12 : 0.14;
  const postScore = isBearishTilt ? -0.44 : round2(0.42 + (seed % 25) / 100);
  const swing = Math.round((postScore - preScore) * 1000) / 1000;
  const movePct = isBearishTilt ? -4.15 : Math.round((3.1 + (seed % 32) / 10) * 100) / 100;
  const priceBefore = Math.round((baselinePrice / (1 + movePct / 100)) * 100) / 100;

  return [
    {
      id: `reaction-${upper.toLowerCase()}-earnings-1`,
      symbol: upper,
      eventType: 'Earnings',
      title: `${upper} post-earnings sentiment swing`,
      eventDate: dayMinus6,
      preSentimentScore: preScore,
      postSentimentScore: postScore,
      sentimentSwing: swing,
      priceBeforeUsd: priceBefore,
      priceAfterUsd: baselinePrice,
      priceReactionPct: movePct,
      summary: `${name} quarterly execution and updated ${profile?.industry ?? 'sector'} outlook shifted sentiment by ${swing >= 0 ? '+' : ''}${swing.toFixed(2)}.`,
    },
  ];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export class FallbackNewsAdapter implements NewsSourceAdapter {
  readonly name = 'fallback';

  isEnabled(_config: AppConfig): boolean {
    return true;
  }

  async fetchNews(options: NewsFetchOptions = {}): Promise<RawNewsItem[]> {
    return generateFallbackNewsItems({
      symbols: options.symbols,
      includeUniverseSupplement: true,
    });
  }
}

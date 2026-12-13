import { normalizeTickerSymbol } from '@meridian/shared';
import type {
  ExposureEdgeRow,
  MacroFactorRow,
  NewsEngineRepo,
  TickerProfileRow,
} from '../../storage/repos/newsEngineRepo.js';
import { blobToFloat32, cosineSimilarity } from '../cluster/dedupAndCluster.js';

export const SUPPLY_CHAIN_DAMPING = 0.7;
const MACRO_EMBEDDING_THRESHOLD = 0.82;

const VIRTUAL_BASKET_KEYS = new Set<string>(['US_EQUITY', 'CA_EQUITY']);

export interface ExposureCandidate {
  symbol: string;
  hopCount: 0 | 1 | 2;
  exposureScore: number;
  pathLabels: string[];
  mechanismSummary: string;
  edgeKind: ExposureEdgeRow['edgeKind'] | 'DIRECT_MENTION';
  isTracked: boolean;
}

export interface MapClusterExposureInput {
  directTickers: string[];
  title: string;
  text: string;
  clusterEmbedding?: Float32Array | null;
  trackedSymbols?: string[];
  filterToTracked?: boolean;
  macroFactors?: MacroFactorRow[];
  profiles?: TickerProfileRow[];
  edges?: ExposureEdgeRow[];
}

export const SEED_MACRO_FACTORS: readonly MacroFactorRow[] = [
  {
    id: 'FED_FUNDS',
    label: 'Federal Reserve Policy Rate',
    description:
      'US Federal Reserve FOMC interest rate decisions, federal funds target range, and Treasury yield repricing.',
    embedding: null,
    updatedAt: 0,
  },
  {
    id: 'BOC_POLICY_RATE',
    label: 'Bank of Canada Policy Rate',
    description:
      'Bank of Canada overnight target rate decisions, Canadian inflation, and domestic credit conditions.',
    embedding: null,
    updatedAt: 0,
  },
  {
    id: 'ECB_RATE',
    label: 'European Central Bank Policy Rate',
    description:
      'European Central Bank deposit facility rate decisions and eurozone monetary policy.',
    embedding: null,
    updatedAt: 0,
  },
  {
    id: 'WTI_CRUDE',
    label: 'WTI & WCS Crude Oil',
    description:
      'Global crude oil benchmark pricing, OPEC+ production quotas, and North American energy supply.',
    embedding: null,
    updatedAt: 0,
  },
  {
    id: 'USDCAD_FX',
    label: 'USD/CAD Foreign Exchange',
    description:
      'US dollar versus Canadian dollar exchange rate impacting unhedged CAD-listed ETFs holding foreign assets.',
    embedding: null,
    updatedAt: 0,
  },
  {
    id: 'US_SEMI_EXPORT',
    label: 'US Semiconductor Export Controls',
    description:
      'US Commerce Department BIS semiconductor export restrictions, advanced AI chip licensing, and foundry trade rules.',
    embedding: null,
    updatedAt: 0,
  },
  {
    id: 'AI_CAPEX',
    label: 'Hyperscaler AI Infrastructure Capex',
    description:
      'Cloud hyperscaler data-center capital expenditure, GPU cluster buildouts, and AI accelerator demand.',
    embedding: null,
    updatedAt: 0,
  },
  {
    id: 'CA_HOUSING_RATES',
    label: 'Canadian Mortgage & Housing Rates',
    description:
      'Canadian residential mortgage renewals, housing affordability, and Big Six bank credit loss provisions.',
    embedding: null,
    updatedAt: 0,
  },
];

export const SEED_TICKER_PROFILES: readonly TickerProfileRow[] = [
  // Virtual index basket nodes for 2-hop ETF look-through FK integrity
  {
    symbol: 'US_EQUITY',
    name: 'US Broad Equity Basket',
    exchange: 'ARCA',
    currency: 'USD',
    assetType: 'INDEX',
    sector: 'Broad Market',
    cik: null,
    isFxHedged: false,
    usWeight: 1.0,
    caWeight: 0,
    intlWeight: 0,
    emWeight: 0,
    updatedAt: 0,
  },
  {
    symbol: 'CA_EQUITY',
    name: 'Canadian Broad Equity Basket',
    exchange: 'TSX',
    currency: 'CAD',
    assetType: 'INDEX',
    sector: 'Broad Market',
    cik: null,
    isFxHedged: true,
    usWeight: 0,
    caWeight: 1.0,
    intlWeight: 0,
    emWeight: 0,
    updatedAt: 0,
  },
  // Verified Canadian ETF baselines
  {
    symbol: 'XEQT.TO',
    name: 'iShares Core Equity ETF Portfolio',
    exchange: 'TSX',
    currency: 'CAD',
    assetType: 'ETF',
    sector: 'Diversified Equity',
    cik: null,
    isFxHedged: false,
    usWeight: 0.4465,
    caWeight: 0.2592,
    intlWeight: 0.2441,
    emWeight: 0.0495,
    updatedAt: 0,
  },
  {
    symbol: 'VFV.TO',
    name: 'Vanguard S&P 500 Index ETF',
    exchange: 'TSX',
    currency: 'CAD',
    assetType: 'ETF',
    sector: 'US Large Cap',
    cik: null,
    isFxHedged: false,
    usWeight: 1.0,
    caWeight: 0.0,
    intlWeight: 0.0,
    emWeight: 0.0,
    updatedAt: 0,
  },
  // Core US equities
  {
    symbol: 'NVDA',
    name: 'NVIDIA Corporation',
    exchange: 'NASDAQ',
    currency: 'USD',
    assetType: 'EQUITY',
    sector: 'Semiconductors',
    cik: '0001045810',
    isFxHedged: false,
    usWeight: 1.0,
    caWeight: 0.0,
    intlWeight: 0.0,
    emWeight: 0.0,
    updatedAt: 0,
  },
  {
    symbol: 'AAPL',
    name: 'Apple Inc.',
    exchange: 'NASDAQ',
    currency: 'USD',
    assetType: 'EQUITY',
    sector: 'Technology',
    cik: '0000320193',
    isFxHedged: false,
    usWeight: 1.0,
    caWeight: 0.0,
    intlWeight: 0.0,
    emWeight: 0.0,
    updatedAt: 0,
  },
  {
    symbol: 'MSFT',
    name: 'Microsoft Corporation',
    exchange: 'NASDAQ',
    currency: 'USD',
    assetType: 'EQUITY',
    sector: 'Software',
    cik: '0000789019',
    isFxHedged: false,
    usWeight: 1.0,
    caWeight: 0.0,
    intlWeight: 0.0,
    emWeight: 0.0,
    updatedAt: 0,
  },
  {
    symbol: 'AMZN',
    name: 'Amazon.com Inc.',
    exchange: 'NASDAQ',
    currency: 'USD',
    assetType: 'EQUITY',
    sector: 'Consumer Discretionary',
    cik: '0001018724',
    isFxHedged: false,
    usWeight: 1.0,
    caWeight: 0.0,
    intlWeight: 0.0,
    emWeight: 0.0,
    updatedAt: 0,
  },
  {
    symbol: 'GOOGL',
    name: 'Alphabet Inc.',
    exchange: 'NASDAQ',
    currency: 'USD',
    assetType: 'EQUITY',
    sector: 'Communication Services',
    cik: '0001652044',
    isFxHedged: false,
    usWeight: 1.0,
    caWeight: 0.0,
    intlWeight: 0.0,
    emWeight: 0.0,
    updatedAt: 0,
  },
  {
    symbol: 'META',
    name: 'Meta Platforms Inc.',
    exchange: 'NASDAQ',
    currency: 'USD',
    assetType: 'EQUITY',
    sector: 'Communication Services',
    cik: '0001326801',
    isFxHedged: false,
    usWeight: 1.0,
    caWeight: 0.0,
    intlWeight: 0.0,
    emWeight: 0.0,
    updatedAt: 0,
  },
  {
    symbol: 'TSLA',
    name: 'Tesla Inc.',
    exchange: 'NASDAQ',
    currency: 'USD',
    assetType: 'EQUITY',
    sector: 'Automotive',
    cik: '0001318605',
    isFxHedged: false,
    usWeight: 1.0,
    caWeight: 0.0,
    intlWeight: 0.0,
    emWeight: 0.0,
    updatedAt: 0,
  },
  {
    symbol: 'AMD',
    name: 'Advanced Micro Devices Inc.',
    exchange: 'NASDAQ',
    currency: 'USD',
    assetType: 'EQUITY',
    sector: 'Semiconductors',
    cik: '0000002488',
    isFxHedged: false,
    usWeight: 1.0,
    caWeight: 0.0,
    intlWeight: 0.0,
    emWeight: 0.0,
    updatedAt: 0,
  },
  {
    symbol: 'AVGO',
    name: 'Broadcom Inc.',
    exchange: 'NASDAQ',
    currency: 'USD',
    assetType: 'EQUITY',
    sector: 'Semiconductors',
    cik: '0001730168',
    isFxHedged: false,
    usWeight: 1.0,
    caWeight: 0.0,
    intlWeight: 0.0,
    emWeight: 0.0,
    updatedAt: 0,
  },
  {
    symbol: 'TSM',
    name: 'Taiwan Semiconductor Manufacturing Co.',
    exchange: 'NYSE',
    currency: 'USD',
    assetType: 'EQUITY',
    sector: 'Semiconductors',
    cik: '0001046179',
    isFxHedged: false,
    usWeight: 0.0,
    caWeight: 0.0,
    intlWeight: 0.0,
    emWeight: 1.0,
    updatedAt: 0,
  },
  {
    symbol: 'ASML',
    name: 'ASML Holding N.V.',
    exchange: 'NASDAQ',
    currency: 'USD',
    assetType: 'EQUITY',
    sector: 'Semiconductor Equipment',
    cik: '0000937966',
    isFxHedged: false,
    usWeight: 0.0,
    caWeight: 0.0,
    intlWeight: 1.0,
    emWeight: 0.0,
    updatedAt: 0,
  },
  {
    symbol: 'JPM',
    name: 'JPMorgan Chase & Co.',
    exchange: 'NYSE',
    currency: 'USD',
    assetType: 'EQUITY',
    sector: 'Financials',
    cik: '0000019617',
    isFxHedged: false,
    usWeight: 1.0,
    caWeight: 0.0,
    intlWeight: 0.0,
    emWeight: 0.0,
    updatedAt: 0,
  },
  // Core Canadian TSX equities
  {
    symbol: 'SHOP.TO',
    name: 'Shopify Inc.',
    exchange: 'TSX',
    currency: 'CAD',
    assetType: 'EQUITY',
    sector: 'Technology',
    cik: '0001594805',
    isFxHedged: false,
    usWeight: 0.0,
    caWeight: 1.0,
    intlWeight: 0.0,
    emWeight: 0.0,
    updatedAt: 0,
  },
  {
    symbol: 'RY.TO',
    name: 'Royal Bank of Canada',
    exchange: 'TSX',
    currency: 'CAD',
    assetType: 'EQUITY',
    sector: 'Financials',
    cik: '0001000275',
    isFxHedged: false,
    usWeight: 0.0,
    caWeight: 1.0,
    intlWeight: 0.0,
    emWeight: 0.0,
    updatedAt: 0,
  },
  {
    symbol: 'TD.TO',
    name: 'Toronto-Dominion Bank',
    exchange: 'TSX',
    currency: 'CAD',
    assetType: 'EQUITY',
    sector: 'Financials',
    cik: '0000947263',
    isFxHedged: false,
    usWeight: 0.0,
    caWeight: 1.0,
    intlWeight: 0.0,
    emWeight: 0.0,
    updatedAt: 0,
  },
  {
    symbol: 'ENB.TO',
    name: 'Enbridge Inc.',
    exchange: 'TSX',
    currency: 'CAD',
    assetType: 'EQUITY',
    sector: 'Energy',
    cik: '0000895728',
    isFxHedged: false,
    usWeight: 0.0,
    caWeight: 1.0,
    intlWeight: 0.0,
    emWeight: 0.0,
    updatedAt: 0,
  },
  {
    symbol: 'CNQ.TO',
    name: 'Canadian Natural Resources Ltd.',
    exchange: 'TSX',
    currency: 'CAD',
    assetType: 'EQUITY',
    sector: 'Energy',
    cik: '0001017413',
    isFxHedged: false,
    usWeight: 0.0,
    caWeight: 1.0,
    intlWeight: 0.0,
    emWeight: 0.0,
    updatedAt: 0,
  },
  {
    symbol: 'SU.TO',
    name: 'Suncor Energy Inc.',
    exchange: 'TSX',
    currency: 'CAD',
    assetType: 'EQUITY',
    sector: 'Energy',
    cik: '0000311337',
    isFxHedged: false,
    usWeight: 0.0,
    caWeight: 1.0,
    intlWeight: 0.0,
    emWeight: 0.0,
    updatedAt: 0,
  },
  {
    symbol: 'BCE.TO',
    name: 'BCE Inc.',
    exchange: 'TSX',
    currency: 'CAD',
    assetType: 'EQUITY',
    sector: 'Communication Services',
    cik: '0000718940',
    isFxHedged: false,
    usWeight: 0.0,
    caWeight: 1.0,
    intlWeight: 0.0,
    emWeight: 0.0,
    updatedAt: 0,
  },
  {
    symbol: 'CSU.TO',
    name: 'Constellation Software Inc.',
    exchange: 'TSX',
    currency: 'CAD',
    assetType: 'EQUITY',
    sector: 'Software',
    cik: null,
    isFxHedged: false,
    usWeight: 0.0,
    caWeight: 1.0,
    intlWeight: 0.0,
    emWeight: 0.0,
    updatedAt: 0,
  },
];

export const SEED_EXPOSURE_EDGES: readonly ExposureEdgeRow[] = [
  // XEQT.TO verified look-through, FX, and macro baseline edges
  {
    sourceKey: 'XTOT',
    targetSymbol: 'XEQT.TO',
    edgeKind: 'ETF_LOOKTHROUGH',
    weight: 0.313,
    direction: 'POSITIVE',
    rationale: 'XEQT holds XTOT for core US total-market equity allocation (31.30%).',
  },
  {
    sourceKey: 'ITOT',
    targetSymbol: 'XEQT.TO',
    edgeKind: 'ETF_LOOKTHROUGH',
    weight: 0.1335,
    direction: 'POSITIVE',
    rationale: 'XEQT holds ITOT for supplemental US total-market equity allocation (13.35%).',
  },
  {
    sourceKey: 'XIC',
    targetSymbol: 'XEQT.TO',
    edgeKind: 'ETF_LOOKTHROUGH',
    weight: 0.2592,
    direction: 'POSITIVE',
    rationale: 'XEQT holds XIC for Canadian TSX capped composite exposure (25.92%).',
  },
  {
    sourceKey: 'XEF',
    targetSymbol: 'XEQT.TO',
    edgeKind: 'ETF_LOOKTHROUGH',
    weight: 0.2441,
    direction: 'POSITIVE',
    rationale: 'XEQT holds XEF for developed international ex-North America equity (24.41%).',
  },
  {
    sourceKey: 'XEC',
    targetSymbol: 'XEQT.TO',
    edgeKind: 'ETF_LOOKTHROUGH',
    weight: 0.0495,
    direction: 'POSITIVE',
    rationale: 'XEQT holds XEC for emerging-markets equity exposure (4.95%).',
  },
  {
    sourceKey: 'US_EQUITY',
    targetSymbol: 'XEQT.TO',
    edgeKind: 'ETF_LOOKTHROUGH',
    weight: 0.4465,
    direction: 'POSITIVE',
    rationale: 'Combined US equity look-through weight in XEQT.TO (44.65%).',
  },
  {
    sourceKey: 'CA_EQUITY',
    targetSymbol: 'XEQT.TO',
    edgeKind: 'ETF_LOOKTHROUGH',
    weight: 0.2592,
    direction: 'POSITIVE',
    rationale: 'Combined Canadian equity look-through weight in XEQT.TO (25.92%).',
  },
  {
    sourceKey: 'USDCAD_FX',
    targetSymbol: 'XEQT.TO',
    edgeKind: 'FX_UNHEDGED',
    weight: 0.7401,
    direction: 'POSITIVE',
    rationale: 'Unhedged non-CAD foreign equity allocation (74.01%) moves with USD/CAD.',
  },
  {
    sourceKey: 'FED_FUNDS',
    targetSymbol: 'XEQT.TO',
    edgeKind: 'FACTOR_DIRECT',
    weight: 0.4465,
    direction: 'MIXED',
    rationale: 'Fed rate policy reprices US equity valuations (44.65% of XEQT.TO).',
  },
  {
    sourceKey: 'BOC_POLICY_RATE',
    targetSymbol: 'XEQT.TO',
    edgeKind: 'FACTOR_DIRECT',
    weight: 0.2592,
    direction: 'MIXED',
    rationale: 'Bank of Canada rate policy drives Canadian equity allocation (25.92% of XEQT.TO).',
  },
  {
    sourceKey: 'ECB_RATE',
    targetSymbol: 'XEQT.TO',
    edgeKind: 'FACTOR_DIRECT',
    weight: 0.2441,
    direction: 'MIXED',
    rationale: 'ECB monetary policy impacts developed European equities inside XEF (24.41% intl sleeve).',
  },

  // VFV.TO verified look-through, FX, and macro baseline edges
  {
    sourceKey: 'VOO',
    targetSymbol: 'VFV.TO',
    edgeKind: 'ETF_LOOKTHROUGH',
    weight: 1.0,
    direction: 'POSITIVE',
    rationale: 'VFV.TO wraps Vanguard S&P 500 ETF (VOO) 1:1 in unhedged CAD.',
  },
  {
    sourceKey: 'US_EQUITY',
    targetSymbol: 'VFV.TO',
    edgeKind: 'ETF_LOOKTHROUGH',
    weight: 1.0,
    direction: 'POSITIVE',
    rationale: 'VFV.TO provides 100% unhedged US S&P 500 equity exposure.',
  },
  {
    sourceKey: 'USDCAD_FX',
    targetSymbol: 'VFV.TO',
    edgeKind: 'FX_UNHEDGED',
    weight: 1.0,
    direction: 'POSITIVE',
    rationale: 'VFV.TO is unhedged CAD; USD/CAD appreciation lifts CAD NAV directly.',
  },
  {
    sourceKey: 'FED_FUNDS',
    targetSymbol: 'VFV.TO',
    edgeKind: 'FACTOR_DIRECT',
    weight: 0.85,
    direction: 'MIXED',
    rationale: 'FOMC rate decisions directly reprice S&P 500 discount rates and multiples.',
  },

  // Supply chain edges (damped by SUPPLY_CHAIN_DAMPING = 0.70 at traversal)
  {
    sourceKey: 'TSM',
    targetSymbol: 'NVDA',
    edgeKind: 'SUPPLY_CHAIN',
    weight: 0.7,
    direction: 'POSITIVE',
    rationale: 'TSMC is the sole leading-edge foundry for NVIDIA flagship AI GPUs.',
  },
  {
    sourceKey: 'TSM',
    targetSymbol: 'AAPL',
    edgeKind: 'SUPPLY_CHAIN',
    weight: 0.7,
    direction: 'POSITIVE',
    rationale: 'TSMC fabricates Apple A-series and M-series custom silicon.',
  },
  {
    sourceKey: 'TSM',
    targetSymbol: 'AMD',
    edgeKind: 'SUPPLY_CHAIN',
    weight: 0.7,
    direction: 'POSITIVE',
    rationale: 'TSMC fabricates AMD EPYC CPUs and Instinct MI-series AI accelerators.',
  },
  {
    sourceKey: 'ASML',
    targetSymbol: 'TSM',
    edgeKind: 'SUPPLY_CHAIN',
    weight: 0.7,
    direction: 'POSITIVE',
    rationale: 'ASML is the exclusive supplier of EUV lithography tools required by TSMC.',
  },

  // Direct macro-to-equity factor edges
  {
    sourceKey: 'AI_CAPEX',
    targetSymbol: 'NVDA',
    edgeKind: 'FACTOR_DIRECT',
    weight: 0.9,
    direction: 'POSITIVE',
    rationale: 'Hyperscaler AI data-center capex flows directly into NVIDIA GPU demand.',
  },
  {
    sourceKey: 'AI_CAPEX',
    targetSymbol: 'AVGO',
    edgeKind: 'FACTOR_DIRECT',
    weight: 0.75,
    direction: 'POSITIVE',
    rationale: 'Broadcom supplies custom AI ASICs and high-speed Ethernet switching.',
  },
  {
    sourceKey: 'AI_CAPEX',
    targetSymbol: 'AMD',
    edgeKind: 'FACTOR_DIRECT',
    weight: 0.7,
    direction: 'POSITIVE',
    rationale: 'Hyperscaler AI spend expands demand for AMD Instinct accelerators.',
  },
  {
    sourceKey: 'US_SEMI_EXPORT',
    targetSymbol: 'NVDA',
    edgeKind: 'FACTOR_DIRECT',
    weight: 0.85,
    direction: 'NEGATIVE',
    rationale: 'US export controls directly restrict NVIDIA data-center GPU shipments.',
  },
  {
    sourceKey: 'US_SEMI_EXPORT',
    targetSymbol: 'ASML',
    edgeKind: 'FACTOR_DIRECT',
    weight: 0.75,
    direction: 'NEGATIVE',
    rationale: 'Export restrictions limit ASML DUV/EUV lithography shipments and servicing.',
  },
  {
    sourceKey: 'WTI_CRUDE',
    targetSymbol: 'CNQ.TO',
    edgeKind: 'FACTOR_DIRECT',
    weight: 0.85,
    direction: 'POSITIVE',
    rationale: 'Canadian Natural Resources cash flows track WTI/WCS crude oil realizations.',
  },
  {
    sourceKey: 'WTI_CRUDE',
    targetSymbol: 'SU.TO',
    edgeKind: 'FACTOR_DIRECT',
    weight: 0.85,
    direction: 'POSITIVE',
    rationale: 'Suncor Energy upstream oil sands margins scale with crude oil benchmarks.',
  },
  {
    sourceKey: 'WTI_CRUDE',
    targetSymbol: 'ENB.TO',
    edgeKind: 'FACTOR_DIRECT',
    weight: 0.6,
    direction: 'POSITIVE',
    rationale: 'Enbridge liquids pipeline throughput and sentiment correlate with crude prices.',
  },
  {
    sourceKey: 'BOC_POLICY_RATE',
    targetSymbol: 'RY.TO',
    edgeKind: 'FACTOR_DIRECT',
    weight: 0.75,
    direction: 'MIXED',
    rationale: 'BoC policy rate drives RBC net interest margins and credit provisioning.',
  },
  {
    sourceKey: 'BOC_POLICY_RATE',
    targetSymbol: 'TD.TO',
    edgeKind: 'FACTOR_DIRECT',
    weight: 0.75,
    direction: 'MIXED',
    rationale: 'BoC policy rate shapes TD domestic lending margins and mortgage demand.',
  },
  {
    sourceKey: 'CA_HOUSING_RATES',
    targetSymbol: 'RY.TO',
    edgeKind: 'FACTOR_DIRECT',
    weight: 0.65,
    direction: 'MIXED',
    rationale: 'Canadian residential mortgage volumes and renewal credit risk affect RY.TO.',
  },
  {
    sourceKey: 'CA_HOUSING_RATES',
    targetSymbol: 'TD.TO',
    edgeKind: 'FACTOR_DIRECT',
    weight: 0.65,
    direction: 'MIXED',
    rationale: 'Canadian housing activity and mortgage credit quality directly affect TD.TO.',
  },

  // Mega-cap US equity -> US_EQUITY basket look-through (propagates to VFV.TO & XEQT.TO)
  {
    sourceKey: 'NVDA',
    targetSymbol: 'US_EQUITY',
    edgeKind: 'ETF_LOOKTHROUGH',
    weight: 0.35,
    direction: 'POSITIVE',
    rationale: 'NVIDIA is a top-weight S&P 500 and US total-market constituent.',
  },
  {
    sourceKey: 'AAPL',
    targetSymbol: 'US_EQUITY',
    edgeKind: 'ETF_LOOKTHROUGH',
    weight: 0.35,
    direction: 'POSITIVE',
    rationale: 'Apple is a top-weight S&P 500 and US total-market constituent.',
  },
  {
    sourceKey: 'MSFT',
    targetSymbol: 'US_EQUITY',
    edgeKind: 'ETF_LOOKTHROUGH',
    weight: 0.35,
    direction: 'POSITIVE',
    rationale: 'Microsoft is a top-weight S&P 500 and US total-market constituent.',
  },
  {
    sourceKey: 'AMZN',
    targetSymbol: 'US_EQUITY',
    edgeKind: 'ETF_LOOKTHROUGH',
    weight: 0.3,
    direction: 'POSITIVE',
    rationale: 'Amazon is a mega-cap S&P 500 and US total-market constituent.',
  },
  {
    sourceKey: 'GOOGL',
    targetSymbol: 'US_EQUITY',
    edgeKind: 'ETF_LOOKTHROUGH',
    weight: 0.3,
    direction: 'POSITIVE',
    rationale: 'Alphabet is a mega-cap S&P 500 and US total-market constituent.',
  },
  {
    sourceKey: 'META',
    targetSymbol: 'US_EQUITY',
    edgeKind: 'ETF_LOOKTHROUGH',
    weight: 0.25,
    direction: 'POSITIVE',
    rationale: 'Meta Platforms is a mega-cap S&P 500 constituent.',
  },
  {
    sourceKey: 'TSLA',
    targetSymbol: 'US_EQUITY',
    edgeKind: 'ETF_LOOKTHROUGH',
    weight: 0.25,
    direction: 'POSITIVE',
    rationale: 'Tesla is a major S&P 500 constituent.',
  },
  {
    sourceKey: 'AVGO',
    targetSymbol: 'US_EQUITY',
    edgeKind: 'ETF_LOOKTHROUGH',
    weight: 0.25,
    direction: 'POSITIVE',
    rationale: 'Broadcom is a top-10 S&P 500 constituent.',
  },
  {
    sourceKey: 'JPM',
    targetSymbol: 'US_EQUITY',
    edgeKind: 'ETF_LOOKTHROUGH',
    weight: 0.25,
    direction: 'POSITIVE',
    rationale: 'JPMorgan Chase is the largest US financials constituent in S&P 500.',
  },

  // Major Canadian equity -> CA_EQUITY basket look-through (propagates to XEQT.TO)
  {
    sourceKey: 'RY.TO',
    targetSymbol: 'CA_EQUITY',
    edgeKind: 'ETF_LOOKTHROUGH',
    weight: 0.35,
    direction: 'POSITIVE',
    rationale: 'Royal Bank of Canada is the largest weight in the S&P/TSX Capped Composite (XIC).',
  },
  {
    sourceKey: 'TD.TO',
    targetSymbol: 'CA_EQUITY',
    edgeKind: 'ETF_LOOKTHROUGH',
    weight: 0.3,
    direction: 'POSITIVE',
    rationale: 'TD Bank is a top financials weight in the S&P/TSX Capped Composite (XIC).',
  },
  {
    sourceKey: 'SHOP.TO',
    targetSymbol: 'CA_EQUITY',
    edgeKind: 'ETF_LOOKTHROUGH',
    weight: 0.3,
    direction: 'POSITIVE',
    rationale: 'Shopify is the largest technology constituent in XIC / Canadian equity sleeve.',
  },
  {
    sourceKey: 'ENB.TO',
    targetSymbol: 'CA_EQUITY',
    edgeKind: 'ETF_LOOKTHROUGH',
    weight: 0.25,
    direction: 'POSITIVE',
    rationale: 'Enbridge is a top Canadian energy infrastructure weight in XIC.',
  },
  {
    sourceKey: 'CNQ.TO',
    targetSymbol: 'CA_EQUITY',
    edgeKind: 'ETF_LOOKTHROUGH',
    weight: 0.25,
    direction: 'POSITIVE',
    rationale: 'Canadian Natural Resources is a top Canadian energy weight in XIC.',
  },
  {
    sourceKey: 'SU.TO',
    targetSymbol: 'CA_EQUITY',
    edgeKind: 'ETF_LOOKTHROUGH',
    weight: 0.2,
    direction: 'POSITIVE',
    rationale: 'Suncor Energy is a major Canadian energy weight in XIC.',
  },
  {
    sourceKey: 'CSU.TO',
    targetSymbol: 'CA_EQUITY',
    edgeKind: 'ETF_LOOKTHROUGH',
    weight: 0.2,
    direction: 'POSITIVE',
    rationale: 'Constellation Software is a major Canadian technology weight in XIC.',
  },
  {
    sourceKey: 'BCE.TO',
    targetSymbol: 'CA_EQUITY',
    edgeKind: 'ETF_LOOKTHROUGH',
    weight: 0.15,
    direction: 'POSITIVE',
    rationale: 'BCE is a major Canadian telecom constituent in XIC.',
  },
];

// Static keyword rules for macro factor detection (zero dynamic RegExp)
const MACRO_KEYWORD_RULES: ReadonlyArray<{ factorId: string; pattern: RegExp }> = [
  {
    factorId: 'FED_FUNDS',
    pattern:
      /\b(?:federal\s+reserve|fomc|fed\s+(?:funds|rate|chair|policy|cuts?|hikes?|holds?|minutes)|jerome\s+powell|u\.?s\.?\s+treasury\s+yields?)\b/i,
  },
  {
    factorId: 'BOC_POLICY_RATE',
    pattern:
      /\b(?:bank\s+of\s+canada|boc\s+(?:rate|policy|cuts?|hikes?|holds?|overnight)|tiff\s+macklem|canadian\s+interest\s+rates?)\b/i,
  },
  {
    factorId: 'ECB_RATE',
    pattern:
      /\b(?:european\s+central\s+bank|ecb\s+(?:rate|policy|cuts?|hikes?|holds?)|christine\s+lagarde|eurozone\s+rates?)\b/i,
  },
  {
    factorId: 'WTI_CRUDE',
    pattern:
      /\b(?:wti\s+crude|brent\s+crude|crude\s+oil|oil\s+prices?|opec\+?|western\s+canadian\s+select|wcs\s+crude)\b/i,
  },
  {
    factorId: 'USDCAD_FX',
    pattern:
      /\b(?:usd\/?cad|canadian\s+dollar|loonie|cad\/?usd|fx\s+hedg|currency\s+translation)\b/i,
  },
  {
    factorId: 'US_SEMI_EXPORT',
    pattern:
      /\b(?:chip\s+export\s+(?:ban|curbs?|controls?|restrictions?)|semiconductor\s+export|ai\s+chip\s+restrictions?|bis\s+export|china\s+chip\s+curbs?)\b/i,
  },
  {
    factorId: 'AI_CAPEX',
    pattern:
      /\b(?:ai\s+capex|data[\s-]?center\s+(?:capex|spending|buildout)|hyperscaler\s+(?:capex|spending)|ai\s+infrastructure\s+spend|gpu\s+demand)\b/i,
  },
  {
    factorId: 'CA_HOUSING_RATES',
    pattern:
      /\b(?:canadian\s+(?:housing|mortgage|real\s+estate)|canada\s+(?:housing|mortgage)|cmhc|mortgage\s+renewals?\s+in\s+canada|osfi\s+mortgage)\b/i,
  },
];

export function seedExposureGraph(repo: NewsEngineRepo): void {
  const now = Date.now();
  const factors: MacroFactorRow[] = SEED_MACRO_FACTORS.map((f) => ({
    ...f,
    updatedAt: now,
  }));
  const profiles: TickerProfileRow[] = SEED_TICKER_PROFILES.map((p) => ({
    ...p,
    updatedAt: now,
  }));
  repo.seedExposureGraph(factors, profiles, SEED_EXPOSURE_EDGES);
}

function clampScore(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value > 1) return 1;
  return Number(value.toFixed(4));
}

function detectMatchedMacroFactors(
  title: string,
  text: string,
  clusterEmbedding: Float32Array | null | undefined,
  macroFactors: readonly MacroFactorRow[],
): Map<string, { score: number; label: string; via: 'embedding' | 'keyword' }> {
  const matched = new Map<
    string,
    { score: number; label: string; via: 'embedding' | 'keyword' }
  >();
  const combinedText = `${title}\n${text.slice(0, 1200)}`;
  const factorById = new Map<string, MacroFactorRow>();
  for (const factor of macroFactors) {
    factorById.set(factor.id, factor);
  }

  // 1. Embedding similarity match (>= 0.82)
  if (clusterEmbedding && clusterEmbedding.length > 0) {
    for (const factor of macroFactors) {
      if (!factor.embedding || factor.embedding.byteLength === 0) continue;
      const factorVec = blobToFloat32(factor.embedding);
      const sim = cosineSimilarity(clusterEmbedding, factorVec);
      if (sim >= MACRO_EMBEDDING_THRESHOLD) {
        matched.set(factor.id, {
          score: clampScore(sim),
          label: factor.label,
          via: 'embedding',
        });
      }
    }
  }

  // 2. Static keyword rules
  for (const rule of MACRO_KEYWORD_RULES) {
    if (rule.pattern.test(combinedText)) {
      const existing = matched.get(rule.factorId);
      const label = factorById.get(rule.factorId)?.label ?? rule.factorId;
      if (!existing || existing.score < 0.9) {
        matched.set(rule.factorId, {
          score: existing ? Math.max(existing.score, 0.9) : 0.9,
          label,
          via: existing ? existing.via : 'keyword',
        });
      }
    }
  }

  return matched;
}

export function mapClusterExposure(
  input: MapClusterExposureInput,
): ExposureCandidate[] {
  const macroFactors = input.macroFactors ?? SEED_MACRO_FACTORS;
  const edges = input.edges ?? SEED_EXPOSURE_EDGES;
  const trackedSet = new Set<string>(
    (input.trackedSymbols ?? []).map((s) => normalizeTickerSymbol(s)),
  );

  // Build adjacency list from sourceKey -> outgoing edges
  const outgoingBySource = new Map<string, ExposureEdgeRow[]>();
  for (const edge of edges) {
    const key = edge.sourceKey.trim().toUpperCase();
    const list = outgoingBySource.get(key) ?? [];
    list.push({
      ...edge,
      sourceKey: key,
      targetSymbol: normalizeTickerSymbol(edge.targetSymbol),
    });
    outgoingBySource.set(key, list);
  }

  const bestBySymbol = new Map<string, ExposureCandidate>();
  const registerCandidate = (candidate: ExposureCandidate): void => {
    if (VIRTUAL_BASKET_KEYS.has(candidate.symbol)) {
      return;
    }
    if (candidate.exposureScore <= 0) {
      return;
    }
    const existing = bestBySymbol.get(candidate.symbol);
    if (
      !existing ||
      candidate.exposureScore > existing.exposureScore ||
      (candidate.exposureScore === existing.exposureScore &&
        candidate.hopCount < existing.hopCount)
    ) {
      bestBySymbol.set(candidate.symbol, candidate);
    }
  };

  // Track Hop 0 and Hop 1 entities for Hop 2 propagation
  const hop0And1Entities = new Map<
    string,
    { score: number; pathLabels: string[]; hopCount: 0 | 1 }
  >();

  // ---------------------------------------------------------------------------
  // Hop 0: Direct tickers
  // ---------------------------------------------------------------------------
  for (const rawTicker of input.directTickers) {
    const symbol = normalizeTickerSymbol(rawTicker);
    if (!symbol || VIRTUAL_BASKET_KEYS.has(symbol)) continue;
    const candidate: ExposureCandidate = {
      symbol,
      hopCount: 0,
      exposureScore: 1.0,
      pathLabels: [symbol],
      mechanismSummary: `Directly named in story cluster (${symbol}).`,
      edgeKind: 'DIRECT_MENTION',
      isTracked: trackedSet.has(symbol),
    };
    registerCandidate(candidate);
    hop0And1Entities.set(symbol, {
      score: 1.0,
      pathLabels: [symbol],
      hopCount: 0,
    });
  }

  // ---------------------------------------------------------------------------
  // Hop 1: Matched macro factors -> FACTOR_DIRECT & FX_UNHEDGED
  // ---------------------------------------------------------------------------
  const matchedMacros = detectMatchedMacroFactors(
    input.title,
    input.text,
    input.clusterEmbedding,
    macroFactors,
  );

  for (const [factorId, match] of matchedMacros.entries()) {
    const outgoing = outgoingBySource.get(factorId) ?? [];
    for (const edge of outgoing) {
      if (
        edge.edgeKind !== 'FACTOR_DIRECT' &&
        edge.edgeKind !== 'FX_UNHEDGED'
      ) {
        continue;
      }
      const score = clampScore(match.score * edge.weight);
      const pathLabels = [factorId, edge.targetSymbol];
      registerCandidate({
        symbol: edge.targetSymbol,
        hopCount: 1,
        exposureScore: score,
        pathLabels,
        mechanismSummary: edge.rationale,
        edgeKind: edge.edgeKind,
        isTracked: trackedSet.has(edge.targetSymbol),
      });

      const prevEntity = hop0And1Entities.get(edge.targetSymbol);
      if (!prevEntity || score > prevEntity.score) {
        hop0And1Entities.set(edge.targetSymbol, {
          score,
          pathLabels,
          hopCount: 1,
        });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Hop 2: Supply chain (damped by 0.70 * edge.weight) & ETF look-through
  // ---------------------------------------------------------------------------
  for (const [entityKey, parent] of hop0And1Entities.entries()) {
    const outgoing = outgoingBySource.get(entityKey) ?? [];
    for (const edge of outgoing) {
      if (edge.edgeKind === 'SUPPLY_CHAIN') {
        const dampedScore = clampScore(
          parent.score * SUPPLY_CHAIN_DAMPING * edge.weight,
        );
        registerCandidate({
          symbol: edge.targetSymbol,
          hopCount: 2,
          exposureScore: dampedScore,
          pathLabels: [...parent.pathLabels, edge.targetSymbol],
          mechanismSummary: edge.rationale,
          edgeKind: 'SUPPLY_CHAIN',
          isTracked: trackedSet.has(edge.targetSymbol),
        });
      } else if (edge.edgeKind === 'ETF_LOOKTHROUGH') {
        if (VIRTUAL_BASKET_KEYS.has(edge.targetSymbol)) {
          // Propagate through basket (US_EQUITY / CA_EQUITY) to Canadian ETFs (VFV.TO / XEQT.TO)
          const basketScore = parent.score * edge.weight;
          const etfEdges = outgoingBySource.get(edge.targetSymbol) ?? [];
          for (const etfEdge of etfEdges) {
            if (etfEdge.edgeKind !== 'ETF_LOOKTHROUGH') continue;
            const etfScore = clampScore(basketScore * etfEdge.weight);
            registerCandidate({
              symbol: etfEdge.targetSymbol,
              hopCount: 2,
              exposureScore: etfScore,
              pathLabels: [
                ...parent.pathLabels,
                edge.targetSymbol,
                etfEdge.targetSymbol,
              ],
              mechanismSummary: `${edge.rationale} ${etfEdge.rationale}`,
              edgeKind: 'ETF_LOOKTHROUGH',
              isTracked: trackedSet.has(etfEdge.targetSymbol),
            });
          }
        } else {
          // Direct underlying ETF -> wrapper ETF look-through (e.g. VOO -> VFV.TO, XTOT -> XEQT.TO)
          const etfScore = clampScore(parent.score * edge.weight);
          registerCandidate({
            symbol: edge.targetSymbol,
            hopCount: 2,
            exposureScore: etfScore,
            pathLabels: [...parent.pathLabels, edge.targetSymbol],
            mechanismSummary: edge.rationale,
            edgeKind: 'ETF_LOOKTHROUGH',
            isTracked: trackedSet.has(edge.targetSymbol),
          });
        }
      }
    }
  }

  let results = Array.from(bestBySymbol.values());
  if (input.filterToTracked && trackedSet.size > 0) {
    results = results.filter((c) => c.isTracked);
  }

  results.sort((a, b) => {
    const boostA = a.isTracked ? 0.05 : 0;
    const boostB = b.isTracked ? 0.05 : 0;
    const rankDiff = b.exposureScore + boostB - (a.exposureScore + boostA);
    if (Math.abs(rankDiff) > 1e-6) return rankDiff;
    if (a.hopCount !== b.hopCount) return a.hopCount - b.hopCount;
    return a.symbol.localeCompare(b.symbol);
  });

  return results;
}

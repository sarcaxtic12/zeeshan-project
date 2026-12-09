import {
  FUNDS,
  TICKERS,
  normalizeTickerSymbol,
  type CompanyProfile,
  type FundProfile,
  type HoldingAction,
  type InsiderTrade,
  type InstitutionalHolding,
  type Sec8kFilingEvent,
} from '@meridian/shared';
import { XMLParser } from 'fast-xml-parser';
import {
  DEFAULT_SEC_USER_AGENT,
  TokenBucketRateLimiter,
  fetchSecJson,
  fetchSecText,
  type SecFetchDeps,
} from './rateLimiter.js';
import type { Sec8kItemDefinition } from './types.js';

export const SEC_13F_LAG_NOTICE =
  'SEC Form 13F filings are delayed up to 45 days after quarter-end.';

export const SEC_8K_ATOM_FEED_URL =
  'https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=8-K&company=&dateb=&owner=include&start=0&count=40&output=atom';

export const SEC_8K_ITEM_CATALOG: Record<string, Sec8kItemDefinition> = {
  '1.01': {
    code: '1.01',
    label: 'Entry into a Material Definitive Agreement',
    severity: 'HIGH',
  },
  '1.02': {
    code: '1.02',
    label: 'Termination of a Material Definitive Agreement',
    severity: 'HIGH',
  },
  '1.03': {
    code: '1.03',
    label: 'Bankruptcy or Receivership',
    severity: 'CRITICAL',
  },
  '1.05': {
    code: '1.05',
    label: 'Material Cybersecurity Incidents',
    severity: 'CRITICAL',
  },
  '2.01': {
    code: '2.01',
    label: 'Completion of Acquisition or Disposition of Assets',
    severity: 'HIGH',
  },
  '2.02': {
    code: '2.02',
    label: 'Results of Operations and Financial Condition (Earnings)',
    severity: 'HIGH',
  },
  '2.04': {
    code: '2.04',
    label: 'Triggering Events Accelerating Direct Financial Obligation',
    severity: 'HIGH',
  },
  '2.05': {
    code: '2.05',
    label: 'Exit or Disposal Activities (Restructuring / Workforce Reduction)',
    severity: 'HIGH',
  },
  '2.06': {
    code: '2.06',
    label: 'Material Impairments',
    severity: 'HIGH',
  },
  '3.01': {
    code: '3.01',
    label: 'Notice of Delisting or Listing Rule Non-Compliance',
    severity: 'CRITICAL',
  },
  '4.01': {
    code: '4.01',
    label: 'Changes in Registrant’s Certifying Accountant',
    severity: 'HIGH',
  },
  '4.02': {
    code: '4.02',
    label: 'Non-Reliance on Previously Issued Financial Statements (Restatement)',
    severity: 'CRITICAL',
  },
  '5.01': {
    code: '5.01',
    label: 'Changes in Control of Registrant',
    severity: 'CRITICAL',
  },
  '5.02': {
    code: '5.02',
    label: 'Departure/Election of Directors or Principal Officers (CEO/CFO)',
    severity: 'CRITICAL',
  },
  '7.01': {
    code: '7.01',
    label: 'Regulation FD Disclosure',
    severity: 'MEDIUM',
  },
  '8.01': {
    code: '8.01',
    label: 'Other Material Events',
    severity: 'MEDIUM',
  },
  '9.01': {
    code: '9.01',
    label: 'Financial Statements and Exhibits',
    severity: 'MEDIUM',
  },
};

const SEVERITY_RANK: Record<'CRITICAL' | 'HIGH' | 'MEDIUM', number> = {
  CRITICAL: 3,
  HIGH: 2,
  MEDIUM: 1,
};

/**
 * Extract and decode SEC Form 8-K Item numbers (e.g. `5.02`, `4.02`, `1.05`, `2.02`, `1.01`)
 * from raw text or submissions `items` strings, returning labels and highest severity.
 */
export function decodeSec8kItems(rawInput: string | readonly string[]): {
  itemCodes: string[];
  itemLabels: string[];
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM';
} {
  const combined = Array.isArray(rawInput)
    ? rawInput.join(' ')
    : String(rawInput ?? '');
  const matches = combined.match(/\b([1-9]\.0[1-9])\b/g) ?? [];
  const uniqueCodes = Array.from(new Set(matches));

  if (uniqueCodes.length === 0) {
    return {
      itemCodes: ['8.01'],
      itemLabels: [SEC_8K_ITEM_CATALOG['8.01'].label],
      severity: 'MEDIUM',
    };
  }

  // Filter out pure exhibit-only 9.01 when a substantive item code is also present
  const substantive =
    uniqueCodes.length > 1
      ? uniqueCodes.filter((c) => c !== '9.01')
      : uniqueCodes;

  const itemLabels: string[] = [];
  let maxSeverity: 'CRITICAL' | 'HIGH' | 'MEDIUM' = 'MEDIUM';

  for (const code of substantive) {
    const def = SEC_8K_ITEM_CATALOG[code];
    if (def) {
      itemLabels.push(def.label);
      if (SEVERITY_RANK[def.severity] > SEVERITY_RANK[maxSeverity]) {
        maxSeverity = def.severity;
      }
    } else {
      itemLabels.push(`Item ${code}`);
    }
  }

  return {
    itemCodes: substantive,
    itemLabels,
    severity: maxSeverity,
  };
}

export interface EdgarFilingRecord {
  accessionNumber: string;
  filingDate: string;
  reportDate: string;
  acceptanceDateTime?: string;
  form: string;
  items?: string[];
  primaryDocument: string;
  primaryDocDescription: string;
  edgarUrl: string;
  rawXmlUrl: string;
}

export interface EdgarSubmissionsPayload {
  cik?: string;
  name?: string;
  tickers?: string[];
  filings?: {
    recent?: {
      accessionNumber?: string[];
      filingDate?: string[];
      reportDate?: string[];
      acceptanceDateTime?: string[];
      form?: string[];
      items?: Array<string | string[]>;
      primaryDocument?: string[];
      primaryDocDescription?: string[];
    };
  };
}

export interface Form4ParseMeta {
  symbol?: string;
  accessionNumber?: string;
  filingDate?: string;
  edgarUrl?: string;
}

export interface ThirteenFParseMeta {
  fundId: string;
  fundName: string;
  fundCik: string;
  reportPeriod: string;
  filingDate: string;
  accessionNumber?: string;
  edgarUrl?: string;
  valueUnit?: 'auto' | 'thousands' | 'dollars';
}

export interface Parsed13DResult extends InstitutionalHolding {
  ownershipPct?: number;
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  trimValues: true,
  parseTagValue: true,
  isArray: (tagName) =>
    tagName === 'nonDerivativeTransaction' ||
    tagName === 'derivativeTransaction' ||
    tagName === 'reportingOwner' ||
    tagName === 'infoTable' ||
    tagName === 'entry',
});

export function formatCik10(cik: string | number): string {
  const digits = String(cik).replace(/\D/g, '');
  if (digits.length === 0) {
    return '0000000000';
  }
  return digits.padStart(10, '0').slice(-10);
}

export function stripLeadingZerosCik(cik: string | number): string {
  const digits = String(cik).replace(/\D/g, '').replace(/^0+/, '');
  return digits.length > 0 ? digits : '0';
}

export function buildEdgarArchiveUrl(
  cik: string | number,
  accessionNumber: string,
  documentPath: string,
): string {
  const cikNum = stripLeadingZerosCik(cik);
  const accNoDashes = accessionNumber.replace(/-/g, '');
  const cleanDoc = documentPath.replace(/^\/+/, '');
  return `https://www.sec.gov/Archives/edgar/data/${cikNum}/${accNoDashes}/${cleanDoc}`;
}

export function stripXsltPrefix(primaryDocument: string): string {
  return primaryDocument.replace(/^xsl[^/]+\//i, '');
}

function readXmlString(node: unknown): string {
  if (node === null || node === undefined) {
    return '';
  }
  if (
    typeof node === 'string' ||
    typeof node === 'number' ||
    typeof node === 'boolean'
  ) {
    return String(node).trim();
  }
  if (typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    if ('value' in obj) {
      return readXmlString(obj.value);
    }
    if ('#text' in obj) {
      return readXmlString(obj['#text']);
    }
  }
  return '';
}

function readXmlNumber(node: unknown): number | undefined {
  const raw = readXmlString(node);
  if (!raw) {
    return undefined;
  }
  const cleaned = raw.replace(/[$,\s]/g, '');
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : undefined;
}

function readXmlBoolean(node: unknown): boolean {
  const raw = readXmlString(node).toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'y';
}

function normalizeSymbol(raw?: string): string {
  if (!raw) {
    return '';
  }
  const upper = raw.trim().toUpperCase();
  if (upper === 'BRK.B' || upper === 'BRK-B' || upper === 'BRKB') {
    return 'BRK-B';
  }
  if (upper === 'GOOG') {
    return 'GOOGL';
  }
  return normalizeTickerSymbol(upper);
}

function normalizeCompanyName(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/&AMP;/g, '&')
    .replace(
      /\b(INCORPORATED|INC|CORPORATION|CORP|COMPANY|CO|LIMITED|LTD|PLC|LLC|LP|NV|SA|AG|HOLDINGS|HOLDING|GROUP|CLASS [ABC]|CL [ABC]|COM|COMMON STOCK|SHS|NEW|DEL)\b/g,
      ' ',
    )
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

const CUSIP_TO_SYMBOL = new Map<string, string>([
  ['67066G104', 'NVDA'],
  ['037833100', 'AAPL'],
  ['594918104', 'MSFT'],
  ['023135106', 'AMZN'],
  ['02079K305', 'GOOGL'],
  ['02079K107', 'GOOGL'],
  ['30303M102', 'META'],
  ['11135F101', 'AVGO'],
  ['88160R101', 'TSLA'],
  ['084670702', 'BRK-B'],
  ['931142103', 'WMT'],
  ['532457108', 'LLY'],
  ['46625H100', 'JPM'],
  ['92826C839', 'V'],
  ['68389X105', 'ORCL'],
  ['30231G102', 'XOM'],
  ['57636Q104', 'MA'],
  ['22160K105', 'COST'],
  ['91324P102', 'UNH'],
  ['64110L106', 'NFLX'],
  ['478160104', 'JNJ'],
  ['437076102', 'HD'],
  ['742718109', 'PG'],
  ['00287Y109', 'ABBV'],
  ['060505104', 'BAC'],
  ['79466L302', 'CRM'],
  ['166764100', 'CVX'],
  ['191216100', 'KO'],
  ['58933Y105', 'MRK'],
  ['007903107', 'AMD'],
  ['713448108', 'PEP'],
  ['00724F101', 'ADBE'],
  ['17275R102', 'CSCO'],
  ['458140100', 'INTC'],
  ['69608A108', 'PLTR'],
  ['22788C105', 'CRWD'],
  ['697435105', 'PANW'],
  ['040413106', 'ANET'],
  ['03831W108', 'APP'],
  ['654106103', 'NKE'],
  ['70450Y103', 'PYPL'],
  ['855244109', 'SBUX'],
  ['097023105', 'BA'],
  ['717081103', 'PFE'],
  ['949746101', 'WFC'],
  ['172967424', 'C'],
  ['38141G104', 'GS'],
  ['025816109', 'AXP'],
  ['09247X101', 'BLK'],
  ['81762P102', 'NOW'],
  ['46120E602', 'ISRG'],
  ['747525103', 'QCOM'],
  ['595112103', 'MU'],
  ['539830109', 'LMT'],
  ['75513E101', 'RTX'],
  ['90353T100', 'UBER'],
  ['09857L108', 'BKNG'],
]);

const normalizedTickerLookup = new Map<string, CompanyProfile>();
const tickerBySymbol = new Map<string, CompanyProfile>();
const tickerByCik = new Map<string, CompanyProfile>();

for (const ticker of TICKERS) {
  const canonical = normalizeSymbol(ticker.symbol);
  tickerBySymbol.set(canonical, ticker);
  if (ticker.cik) {
    tickerByCik.set(formatCik10(ticker.cik), ticker);
  }
  const nameKey = normalizeCompanyName(ticker.name);
  if (nameKey) {
    normalizedTickerLookup.set(nameKey, ticker);
  }
  for (const alias of ticker.aliases) {
    const aliasKey = normalizeCompanyName(alias);
    if (
      aliasKey &&
      aliasKey.length >= 3 &&
      !normalizedTickerLookup.has(aliasKey)
    ) {
      normalizedTickerLookup.set(aliasKey, ticker);
    }
  }
}

export function matchIssuerToTicker(
  nameOfIssuer?: string,
  cusip?: string,
  symbolHint?: string,
  cikHint?: string,
): CompanyProfile | undefined {
  if (symbolHint) {
    const byHint = tickerBySymbol.get(normalizeSymbol(symbolHint));
    if (byHint) {
      return byHint;
    }
  }
  if (cikHint) {
    const byCik = tickerByCik.get(formatCik10(cikHint));
    if (byCik) {
      return byCik;
    }
  }
  if (cusip) {
    const cleanCusip = cusip.trim().toUpperCase();
    const mappedSym = CUSIP_TO_SYMBOL.get(cleanCusip);
    if (mappedSym) {
      return tickerBySymbol.get(mappedSym);
    }
  }
  if (nameOfIssuer) {
    const clean = normalizeCompanyName(nameOfIssuer);
    if (clean) {
      const direct = normalizedTickerLookup.get(clean);
      if (direct) {
        return direct;
      }
      for (const [key, profile] of normalizedTickerLookup.entries()) {
        if (
          key.length >= 5 &&
          (clean === key ||
            clean.startsWith(`${key} `) ||
            key.startsWith(`${clean} `))
        ) {
          return profile;
        }
      }
    }
  }
  return undefined;
}

/**
 * Parse SEC EDGAR 8-K Atom feed XML into decoded `Sec8kFilingEvent[]` records.
 */
export function parseSec8kAtomFeed(atomXml: string): Sec8kFilingEvent[] {
  if (!atomXml || !atomXml.trim()) {
    return [];
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = xmlParser.parse(atomXml) as Record<string, unknown>;
  } catch {
    return [];
  }

  const feed = (parsed.feed ?? parsed) as Record<string, unknown>;
  const rawEntries = Array.isArray(feed.entry)
    ? feed.entry
    : feed.entry
      ? [feed.entry]
      : [];

  const events: Sec8kFilingEvent[] = [];
  for (const item of rawEntries) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    const title = readXmlString(entry.title);
    const summaryText = readXmlString(entry.summary).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const updated = readXmlString(entry.updated) || new Date().toISOString();
    const idRaw = readXmlString(entry.id);

    // SEC Atom title format: "8-K - NVIDIA CORP (0001045810) (Filer)"
    const cikMatch = /\((\d{10})\)/.exec(title);
    const nameMatch = /^8-K(?:\/A)?\s*-\s*(.+?)\s*\(\d{10}\)/i.exec(title);
    const cik = cikMatch ? cikMatch[1] : '';
    const companyName = nameMatch ? nameMatch[1].trim() : title;

    const matchedProfile = matchIssuerToTicker(companyName, undefined, undefined, cik);
    if (!matchedProfile) {
      continue;
    }

    const accMatch =
      /accession-number=([\d-]+)/i.exec(idRaw) ??
      /(\d{10}-\d{2}-\d{6})/.exec(summaryText) ??
      /(\d{10}-\d{2}-\d{6})/.exec(idRaw);
    const accessionNumber = accMatch
      ? accMatch[1]
      : `8k-${matchedProfile.symbol}-${updated.slice(0, 19)}`;

    let edgarUrl = '';
    const linkNode = entry.link;
    if (linkNode && typeof linkNode === 'object') {
      const linkObj = Array.isArray(linkNode) ? linkNode[0] : linkNode;
      if (linkObj && typeof linkObj === 'object') {
        edgarUrl = String((linkObj as Record<string, unknown>)['@_href'] ?? '');
      }
    }
    if (!edgarUrl) {
      edgarUrl = `https://www.sec.gov/edgar/browse/?CIK=${formatCik10(matchedProfile.cik)}`;
    }

    const decoded = decodeSec8kItems(`${title} ${summaryText}`);
    const filingDate = updated.slice(0, 10);

    events.push({
      id: accessionNumber,
      symbol: matchedProfile.symbol,
      cik: formatCik10(matchedProfile.cik),
      companyName: matchedProfile.name,
      itemCodes: decoded.itemCodes,
      itemLabels: decoded.itemLabels,
      severity: decoded.severity,
      filingDate,
      acceptedAt: updated,
      edgarUrl,
      summary: `${matchedProfile.symbol} filed Form 8-K (${decoded.itemCodes.map((c) => `Item ${c}`).join(', ')}: ${decoded.itemLabels.join('; ')}).`,
      provenance: 'live',
      asOf: updated,
    });
  }

  return events;
}

function mapForm4TransactionType(
  codeRaw: string,
  acquiredDisposedRaw?: string,
): InsiderTrade['transactionType'] | null {
  const code = codeRaw.trim().toUpperCase();
  if (code === 'P') {
    return 'BUY';
  }
  if (code === 'S' || code === 'D' || code === 'F') {
    return 'SELL';
  }
  if (code === 'A') {
    return 'GRANT';
  }
  if (code === 'M' || code === 'C' || code === 'X') {
    return 'OPTION_EXERCISE';
  }
  if (code === 'G' || code === 'J' || code === 'W' || code === 'Z') {
    return null;
  }
  const ad = (acquiredDisposedRaw ?? '').trim().toUpperCase();
  if (ad === 'A') {
    return 'GRANT';
  }
  if (ad === 'D') {
    return 'SELL';
  }
  return null;
}

function extractOwnerRole(owner: Record<string, unknown>): string {
  const rel = (owner.reportingOwnerRelationship ?? {}) as Record<
    string,
    unknown
  >;
  const officerTitle = readXmlString(rel.officerTitle);
  if (officerTitle) {
    return officerTitle;
  }
  const roles: string[] = [];
  if (readXmlBoolean(rel.isDirector)) {
    roles.push('Director');
  }
  if (readXmlBoolean(rel.isOfficer)) {
    roles.push('Officer');
  }
  if (readXmlBoolean(rel.isTenPercentOwner)) {
    roles.push('10% Owner');
  }
  if (readXmlBoolean(rel.isOther)) {
    const otherText = readXmlString(rel.otherText);
    roles.push(otherText || 'Other');
  }
  return roles.length > 0 ? roles.join(' / ') : 'Insider';
}

export function parseForm4Xml(
  xml: string,
  meta: Form4ParseMeta = {},
): InsiderTrade[] {
  if (!xml || !xml.trim()) {
    return [];
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = xmlParser.parse(xml) as Record<string, unknown>;
  } catch {
    return [];
  }

  const doc = (parsed.ownershipDocument ?? parsed) as Record<string, unknown>;
  if (!doc || typeof doc !== 'object') {
    return [];
  }

  const issuer = (doc.issuer ?? {}) as Record<string, unknown>;
  const rawSymbol =
    meta.symbol ?? readXmlString(issuer.issuerTradingSymbol) ?? '';
  const symbol = normalizeSymbol(rawSymbol);
  if (!symbol) {
    return [];
  }

  const ownersRaw = Array.isArray(doc.reportingOwner)
    ? doc.reportingOwner
    : doc.reportingOwner
      ? [doc.reportingOwner]
      : [];
  const primaryOwner = (ownersRaw[0] ?? {}) as Record<string, unknown>;
  const ownerId = (primaryOwner.reportingOwnerId ?? {}) as Record<
    string,
    unknown
  >;
  const insiderName =
    readXmlString(ownerId.rptOwnerName).replace(/\s+/g, ' ') ||
    'Reporting Insider';
  const role = extractOwnerRole(primaryOwner);

  const filingDate =
    meta.filingDate ||
    readXmlString(doc.periodOfReport) ||
    new Date().toISOString().slice(0, 10);

  const nonDerivTable = (doc.nonDerivativeTable ?? {}) as Record<
    string,
    unknown
  >;
  const nonDerivTxs = Array.isArray(nonDerivTable.nonDerivativeTransaction)
    ? nonDerivTable.nonDerivativeTransaction
    : nonDerivTable.nonDerivativeTransaction
      ? [nonDerivTable.nonDerivativeTransaction]
      : [];

  const derivTable = (doc.derivativeTable ?? {}) as Record<string, unknown>;
  const derivTxs = Array.isArray(derivTable.derivativeTransaction)
    ? derivTable.derivativeTransaction
    : derivTable.derivativeTransaction
      ? [derivTable.derivativeTransaction]
      : [];

  const results: InsiderTrade[] = [];
  const accKey =
    meta.accessionNumber ?? `${filingDate}-${insiderName.slice(0, 12)}`;

  const processTransaction = (
    tx: Record<string, unknown>,
    index: number,
    isDerivative: boolean,
  ) => {
    const coding = (tx.transactionCoding ?? {}) as Record<string, unknown>;
    const amounts = (tx.transactionAmounts ?? {}) as Record<string, unknown>;
    const postAmounts = (tx.postTransactionAmounts ?? {}) as Record<
      string,
      unknown
    >;

    const txCode = readXmlString(coding.transactionCode);
    const adCode = readXmlString(amounts.transactionAcquiredDisposedCode);
    const transactionType = mapForm4TransactionType(txCode, adCode);
    if (!transactionType) {
      return;
    }

    if (isDerivative && transactionType !== 'OPTION_EXERCISE') {
      return;
    }

    const shares =
      readXmlNumber(amounts.transactionShares) ??
      readXmlNumber(
        (tx.underlyingSecurity as Record<string, unknown> | undefined)
          ?.underlyingSecurityShares,
      ) ??
      0;
    if (!Number.isFinite(shares) || shares <= 0) {
      return;
    }

    const priceUsd =
      readXmlNumber(amounts.transactionPricePerShare) ??
      readXmlNumber(
        tx.conversionOrExercisePrice as Record<string, unknown> | undefined,
      ) ??
      0;

    const totalValueUsd = Math.round(shares * priceUsd * 100) / 100;
    const sharesOwnedAfter = readXmlNumber(
      postAmounts.sharesOwnedFollowingTransaction,
    );
    const transactionDate = readXmlString(tx.transactionDate) || filingDate;

    results.push({
      id: `form4-${symbol}-${accKey}-${isDerivative ? 'd' : 'n'}${index}`,
      symbol,
      insiderName,
      role,
      transactionType,
      shares: Math.round(shares),
      priceUsd: Math.round(priceUsd * 100) / 100,
      totalValueUsd,
      sharesOwnedAfter:
        sharesOwnedAfter !== undefined
          ? Math.round(sharesOwnedAfter)
          : undefined,
      transactionDate,
      filingDate,
      formType: 'Form 4',
      edgarUrl: meta.edgarUrl,
      provenance: 'live',
      asOf: filingDate,
    });
  };

  nonDerivTxs.forEach((tx, idx) => {
    if (tx && typeof tx === 'object') {
      processTransaction(tx as Record<string, unknown>, idx, false);
    }
  });

  if (results.length === 0 && derivTxs.length > 0) {
    derivTxs.forEach((tx, idx) => {
      if (tx && typeof tx === 'object') {
        processTransaction(tx as Record<string, unknown>, idx, true);
      }
    });
  }

  return results;
}

function detect13FValueMultiplier(
  rows: Array<{ rawValue: number; shares: number; matched?: CompanyProfile }>,
  filingDate: string,
  valueUnit: 'auto' | 'thousands' | 'dollars',
): number {
  if (valueUnit === 'thousands') {
    return 1000;
  }
  if (valueUnit === 'dollars') {
    return 1;
  }

  let ratioVotesThousands = 0;
  let ratioVotesDollars = 0;

  for (const row of rows) {
    if (row.shares <= 0 || row.rawValue <= 0) {
      continue;
    }
    const impliedPrice = row.rawValue / row.shares;
    const refPrice = row.matched?.baselinePrice ?? 0;
    if (row.matched && refPrice > 0) {
      const distDollars = Math.abs(
        Math.log10(Math.max(1e-6, impliedPrice / refPrice)),
      );
      const distThousands = Math.abs(
        Math.log10(Math.max(1e-6, (impliedPrice * 1000) / refPrice)),
      );
      if (distThousands < distDollars) {
        ratioVotesThousands += 1;
      } else {
        ratioVotesDollars += 1;
      }
    } else if (impliedPrice < 0.5) {
      ratioVotesThousands += 1;
    } else if (impliedPrice > 2) {
      ratioVotesDollars += 1;
    }
  }

  if (ratioVotesThousands > ratioVotesDollars) {
    return 1000;
  }
  if (ratioVotesDollars > ratioVotesThousands) {
    return 1;
  }
  return filingDate < '2023-01-03' ? 1000 : 1;
}

export function parse13FInfoTableXml(
  xml: string,
  meta: ThirteenFParseMeta,
): InstitutionalHolding[] {
  if (!xml || !xml.trim()) {
    return [];
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = xmlParser.parse(xml) as Record<string, unknown>;
  } catch {
    return [];
  }

  const root = (parsed.informationTable ?? parsed) as Record<string, unknown>;
  const rawRows = Array.isArray(root.infoTable)
    ? root.infoTable
    : root.infoTable
      ? [root.infoTable]
      : [];

  if (rawRows.length === 0) {
    return [];
  }

  interface ParsedRow {
    nameOfIssuer: string;
    cusip: string;
    rawValue: number;
    shares: number;
    matched?: CompanyProfile;
  }

  const equityRows: ParsedRow[] = [];

  for (const item of rawRows) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const row = item as Record<string, unknown>;
    const putCall = readXmlString(row.putCall);
    if (putCall) {
      continue;
    }

    const shrsNode = (row.shrsOrPrnAmt ?? {}) as Record<string, unknown>;
    const amtType = readXmlString(shrsNode.sshPrnamtType).toUpperCase();
    if (amtType && amtType !== 'SH') {
      continue;
    }

    const shares = readXmlNumber(shrsNode.sshPrnamt) ?? 0;
    const rawValue = readXmlNumber(row.value) ?? 0;
    if (shares <= 0 && rawValue <= 0) {
      continue;
    }

    const nameOfIssuer = readXmlString(row.nameOfIssuer);
    const cusip = readXmlString(row.cusip);
    const matched = matchIssuerToTicker(nameOfIssuer, cusip);

    equityRows.push({
      nameOfIssuer,
      cusip,
      rawValue,
      shares,
      matched,
    });
  }

  if (equityRows.length === 0) {
    return [];
  }

  const multiplier = detect13FValueMultiplier(
    equityRows,
    meta.filingDate,
    meta.valueUnit ?? 'auto',
  );

  let totalPortfolioUsd = 0;
  for (const row of equityRows) {
    totalPortfolioUsd += row.rawValue * multiplier;
  }

  const aggregated = new Map<
    string,
    { profile: CompanyProfile; shares: number; valueUsd: number }
  >();

  for (const row of equityRows) {
    if (!row.matched) {
      continue;
    }
    const sym = normalizeSymbol(row.matched.symbol);
    const existing = aggregated.get(sym);
    const rowValUsd = row.rawValue * multiplier;
    if (existing) {
      existing.shares += row.shares;
      existing.valueUsd += rowValUsd;
    } else {
      aggregated.set(sym, {
        profile: row.matched,
        shares: row.shares,
        valueUsd: rowValUsd,
      });
    }
  }

  const fundCik = formatCik10(meta.fundCik);
  const results: InstitutionalHolding[] = [];

  for (const [symbol, entry] of aggregated.entries()) {
    const valueUsd = Math.round(entry.valueUsd);
    const valueUsdThousands = Math.round(valueUsd / 1000);
    const portfolioPct =
      totalPortfolioUsd > 0
        ? Math.round((valueUsd / totalPortfolioUsd) * 10_000) / 100
        : 0;

    results.push({
      id: `13f-${meta.fundId}-${symbol}-${meta.reportPeriod}`,
      fundId: meta.fundId,
      fundName: meta.fundName,
      fundCik,
      symbol,
      companyName: entry.profile.name,
      action: 'HELD',
      shares: Math.round(entry.shares),
      sharesChange: 0,
      sharesChangePct: 0,
      valueUsdThousands,
      valueUsd,
      portfolioPct,
      reportPeriod: meta.reportPeriod,
      filingDate: meta.filingDate,
      filingType: '13F-HR',
      edgarUrl: meta.edgarUrl,
      provenance: 'live',
      asOf: meta.filingDate,
    });
  }

  return results.sort((a, b) => b.valueUsd - a.valueUsd);
}

export function diff13FHoldings(
  current: InstitutionalHolding[],
  previous: InstitutionalHolding[],
): InstitutionalHolding[] {
  const prevBySymbol = new Map<string, InstitutionalHolding>();
  for (const item of previous) {
    prevBySymbol.set(item.symbol, item);
  }

  const currBySymbol = new Map<string, InstitutionalHolding>();
  const output: InstitutionalHolding[] = [];

  for (const curr of current) {
    currBySymbol.set(curr.symbol, curr);
    const prev = prevBySymbol.get(curr.symbol);
    if (!prev || prev.shares <= 0) {
      output.push({
        ...curr,
        action: 'NEW',
        sharesChange: curr.shares,
        sharesChangePct: 100,
      });
      continue;
    }

    const sharesChange = curr.shares - prev.shares;
    const sharesChangePct =
      prev.shares > 0
        ? Math.round((sharesChange / prev.shares) * 10_000) / 100
        : 0;

    let action: HoldingAction = 'HELD';
    if (sharesChange > 0 && Math.abs(sharesChangePct) >= 0.1) {
      action = 'INCREASED';
    } else if (sharesChange < 0 && Math.abs(sharesChangePct) >= 0.1) {
      action = 'REDUCED';
    }

    output.push({
      ...curr,
      action,
      sharesChange,
      sharesChangePct,
    });
  }

  const reportPeriod =
    current[0]?.reportPeriod ?? previous[0]?.reportPeriod ?? '';
  const filingDate = current[0]?.filingDate ?? previous[0]?.filingDate ?? '';
  const edgarUrl = current[0]?.edgarUrl ?? previous[0]?.edgarUrl;

  for (const prev of previous) {
    if (!currBySymbol.has(prev.symbol) && prev.shares > 0) {
      output.push({
        ...prev,
        id: `13f-${prev.fundId}-${prev.symbol}-${reportPeriod}-exit`,
        action: 'EXITED',
        shares: 0,
        sharesChange: -prev.shares,
        sharesChangePct: -100,
        valueUsdThousands: 0,
        valueUsd: 0,
        portfolioPct: 0,
        reportPeriod,
        filingDate,
        edgarUrl,
      });
    }
  }

  return output.sort((a, b) => b.valueUsd - a.valueUsd);
}

export function extract13DGOwnershipPct(
  documentText: string,
): number | undefined {
  if (!documentText) {
    return undefined;
  }
  const stripped = documentText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const patterns = [
    /PERCENT OF CLASS REPRESENTED BY AMOUNT IN ROW[^%]{0,80}?(\d{1,2}(?:\.\d{1,2})?)\s*%/i,
    /AGGREGATE AMOUNT BENEFICIALLY OWNED[^%]{0,200}?(\d{1,2}(?:\.\d{1,2})?)\s*%/i,
    /(\d{1,2}(?:\.\d{1,2})?)\s*%\s*(?:of the (?:outstanding|class|common))/i,
  ];
  for (const regex of patterns) {
    const match = stripped.match(regex);
    if (match?.[1]) {
      const pct = Number(match[1]);
      if (Number.isFinite(pct) && pct > 0 && pct <= 100) {
        return pct;
      }
    }
  }
  return undefined;
}

export function extract13DGFilerName(documentText: string): string | undefined {
  if (!documentText) {
    return undefined;
  }
  const stripped = documentText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const match = stripped.match(
    /NAMES?\s+OF\s+REPORTING\s+PERSONS?(?:\s+I\.R\.S\.\s+IDENTIFICATION[^:]*)?[:\s]+([A-Za-z0-9 ,.&'-]{3,70}?)(?=\s+(?:CHECK|SEC|SOURCE|CITIZENSHIP|2\.|3\.|\(a\)))/i,
  );
  if (match?.[1]) {
    const cleaned = match[1].trim();
    if (
      cleaned.length >= 3 &&
      !/^(item|check|box|not applicable)/i.test(cleaned)
    ) {
      return cleaned;
    }
  }
  return undefined;
}

export function getLatest13FQuarter(now = new Date()): {
  reportPeriod: string;
  filingDate: string;
} {
  const year = now.getUTCFullYear();
  return {
    reportPeriod: `${year}-09-30`,
    filingDate: `${year}-11-14`,
  };
}

export interface EdgarAdapterOptions {
  userAgent?: string;
  rateLimiter?: TokenBucketRateLimiter;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export class EdgarAdapter {
  private readonly deps: SecFetchDeps;

  constructor(options: EdgarAdapterOptions = {}) {
    this.deps = {
      rateLimiter:
        options.rateLimiter ??
        new TokenBucketRateLimiter({ maxRequestsPerSecond: 8 }),
      userAgent: options.userAgent ?? DEFAULT_SEC_USER_AGENT,
      fetchImpl: options.fetchImpl,
      timeoutMs: options.timeoutMs ?? 12_000,
      retry: {
        maxRetries: 2,
        baseDelayMs: 350,
        maxDelayMs: 4000,
      },
    };
  }

  public async fetchSubmissions(
    cik: string | number,
  ): Promise<{ entityName: string; filings: EdgarFilingRecord[] }> {
    const cik10 = formatCik10(cik);
    const url = `https://data.sec.gov/submissions/CIK${cik10}.json`;
    const payload = await fetchSecJson<EdgarSubmissionsPayload>(url, this.deps);

    const recent = payload.filings?.recent;
    const forms = recent?.form ?? [];
    const accessions = recent?.accessionNumber ?? [];
    const filingDates = recent?.filingDate ?? [];
    const reportDates = recent?.reportDate ?? [];
    const acceptanceDateTimes = recent?.acceptanceDateTime ?? [];
    const itemsArr = recent?.items ?? [];
    const primaryDocs = recent?.primaryDocument ?? [];
    const descriptions = recent?.primaryDocDescription ?? [];

    const filings: EdgarFilingRecord[] = [];
    for (let i = 0; i < forms.length; i += 1) {
      const form = (forms[i] ?? '').trim();
      const accessionNumber = (accessions[i] ?? '').trim();
      const primaryDocument = (primaryDocs[i] ?? '').trim();
      if (!form || !accessionNumber) {
        continue;
      }
      const rawDoc = stripXsltPrefix(primaryDocument);
      const rawItems = itemsArr[i];
      const normalizedItems = Array.isArray(rawItems)
        ? rawItems.map(String)
        : typeof rawItems === 'string' && rawItems.length > 0
          ? rawItems.split(',').map((s) => s.trim())
          : undefined;

      filings.push({
        accessionNumber,
        filingDate: (filingDates[i] ?? '').trim(),
        reportDate: (reportDates[i] ?? filingDates[i] ?? '').trim(),
        acceptanceDateTime: (acceptanceDateTimes[i] ?? '').trim() || undefined,
        form,
        items: normalizedItems,
        primaryDocument,
        primaryDocDescription: (descriptions[i] ?? '').trim(),
        edgarUrl: buildEdgarArchiveUrl(cik10, accessionNumber, primaryDocument),
        rawXmlUrl: buildEdgarArchiveUrl(cik10, accessionNumber, rawDoc),
      });
    }

    return {
      entityName: payload.name ?? '',
      filings,
    };
  }

  public async fetch8kEventsForTicker(
    ticker: CompanyProfile,
    limit = 6,
  ): Promise<Sec8kFilingEvent[]> {
    if (!ticker.cik) {
      return [];
    }
    const { filings } = await this.fetchSubmissions(ticker.cik);
    const eightKs = filings
      .filter((f) => f.form === '8-K' || f.form === '8-K/A')
      .slice(0, limit);

    return eightKs.map((filing) => {
      const decoded = decodeSec8kItems([
        ...(filing.items ?? []),
        filing.primaryDocDescription,
      ]);
      const acceptedAt =
        filing.acceptanceDateTime ||
        `${filing.filingDate}T16:00:00.000Z`;
      return {
        id: filing.accessionNumber,
        symbol: normalizeSymbol(ticker.symbol),
        cik: formatCik10(ticker.cik),
        companyName: ticker.name,
        itemCodes: decoded.itemCodes,
        itemLabels: decoded.itemLabels,
        severity: decoded.severity,
        filingDate: filing.filingDate,
        acceptedAt,
        edgarUrl: filing.edgarUrl,
        summary: `${ticker.name} (${ticker.symbol}) filed Form ${filing.form} — ${decoded.itemCodes.map((c) => `Item ${c}`).join(', ')}: ${decoded.itemLabels.join('; ')}.`,
        provenance: 'live',
        asOf: acceptedAt,
      };
    });
  }

  public async fetchRecent8kAtomEvents(): Promise<Sec8kFilingEvent[]> {
    const xml = await fetchSecText(
      SEC_8K_ATOM_FEED_URL,
      'application/atom+xml, application/xml, text/xml',
      this.deps,
    );
    return parseSec8kAtomFeed(xml);
  }

  public async fetchForm4TradesForTicker(
    ticker: CompanyProfile,
    limit = 6,
  ): Promise<InsiderTrade[]> {
    if (!ticker.cik) {
      return [];
    }
    const { filings } = await this.fetchSubmissions(ticker.cik);
    const form4s = filings
      .filter((f) => f.form === '4' || f.form === '4/A')
      .slice(0, limit);

    const trades: InsiderTrade[] = [];
    for (const filing of form4s) {
      if (!filing.rawXmlUrl.toLowerCase().endsWith('.xml')) {
        continue;
      }
      try {
        const xml = await fetchSecText(
          filing.rawXmlUrl,
          'application/xml, text/xml',
          this.deps,
        );
        const parsed = parseForm4Xml(xml, {
          symbol: ticker.symbol,
          accessionNumber: filing.accessionNumber,
          filingDate: filing.filingDate,
          edgarUrl: filing.edgarUrl,
        });
        trades.push(...parsed);
      } catch {
        // Individual Form 4 fetch failure shouldn't abort remaining filings
      }
    }

    return trades;
  }

  public async find13FInfoTableUrl(
    cik: string,
    accessionNumber: string,
    primaryDocument: string,
  ): Promise<string | null> {
    try {
      const indexUrl = buildEdgarArchiveUrl(cik, accessionNumber, 'index.json');
      const indexData = await fetchSecJson<{
        directory?: { item?: Array<{ name?: string; size?: string | number }> };
      }>(indexUrl, this.deps);
      const items = indexData.directory?.item ?? [];
      const xmlItems = items.filter((item) => {
        const name = (item.name ?? '').toLowerCase();
        return (
          name.endsWith('.xml') &&
          !name.includes('primary_doc') &&
          name !== primaryDocument.toLowerCase()
        );
      });
      if (xmlItems.length > 0) {
        const preferred =
          xmlItems.find((item) => /info|table|13f/i.test(item.name ?? '')) ??
          xmlItems.sort(
            (a, b) => Number(b.size ?? 0) - Number(a.size ?? 0),
          )[0];
        if (preferred?.name) {
          return buildEdgarArchiveUrl(cik, accessionNumber, preferred.name);
        }
      }
    } catch {
      // Fallback to primaryDocument XML path below
    }

    if (primaryDocument.toLowerCase().endsWith('.xml')) {
      return buildEdgarArchiveUrl(
        cik,
        accessionNumber,
        stripXsltPrefix(primaryDocument),
      );
    }
    return null;
  }

  public async fetchFund13FHoldings(
    fund: FundProfile,
  ): Promise<InstitutionalHolding[]> {
    const { filings } = await this.fetchSubmissions(fund.cik);
    const filings13F = filings
      .filter((f) => f.form === '13F-HR')
      .slice(0, 2);

    if (filings13F.length === 0) {
      return [];
    }

    const latest = filings13F[0];
    const latestUrl = await this.find13FInfoTableUrl(
      fund.cik,
      latest.accessionNumber,
      latest.primaryDocument,
    );
    if (!latestUrl) {
      return [];
    }

    const latestXml = await fetchSecText(
      latestUrl,
      'application/xml, text/xml',
      this.deps,
    );
    const currentHoldings = parse13FInfoTableXml(latestXml, {
      fundId: fund.id,
      fundName: fund.name,
      fundCik: fund.cik,
      reportPeriod: latest.reportDate || latest.filingDate,
      filingDate: latest.filingDate,
      accessionNumber: latest.accessionNumber,
      edgarUrl: latest.edgarUrl,
    });

    if (filings13F.length < 2) {
      return currentHoldings;
    }

    const prev = filings13F[1];
    try {
      const prevUrl = await this.find13FInfoTableUrl(
        fund.cik,
        prev.accessionNumber,
        prev.primaryDocument,
      );
      if (!prevUrl) {
        return currentHoldings;
      }
      const prevXml = await fetchSecText(
        prevUrl,
        'application/xml, text/xml',
        this.deps,
      );
      const previousHoldings = parse13FInfoTableXml(prevXml, {
        fundId: fund.id,
        fundName: fund.name,
        fundCik: fund.cik,
        reportPeriod: prev.reportDate || prev.filingDate,
        filingDate: prev.filingDate,
        accessionNumber: prev.accessionNumber,
        edgarUrl: prev.edgarUrl,
      });
      return diff13FHoldings(currentHoldings, previousHoldings);
    } catch {
      return currentHoldings;
    }
  }

  public async fetch13DGFilingsForTicker(
    ticker: CompanyProfile,
    limit = 4,
  ): Promise<Parsed13DResult[]> {
    if (!ticker.cik) {
      return [];
    }
    const { filings } = await this.fetchSubmissions(ticker.cik);
    const scFilings = filings
      .filter((f) =>
        /^(SC 13D|SC 13G|SCHEDULE 13D|SCHEDULE 13G)/i.test(f.form),
      )
      .slice(0, limit);

    const results: Parsed13DResult[] = [];
    for (const filing of scFilings) {
      const is13D = /13D/i.test(filing.form);
      const filingType: '13D' | '13G' = is13D ? '13D' : '13G';
      const isAmendment = /\/A$/i.test(filing.form);

      let ownershipPct = is13D ? 5.2 : 5.5;
      let extractedFilerName: string | undefined;
      try {
        if (filing.rawXmlUrl) {
          const docText = await fetchSecText(
            filing.rawXmlUrl,
            'text/html, text/plain, application/xml',
            this.deps,
          );
          const extracted = extract13DGOwnershipPct(docText);
          if (extracted !== undefined) {
            ownershipPct = extracted;
          }
          extractedFilerName = extract13DGFilerName(docText);
        }
      } catch {
        // Keep metadata-derived 13D/13G record even if body fetch fails
      }

      const estimatedValueUsd = Math.round(
        (ticker.marketCapBillions ?? 0) * 1e9 * (ownershipPct / 100),
      );
      const refPrice = ticker.baselinePrice ?? 0;
      const estimatedShares =
        refPrice > 0 ? Math.round(estimatedValueUsd / refPrice) : 0;

      const candidateName = (
        extractedFilerName ?? filing.primaryDocDescription
      ).toLowerCase();
      const matchedFund = FUNDS.find(
        (fund) =>
          candidateName.includes(fund.name.toLowerCase()) ||
          candidateName.includes(fund.manager.toLowerCase()),
      );

      results.push({
        id: `${filingType.toLowerCase()}-${ticker.symbol}-${filing.accessionNumber}`,
        fundId:
          matchedFund?.id ?? `filer-${filing.accessionNumber.slice(0, 10)}`,
        fundName:
          matchedFund?.name ??
          extractedFilerName ??
          (is13D
            ? 'Schedule 13D Activist Filer'
            : 'Schedule 13G Institutional Filer'),
        fundCik:
          matchedFund?.cik ?? formatCik10(filing.accessionNumber.slice(0, 10)),
        symbol: normalizeSymbol(ticker.symbol),
        companyName: ticker.name,
        action: isAmendment ? 'INCREASED' : 'NEW',
        shares: estimatedShares,
        sharesChange: estimatedShares,
        sharesChangePct: isAmendment ? 12.5 : 100,
        valueUsdThousands: Math.round(estimatedValueUsd / 1000),
        valueUsd: estimatedValueUsd,
        portfolioPct: Math.round(ownershipPct * 100) / 100,
        reportPeriod: filing.reportDate || filing.filingDate,
        filingDate: filing.filingDate,
        filingType,
        edgarUrl: filing.edgarUrl,
        ownershipPct,
        provenance: 'live',
        asOf: filing.filingDate,
      });
    }

    return results;
  }
}

export function createEdgarAdapter(
  options?: EdgarAdapterOptions,
): EdgarAdapter {
  return new EdgarAdapter(options);
}

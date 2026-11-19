import {
  getTickerProfile,
  type CongressTrade,
  type InsiderTrade,
  type InstitutionalHolding,
  type NotableSmartMoneyAlert,
} from '@meridian/shared';

const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;
const LARGE_INSIDER_TRADE_USD = 1_000_000;
const LARGE_CONGRESS_MIN_USD = 100_000;
const LARGE_CONGRESS_MAX_USD = 250_000;

export interface DetectNotableInput {
  institutional?: readonly (InstitutionalHolding & { ownershipPct?: number })[];
  insiders?: readonly InsiderTrade[];
  congress?: readonly CongressTrade[];
  symbol?: string;
}

export interface NotableAnalysisResult {
  alerts: NotableSmartMoneyAlert[];
  annotatedInsiders: InsiderTrade[];
  annotatedCongress: CongressTrade[];
}

function parseUtcDateMs(dateStr: string): number {
  if (!dateStr) {
    return NaN;
  }
  const iso = dateStr.length === 10 ? `${dateStr}T00:00:00Z` : dateStr;
  return Date.parse(iso);
}

function formatUsdCompact(amount: number): string {
  if (amount >= 1_000_000_000) {
    return `$${(amount / 1_000_000_000).toFixed(2)}B`;
  }
  if (amount >= 1_000_000) {
    return `$${(amount / 1_000_000).toFixed(2)}M`;
  }
  if (amount >= 1_000) {
    return `$${Math.round(amount / 1_000)}K`;
  }
  return `$${Math.round(amount)}`;
}

function normalizeInsiderKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

function appendReason(existing: string | undefined, next: string): string {
  if (!existing) {
    return next;
  }
  if (existing.includes(next)) {
    return existing;
  }
  return `${existing} · ${next}`;
}

export function analyzeSmartMoneyNotable(
  input: DetectNotableInput,
): NotableAnalysisResult {
  const symbolFilter = input.symbol?.trim().toUpperCase();

  const insiders: InsiderTrade[] = (input.insiders ?? [])
    .filter((t) => !symbolFilter || t.symbol.toUpperCase() === symbolFilter)
    .map((t) => ({ ...t }));

  const congress: CongressTrade[] = (input.congress ?? [])
    .filter((t) => !symbolFilter || t.symbol.toUpperCase() === symbolFilter)
    .map((t) => ({ ...t }));

  const institutional = (input.institutional ?? []).filter(
    (h) => !symbolFilter || h.symbol.toUpperCase() === symbolFilter,
  );

  const alerts: NotableSmartMoneyAlert[] = [];
  const seenAlertIds = new Set<string>();

  const pushAlert = (alert: NotableSmartMoneyAlert) => {
    if (!seenAlertIds.has(alert.id)) {
      seenAlertIds.add(alert.id);
      alerts.push(alert);
    }
  };

  // 1. Insider cluster buying (>= 2 distinct insiders buying within 14 days)
  const buysBySymbol = new Map<string, InsiderTrade[]>();
  for (const trade of insiders) {
    if (trade.transactionType !== 'BUY') {
      continue;
    }
    const sym = trade.symbol.toUpperCase();
    const list = buysBySymbol.get(sym);
    if (list) {
      list.push(trade);
    } else {
      buysBySymbol.set(sym, [trade]);
    }
  }

  for (const [symbol, trades] of buysBySymbol.entries()) {
    const dated = trades
      .map((trade) => ({ trade, ms: parseUtcDateMs(trade.transactionDate) }))
      .filter((entry) => Number.isFinite(entry.ms))
      .sort((a, b) => a.ms - b.ms);

    let windowStart = 0;
    const clusters: Array<{
      members: InsiderTrade[];
      insiders: Set<string>;
      latestDate: string;
      totalValue: number;
    }> = [];

    for (let i = 0; i < dated.length; i += 1) {
      while (dated[i].ms - dated[windowStart].ms > FOURTEEN_DAYS_MS) {
        windowStart += 1;
      }
      const slice = dated.slice(windowStart, i + 1);
      const uniqueNames = new Set(
        slice.map((entry) => normalizeInsiderKey(entry.trade.insiderName)),
      );

      if (uniqueNames.size >= 2) {
        const prevCluster = clusters[clusters.length - 1];
        const firstSliceMs = slice[0].ms;
        const lastPrevMs = prevCluster
          ? parseUtcDateMs(prevCluster.latestDate)
          : -Infinity;

        if (prevCluster && firstSliceMs <= lastPrevMs) {
          // Merge overlapping 14-day cluster window
          for (const entry of slice) {
            if (!prevCluster.members.includes(entry.trade)) {
              prevCluster.members.push(entry.trade);
              prevCluster.totalValue += entry.trade.totalValueUsd;
            }
            prevCluster.insiders.add(normalizeInsiderKey(entry.trade.insiderName));
            if (entry.trade.transactionDate > prevCluster.latestDate) {
              prevCluster.latestDate = entry.trade.transactionDate;
            }
          }
        } else {
          const members = slice.map((entry) => entry.trade);
          const totalValue = members.reduce(
            (sum, item) => sum + item.totalValueUsd,
            0,
          );
          clusters.push({
            members,
            insiders: uniqueNames,
            latestDate: slice[slice.length - 1].trade.transactionDate,
            totalValue,
          });
        }
      }
    }

    for (const cluster of clusters) {
      const insiderCount = cluster.insiders.size;
      const reason = `Cluster buy (${insiderCount} insiders in 14d)`;
      for (const member of cluster.members) {
        member.isNotable = true;
        member.notableReason = appendReason(member.notableReason, reason);
      }

      const displayNames = Array.from(
        new Set(cluster.members.map((m) => m.insiderName)),
      ).slice(0, 3);
      const moreCount = Math.max(0, insiderCount - displayNames.length);
      const whoText =
        moreCount > 0
          ? `${displayNames.join(', ')} +${moreCount} more`
          : displayNames.join(', ');

      pushAlert({
        id: `alert-cluster-${symbol}-${cluster.latestDate}`,
        kind: 'cluster_insider_buy',
        symbol,
        title: `${symbol} Insider Cluster Buying (${insiderCount} insiders)`,
        description: `${insiderCount} insiders (${whoText}) purchased ${formatUsdCompact(cluster.totalValue)} of ${symbol} within a 14-day window.`,
        severity:
          insiderCount >= 3 || cluster.totalValue >= LARGE_INSIDER_TRADE_USD
            ? 'high'
            : 'medium',
        date: cluster.latestDate,
      });
    }
  }

  // 2. Unusually large single Form 4 trades (>= $1M)
  for (const trade of insiders) {
    if (
      (trade.transactionType === 'BUY' || trade.transactionType === 'SELL') &&
      trade.totalValueUsd >= LARGE_INSIDER_TRADE_USD
    ) {
      const verb = trade.transactionType === 'BUY' ? 'Purchase' : 'Sale';
      const label = `Large Form 4 ${verb} (${formatUsdCompact(trade.totalValueUsd)})`;
      trade.isNotable = true;
      trade.notableReason = appendReason(trade.notableReason, label);

      pushAlert({
        id: `alert-insider-${trade.id}`,
        kind: 'large_insider_trade',
        symbol: trade.symbol.toUpperCase(),
        title: `${trade.symbol.toUpperCase()} ${formatUsdCompact(trade.totalValueUsd)} Insider ${verb}`,
        description: `${trade.insiderName} (${trade.role}) executed a ${formatUsdCompact(trade.totalValueUsd)} ${trade.transactionType.toLowerCase()} (${trade.shares.toLocaleString('en-US')} shares at $${trade.priceUsd.toFixed(2)}).`,
        severity:
          trade.transactionType === 'BUY' || trade.totalValueUsd >= 5_000_000
            ? 'high'
            : 'medium',
        date: trade.transactionDate,
      });
    }
  }

  // 3. Large congressional STOCK Act trades
  for (const trade of congress) {
    if (
      trade.amountMinUsd >= LARGE_CONGRESS_MIN_USD ||
      trade.amountMaxUsd >= LARGE_CONGRESS_MAX_USD
    ) {
      trade.isNotable = true;
      const actionLabel =
        trade.transactionType === 'PURCHASE'
          ? 'Purchase'
          : trade.transactionType === 'SALE'
            ? 'Sale'
            : 'Exchange';

      pushAlert({
        id: `alert-congress-${trade.id}`,
        kind: 'large_congress_trade',
        symbol: trade.symbol.toUpperCase(),
        title: `${trade.chamber} ${actionLabel}: ${trade.politician} (${trade.symbol.toUpperCase()})`,
        description: `${trade.politician} (${trade.party}${trade.state ? `-${trade.state}` : ''}, ${trade.chamber}) disclosed ${trade.amountRange} ${actionLabel.toLowerCase()} in ${trade.symbol.toUpperCase()} (traded ${trade.tradeDate}, disclosed ${trade.disclosureDate}).`,
        severity:
          trade.amountMinUsd >= 250_000 || trade.amountMaxUsd >= 500_000
            ? 'high'
            : 'medium',
        date: trade.disclosureDate || trade.tradeDate,
      });
    }
  }

  // 4. Activist 13D stakes >= 5% & major new 13F institutional stakes
  for (const holding of institutional) {
    const symbol = holding.symbol.toUpperCase();
    if (holding.filingType === '13D' && holding.action !== 'EXITED') {
      const explicitPct = holding.ownershipPct;
      if (explicitPct !== undefined && explicitPct < 5) {
        continue;
      }
      const ticker = getTickerProfile(symbol);
      const impliedCompanyPct =
        explicitPct ??
        (ticker && ticker.marketCapBillions > 0
          ? Math.round((holding.valueUsd / (ticker.marketCapBillions * 1e9)) * 1000) / 10
          : undefined);
      const stakeLabel =
        impliedCompanyPct && impliedCompanyPct >= 5
          ? `${impliedCompanyPct.toFixed(1)}%`
          : '5%+';

      pushAlert({
        id: `alert-13d-${holding.id}`,
        kind: 'activist_13d',
        symbol,
        title: `${holding.fundName} Activist 13D Stake in ${symbol} (${stakeLabel})`,
        description: `${holding.fundName} filed Schedule 13D reporting a ${stakeLabel} beneficial stake (${formatUsdCompact(holding.valueUsd)}, ${holding.shares.toLocaleString('en-US')} shares) in ${symbol}.`,
        severity: 'high',
        date: holding.filingDate,
      });
      continue;
    }

    if (
      holding.filingType === '13F-HR' &&
      holding.action === 'NEW' &&
      (holding.valueUsd >= 250_000_000 || holding.portfolioPct >= 3.0)
    ) {
      pushAlert({
        id: `alert-13f-new-${holding.id}`,
        kind: 'fund_new_stake',
        symbol,
        title: `${holding.fundName} Opens New ${symbol} Position (${formatUsdCompact(holding.valueUsd)})`,
        description: `${holding.fundName} initiated a new 13F position of ${holding.shares.toLocaleString('en-US')} shares (${formatUsdCompact(holding.valueUsd)}, ${holding.portfolioPct.toFixed(2)}% of portfolio) in ${symbol}.`,
        severity:
          holding.valueUsd >= 1_000_000_000 || holding.portfolioPct >= 5.0
            ? 'high'
            : 'medium',
        date: holding.filingDate,
      });
    }
  }

  alerts.sort((a, b) => {
    const dateCmp = b.date.localeCompare(a.date);
    if (dateCmp !== 0) {
      return dateCmp;
    }
    if (a.severity !== b.severity) {
      return a.severity === 'high' ? -1 : 1;
    }
    return a.id.localeCompare(b.id);
  });

  return {
    alerts,
    annotatedInsiders: insiders,
    annotatedCongress: congress,
  };
}

export function detectNotableAlerts(
  input: DetectNotableInput,
): NotableSmartMoneyAlert[] {
  return analyzeSmartMoneyNotable(input).alerts;
}

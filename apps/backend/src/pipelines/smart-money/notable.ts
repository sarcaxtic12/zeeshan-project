import {
  getTickerProfile,
  normalizeTickerSymbol,
  type InsiderTrade,
  type InstitutionalHolding,
  type NotableSmartMoneyAlert,
  type Sec8kFilingEvent,
} from '@meridian/shared';

const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;
const LARGE_INSIDER_TRADE_USD = 1_000_000;
const CSUITE_BUY_THRESHOLD_USD = 250_000;

export interface DetectNotableInput {
  institutional?: readonly (InstitutionalHolding & { ownershipPct?: number })[];
  insiders?: readonly InsiderTrade[];
  sec8k?: readonly Sec8kFilingEvent[];
  symbol?: string;
}

export interface NotableAnalysisResult {
  alerts: NotableSmartMoneyAlert[];
  annotatedInsiders: InsiderTrade[];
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
  const symbolFilter = input.symbol
    ? normalizeTickerSymbol(input.symbol)
    : undefined;

  const insiders: InsiderTrade[] = (input.insiders ?? [])
    .filter(
      (t) =>
        !symbolFilter || normalizeTickerSymbol(t.symbol) === symbolFilter,
    )
    .map((t) => ({ ...t, symbol: normalizeTickerSymbol(t.symbol) }));

  const institutional = (input.institutional ?? []).filter(
    (h) => !symbolFilter || normalizeTickerSymbol(h.symbol) === symbolFilter,
  );

  const sec8k = (input.sec8k ?? []).filter(
    (e) => !symbolFilter || normalizeTickerSymbol(e.symbol) === symbolFilter,
  );

  const alerts: NotableSmartMoneyAlert[] = [];
  const seenAlertIds = new Set<string>();

  const pushAlert = (alert: NotableSmartMoneyAlert) => {
    if (!seenAlertIds.has(alert.id)) {
      seenAlertIds.add(alert.id);
      alerts.push(alert);
    }
  };

  // 1. Material SEC Form 8-K Filings
  for (const event of sec8k) {
    if (event.severity === 'CRITICAL' || event.severity === 'HIGH') {
      pushAlert({
        id: `alert-8k-${event.id}`,
        kind: 'sec_8k_material',
        symbol: normalizeTickerSymbol(event.symbol),
        title: `${event.symbol} SEC Form 8-K (${event.itemCodes.map((c) => `Item ${c}`).join(', ')})`,
        description:
          event.summary ??
          `${event.companyName} filed Form 8-K: ${event.itemLabels.join('; ')}.`,
        severity: event.severity === 'CRITICAL' ? 'critical' : 'high',
        date: event.filingDate,
      });
    }
  }

  // 2. Insider cluster buying (>= 2 distinct insiders buying within 14 days)
  const buysBySymbol = new Map<string, InsiderTrade[]>();
  for (const trade of insiders) {
    if (trade.transactionType !== 'BUY') {
      continue;
    }
    const sym = normalizeTickerSymbol(trade.symbol);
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
          for (const entry of slice) {
            if (!prevCluster.members.includes(entry.trade)) {
              prevCluster.members.push(entry.trade);
              prevCluster.totalValue += entry.trade.totalValueUsd;
            }
            prevCluster.insiders.add(
              normalizeInsiderKey(entry.trade.insiderName),
            );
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
        member.isClusterBuy = true;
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

  // 3. Large single Form 4 trades (>= $250K open-market buy or >= $1M trade)
  for (const trade of insiders) {
    const isBuy = trade.transactionType === 'BUY';
    const isSell = trade.transactionType === 'SELL';
    if (
      (isBuy && trade.totalValueUsd >= CSUITE_BUY_THRESHOLD_USD) ||
      (isSell && trade.totalValueUsd >= LARGE_INSIDER_TRADE_USD)
    ) {
      const verb = isBuy ? 'Purchase' : 'Sale';
      const label = `Large Form 4 ${verb} (${formatUsdCompact(trade.totalValueUsd)})`;
      trade.isNotable = true;
      trade.notableReason = appendReason(trade.notableReason, label);

      pushAlert({
        id: `alert-insider-${trade.id}`,
        kind: 'large_insider_trade',
        symbol: normalizeTickerSymbol(trade.symbol),
        title: `${normalizeTickerSymbol(trade.symbol)} ${formatUsdCompact(trade.totalValueUsd)} Insider ${verb}`,
        description: `${trade.insiderName} (${trade.role}) executed a ${formatUsdCompact(trade.totalValueUsd)} ${trade.transactionType.toLowerCase()} (${trade.shares.toLocaleString('en-US')} shares at $${trade.priceUsd.toFixed(2)}).`,
        severity:
          isBuy || trade.totalValueUsd >= 5_000_000 ? 'high' : 'medium',
        date: trade.transactionDate,
      });
    }
  }

  // 4. Activist 13D stakes >= 5% & major new 13F institutional stakes
  for (const holding of institutional) {
    const symbol = normalizeTickerSymbol(holding.symbol);
    if (holding.filingType === '13D' && holding.action !== 'EXITED') {
      const explicitPct = holding.ownershipPct;
      if (explicitPct !== undefined && explicitPct < 5) {
        continue;
      }
      const ticker = getTickerProfile(symbol);
      const impliedCompanyPct =
        explicitPct ??
        (ticker &&
        ticker.marketCapBillions != null &&
        ticker.marketCapBillions > 0
          ? Math.round(
              (holding.valueUsd / (ticker.marketCapBillions * 1e9)) * 1000,
            ) / 10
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

  const severityWeight: Record<NotableSmartMoneyAlert['severity'], number> = {
    critical: 3,
    high: 2,
    medium: 1,
  };

  alerts.sort((a, b) => {
    const dateCmp = b.date.localeCompare(a.date);
    if (dateCmp !== 0) {
      return dateCmp;
    }
    const sevDiff = severityWeight[b.severity] - severityWeight[a.severity];
    if (sevDiff !== 0) {
      return sevDiff;
    }
    return a.id.localeCompare(b.id);
  });

  return {
    alerts,
    annotatedInsiders: insiders,
  };
}

export function detectNotableAlerts(
  input: DetectNotableInput,
): NotableSmartMoneyAlert[] {
  return analyzeSmartMoneyNotable(input).alerts;
}

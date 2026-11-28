import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Building2,
  Clock,
  ExternalLink,
  FileText,
  Landmark,
  RefreshCw,
  Search,
  UserCheck,
} from 'lucide-react';
import {
  FUNDS,
  type DataProvenance,
  type FundProfile,
  type FundsListResponse,
  type InsiderFeedResponse,
  type InsiderTrade,
  type NotableSmartMoneyAlert,
  type Sec8kFeedResponse,
  type Sec8kFilingEvent,
} from '@meridian/shared';
import {
  GlassBadge,
  GlassButton,
  GlassSegmentedPill,
  GlassVessel,
} from '../components/glass';
import { InsiderTable } from '../components/smartMoney/InsiderTable';
import { useLiveQuotes } from '../hooks/useLiveQuotes';
import { apiGet } from '../lib/api';
import { useScreenContext } from '../lib/contextBus';
import { formatDateShort, formatMarketCap } from '../lib/format';

type SmartMoneyTab = 'SEC_8K' | 'INSIDERS' | 'FUNDS';

const LAG_NOTICE =
  'SEC Form 13F-HR institutional holdings are reported quarterly up to 45 days after quarter-end and fetched lazily on-demand from data.sec.gov (cached 24h in SQLite).';

export const SmartMoneyPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { updateScreenContext } = useScreenContext();
  const { fx } = useLiveQuotes();

  const initialTabParam = searchParams.get('tab')?.toUpperCase();
  const initialTab: SmartMoneyTab =
    initialTabParam === 'INSIDERS'
      ? 'INSIDERS'
      : initialTabParam === 'FUNDS'
        ? 'FUNDS'
        : 'SEC_8K';

  const [activeTab, setActiveTab] = useState<SmartMoneyTab>(initialTab);

  useEffect(() => {
    const param = searchParams.get('tab')?.toUpperCase();
    if (param === 'INSIDERS') setActiveTab('INSIDERS');
    else if (param === 'FUNDS') setActiveTab('FUNDS');
    else if (param === 'SEC_8K') setActiveTab('SEC_8K');
  }, [searchParams]);
  const [symbolFilter, setSymbolFilter] = useState<string>(
    () => searchParams.get('symbol') ?? '',
  );
  const [clusterOnly, setClusterOnly] = useState<boolean>(false);

  const [sec8kEvents, setSec8kEvents] = useState<Sec8kFilingEvent[]>([]);
  const [insiders, setInsiders] = useState<InsiderTrade[]>([]);
  const [funds, setFunds] = useState<FundProfile[]>(() => [...FUNDS]);
  const [alerts, setAlerts] = useState<NotableSmartMoneyAlert[]>([]);
  const [provenance, setProvenance] = useState<DataProvenance>('live');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectTab = (tab: SmartMoneyTab) => {
    setActiveTab(tab);
    const next = new URLSearchParams(searchParams);
    next.set('tab', tab);
    setSearchParams(next, { replace: true });
  };

  const loadSmartMoney = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg(null);
    const cleanSym = symbolFilter.trim().toUpperCase();

    try {
      const sec8kQs = new URLSearchParams();
      if (cleanSym) sec8kQs.set('symbol', cleanSym);

      const insiderQs = new URLSearchParams({ limit: '60' });
      if (cleanSym) insiderQs.set('symbol', cleanSym);
      if (clusterOnly) {
        insiderQs.set('clusterOnly', 'true');
        insiderQs.set('notableOnly', 'true');
      }

      const [sec8kRes, insidersRes, fundsRes] = await Promise.allSettled([
        apiGet<Sec8kFeedResponse | { events: Sec8kFilingEvent[] }>(
          `/api/smart-money/8k${sec8kQs.toString() ? `?${sec8kQs.toString()}` : ''}`,
        ),
        apiGet<InsiderFeedResponse | { trades: InsiderTrade[] }>(
          `/api/smart-money/insiders?${insiderQs.toString()}`,
        ),
        apiGet<FundsListResponse | { funds: FundProfile[] }>(
          '/api/smart-money/funds',
        ),
      ]);

      if (sec8kRes.status === 'fulfilled' && sec8kRes.value) {
        setSec8kEvents(sec8kRes.value.events ?? []);
        if ('provenance' in sec8kRes.value && sec8kRes.value.provenance) {
          setProvenance(sec8kRes.value.provenance);
        }
      }
      if (insidersRes.status === 'fulfilled' && insidersRes.value) {
        setInsiders(insidersRes.value.trades ?? []);
      }
      if (
        fundsRes.status === 'fulfilled' &&
        fundsRes.value &&
        Array.isArray(fundsRes.value.funds) &&
        fundsRes.value.funds.length > 0
      ) {
        setFunds(fundsRes.value.funds);
      }

      // Build notable alerts from decoded 8-Ks and Cluster Insider Buys
      const synthesizedAlerts: NotableSmartMoneyAlert[] = [];
      const loaded8ks =
        sec8kRes.status === 'fulfilled' ? (sec8kRes.value?.events ?? []) : [];
      const loadedInsiders =
        insidersRes.status === 'fulfilled'
          ? (insidersRes.value?.trades ?? [])
          : [];

      for (const ev of loaded8ks.slice(0, 3)) {
        synthesizedAlerts.push({
          id: `alert-8k-${ev.id}`,
          kind: 'sec_8k_material',
          symbol: ev.symbol,
          title: `Form 8-K (${ev.itemCodes.join(', ')})`,
          description: ev.summary ?? ev.itemLabels.join(' • '),
          severity: ev.severity === 'CRITICAL' ? 'critical' : 'high',
          date: ev.filingDate,
        });
      }
      for (const tr of loadedInsiders
        .filter((t) => t.isClusterBuy || t.isNotable)
        .slice(0, 3)) {
        synthesizedAlerts.push({
          id: `alert-ins-${tr.id}`,
          kind: tr.isClusterBuy ? 'cluster_insider_buy' : 'large_insider_trade',
          symbol: tr.symbol,
          title: tr.isClusterBuy
            ? `Cluster Insider Buy (${tr.insiderName})`
            : `Form 4 ${tr.transactionType}: ${tr.insiderName}`,
          description:
            tr.notableReason ??
            `${tr.shares.toLocaleString()} shares @ $${tr.priceUsd.toFixed(2)}`,
          severity: tr.isClusterBuy ? 'critical' : 'high',
          date: tr.transactionDate,
        });
      }
      setAlerts(synthesizedAlerts);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Unable to load SEC EDGAR Smart Money feeds.',
      );
    } finally {
      setIsLoading(false);
    }
  }, [symbolFilter, clusterOnly]);

  useEffect(() => {
    void loadSmartMoney();
  }, [loadSmartMoney]);

  useEffect(() => {
    updateScreenContext({
      route: '/smart-money',
      activeSymbol: symbolFilter.trim()
        ? symbolFilter.trim().toUpperCase()
        : undefined,
      smartMoneySummary: {
        sec8kCount: sec8kEvents.length,
        institutionalCount: funds.length,
        insiderCount: insiders.length,
        notableHighlights: alerts.slice(0, 4).map((a) => a.title),
      },
      contextChipLabel: `Smart Money SEC EDGAR · ${activeTab}`,
    });
  }, [
    sec8kEvents.length,
    funds.length,
    insiders.length,
    alerts,
    activeTab,
    symbolFilter,
    updateScreenContext,
  ]);

  const displayedInsiders = useMemo(
    () =>
      clusterOnly
        ? insiders.filter((t) => Boolean(t.isClusterBuy || t.isNotable))
        : insiders,
    [insiders, clusterOnly],
  );

  return (
    <div className="space-y-6">
      {/* Page Header Vessel */}
      <GlassVessel padding="md" variant="elevated">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <Landmark className="h-5 w-5 text-accent" aria-hidden="true" />
              <h1 className="text-xl font-semibold tracking-tight text-primary sm:text-2xl">
                Smart Money &amp; SEC EDGAR Filings
              </h1>
              <GlassBadge variant="provenance" value={provenance} />
            </div>
            <p className="mt-1 text-xs text-secondary">
              100% Real SEC EDGAR Data • Decoded Material Form 8-K Events •
              Form 4 Insider Cluster Buys • Lazy On-Demand 13F Institutional
              Portfolios
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted"
                aria-hidden="true"
              />
              <input
                type="text"
                value={symbolFilter}
                onChange={(e) => setSymbolFilter(e.target.value.toUpperCase())}
                placeholder="Ticker (e.g. NVDA)"
                aria-label="Filter smart money activity by ticker"
                className="h-9 w-44 rounded-full border border-strong bg-input pl-8 pr-3 font-mono text-xs text-primary placeholder:text-muted focus:border-accent focus:outline-none sm:w-48"
              />
            </div>

            <GlassButton
              size="sm"
              variant="subtle"
              leftIcon={
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
                />
              }
              onClick={() => void loadSmartMoney()}
            >
              Refresh
            </GlassButton>
          </div>
        </div>

        {/* 3 Clean V2 Smart Money Tabs (Zero Fake Congress!) */}
        <div className="mt-4 border-t border-[var(--border-subtle)] pt-3.5">
          <GlassSegmentedPill
            ariaLabel="Smart Money categories"
            options={[
              {
                value: 'SEC_8K',
                label: 'Live SEC 8-K Material Events',
                count: sec8kEvents.length,
                icon: <FileText className="h-3.5 w-3.5" />,
              },
              {
                value: 'INSIDERS',
                label: 'SEC Form 4 Insider Trades',
                count: insiders.length,
                icon: <UserCheck className="h-3.5 w-3.5" />,
              },
              {
                value: 'FUNDS',
                label: 'Institutional 13F Funds',
                count: funds.length,
                icon: <Building2 className="h-3.5 w-3.5" />,
              },
            ]}
            value={activeTab}
            onChange={selectTab}
          />
        </div>
      </GlassVessel>

      {/* Notable Activity Highlights */}
      {alerts.length > 0 && (
        <GlassVessel
          padding="sm"
          header={
            <div className="flex items-center gap-2 text-xs font-semibold text-primary">
              <AlertTriangle className="h-4 w-4 text-warn-text" />
              <span>Notable SEC Filing Signals</span>
            </div>
          }
        >
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {alerts.slice(0, 6).map((alert) => (
              <button
                key={alert.id}
                type="button"
                onClick={() =>
                  navigate(`/stock/${encodeURIComponent(alert.symbol)}`)
                }
                className="lg-surface lg-surface-subtle rounded-[20px] p-3 text-left text-xs transition-colors hover:border-accent"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-bold text-accent">
                    {alert.symbol}
                  </span>
                  <span className="font-mono text-[11px] text-secondary">
                    {formatDateShort(alert.date)}
                  </span>
                </div>
                <div className="mt-1 font-semibold text-primary">
                  {alert.title}
                </div>
                <p className="mt-0.5 line-clamp-2 text-[11px] text-secondary">
                  {alert.description}
                </p>
              </button>
            ))}
          </div>
        </GlassVessel>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="lg-surface rounded-full border border-[var(--loss-border)] bg-[var(--loss-soft)] px-4 py-2 text-xs font-medium text-loss-text"
        >
          {errorMsg}
        </div>
      )}

      {/* TAB 1: Live Decoded SEC Form 8-K Material Events */}
      {activeTab === 'SEC_8K' && (
        <GlassVessel
          readingWell
          header={
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileText className="h-4 w-4 text-accent" />
                <h2 className="text-sm font-semibold text-primary">
                  Real-Time SEC Form 8-K Material Filings ({sec8kEvents.length})
                </h2>
              </div>
              <span className="text-xs text-secondary">
                Item 5.02 Officer Departure • 4.02 Restatement • 1.05 Cyber
                Incident • 2.02 Results • 1.01 M&amp;A
              </span>
            </div>
          }
        >
          {isLoading && sec8kEvents.length === 0 ? (
            <div className="space-y-3 py-4">
              <div className="h-16 skeleton-shimmer" />
              <div className="h-16 skeleton-shimmer" />
            </div>
          ) : sec8kEvents.length === 0 ? (
            <div className="py-10 text-center text-xs text-secondary">
              No live SEC Form 8-K filings match your current ticker filter.
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)]">
              {sec8kEvents.map((ev) => (
                <div
                  key={ev.id}
                  data-testid={`sec-8k-row-${ev.id}`}
                  className="py-3.5 first:pt-1 last:pb-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          navigate(`/stock/${encodeURIComponent(ev.symbol)}`)
                        }
                        className="font-mono text-sm font-bold text-accent hover:underline"
                      >
                        {ev.symbol}
                      </button>
                      <span className="text-xs font-medium text-primary">
                        {ev.companyName}
                      </span>
                      <GlassBadge
                        size="xs"
                        variant="severity"
                        value={ev.severity}
                      />
                      {ev.itemCodes.map((code, idx) => (
                        <GlassBadge key={code} size="xs" tone="accent">
                          Item {code}
                          {ev.itemLabels[idx] ? `: ${ev.itemLabels[idx]}` : ''}
                        </GlassBadge>
                      ))}
                    </div>

                    <div className="flex items-center gap-2 font-mono text-xs text-secondary">
                      <span>Filed {formatDateShort(ev.filingDate)}</span>
                      {ev.provenance && (
                        <GlassBadge
                          size="xs"
                          variant="provenance"
                          value={ev.provenance}
                        />
                      )}
                    </div>
                  </div>

                  {ev.summary && (
                    <p className="mt-1.5 text-xs leading-relaxed text-secondary">
                      {ev.summary}
                    </p>
                  )}

                  <div className="mt-2">
                    <a
                      href={ev.edgarUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                    >
                      Open Official SEC EDGAR Form 8-K ({ev.id})
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>
              ))}
            </div>
          )}
        </GlassVessel>
      )}

      {/* TAB 2: SEC Form 4 Insider Trades (with Cluster Buy Filter) */}
      {activeTab === 'INSIDERS' && (
        <div className="space-y-4">
          <GlassVessel padding="sm">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-secondary">
                Verified SEC Form 4 officer &amp; director open-market purchases
                and sales from <code className="font-mono">data.sec.gov</code>
              </span>
              <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-primary">
                <input
                  type="checkbox"
                  checked={clusterOnly}
                  onChange={(e) => setClusterOnly(e.target.checked)}
                  className="h-4 w-4 accent-accent"
                />
                <span>
                  Highlight Cluster Buys (&ge;2 insiders buying within 14d) &amp;
                  C-suite purchases only
                </span>
              </label>
            </div>
          </GlassVessel>

          <InsiderTable
            trades={displayedInsiders}
            fxRate={fx.rate}
            onSelectTicker={(sym) =>
              navigate(`/stock/${encodeURIComponent(sym)}`)
            }
            isLoading={isLoading}
          />
        </div>
      )}

      {/* TAB 3: Institutional 13F Funds (Lazy On-Demand Real EDGAR) */}
      {activeTab === 'FUNDS' && (
        <div className="space-y-4">
          <GlassVessel padding="sm" tone="warn">
            <div
              role="note"
              className="flex items-start gap-2.5 text-xs text-warn-text"
            >
              <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                <strong>13F Filing Lag Notice:</strong> {LAG_NOTICE}
              </span>
            </div>
          </GlassVessel>

          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {funds.map((fund) => (
              <GlassVessel
                key={fund.id}
                padding="md"
                interactive
                onClick={() => navigate(`/funds/${encodeURIComponent(fund.id)}`)}
              >
                <div className="flex h-full flex-col justify-between">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <h2 className="text-base font-bold text-primary">
                        {fund.name}
                      </h2>
                      <GlassBadge size="xs" tone="accent">
                        {formatMarketCap(fund.aumBillions)} AUM
                      </GlassBadge>
                    </div>
                    <div className="mt-1 text-xs font-medium text-secondary">
                      {fund.manager} · {fund.strategy}
                    </div>
                    <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-secondary">
                      {fund.description}
                    </p>
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-[var(--border-subtle)] pt-2.5 font-mono text-[11px] text-secondary">
                    <span>SEC CIK {fund.cik}</span>
                    <span className="font-sans font-semibold text-accent">
                      {fund.latestReportPeriod
                        ? `Qtr ${fund.latestReportPeriod} →`
                        : 'Fetch Live 13F →'}
                    </span>
                  </div>
                </div>
              </GlassVessel>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

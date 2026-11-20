import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type {
  CongressTrade,
  FundProfile,
  InsiderTrade,
  NewsCluster,
  NotableSmartMoneyAlert,
} from '@meridian/shared';
import {
  AlertTriangle,
  Building2,
  Clock,
  Landmark,
  Newspaper,
  Search,
  UserCheck,
} from 'lucide-react';
import { NewsFeed } from '../components/news/NewsFeed';
import { CongressTable } from '../components/smartMoney/CongressTable';
import { InsiderTable } from '../components/smartMoney/InsiderTable';
import {
  ELEVATED_CARD_STYLE,
  SURFACE_CARD_STYLE,
  TABULAR_STYLE,
} from '../components/charts/chartUtils';
import { useLiveQuotes } from '../hooks/useLiveQuotes';
import { apiGet } from '../lib/api';
import { useScreenContext } from '../lib/contextBus';
import { formatDateShort, formatMarketCap } from '../lib/format';

type SmartMoneyTab = 'FUNDS' | 'INSIDERS' | 'CONGRESS' | 'INVESTOR_NEWS';

const LAG_NOTICE =
  'SEC Form 13F filings are delayed up to 45 days after quarter-end.';

export const SmartMoneyPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { updateScreenContext } = useScreenContext();
  const { fx } = useLiveQuotes();

  const initialTabParam = searchParams.get('tab')?.toUpperCase();
  const initialTab: SmartMoneyTab =
    initialTabParam === 'INSIDERS' ||
    initialTabParam === 'CONGRESS' ||
    initialTabParam === 'INVESTOR_NEWS'
      ? initialTabParam
      : 'FUNDS';

  const [activeTab, setActiveTab] = useState<SmartMoneyTab>(initialTab);
  const [symbolFilter, setSymbolFilter] = useState<string>(
    () => searchParams.get('symbol') ?? '',
  );
  const [notableOnly, setNotableOnly] = useState<boolean>(false);
  const [chamberFilter, setChamberFilter] = useState<'ALL' | 'House' | 'Senate'>(
    'ALL',
  );
  const [politicianFilter, setPoliticianFilter] = useState<string>(
    () => searchParams.get('politician') ?? '',
  );

  const [funds, setFunds] = useState<FundProfile[]>([]);
  const [insiders, setInsiders] = useState<InsiderTrade[]>([]);
  const [congress, setCongress] = useState<CongressTrade[]>([]);
  const [alerts, setAlerts] = useState<NotableSmartMoneyAlert[]>([]);
  const [investorNews, setInvestorNews] = useState<NewsCluster[]>([]);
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
      const insiderQs = new URLSearchParams({ limit: '60' });
      if (cleanSym) insiderQs.set('symbol', cleanSym);
      if (notableOnly) insiderQs.set('notableOnly', 'true');

      const congressQs = new URLSearchParams({ limit: '60' });
      if (cleanSym) congressQs.set('symbol', cleanSym);
      if (chamberFilter !== 'ALL') congressQs.set('chamber', chamberFilter);
      if (politicianFilter.trim()) {
        congressQs.set('politician', politicianFilter.trim());
      }

      const alertQs = new URLSearchParams();
      if (cleanSym) alertQs.set('symbol', cleanSym);

      const newsQs = new URLSearchParams({
        impactTag: 'Smart Money',
        limit: '30',
      });
      if (cleanSym) newsQs.set('ticker', cleanSym);

      const [fundsRes, insidersRes, congressRes, alertsRes, newsRes] =
        await Promise.all([
          apiGet<{ funds: FundProfile[] }>('/api/smart-money/funds'),
          apiGet<{ trades: InsiderTrade[] }>(
            `/api/smart-money/insiders?${insiderQs.toString()}`,
          ),
          apiGet<{ trades: CongressTrade[] }>(
            `/api/smart-money/congress?${congressQs.toString()}`,
          ),
          apiGet<{ alerts: NotableSmartMoneyAlert[] }>(
            `/api/smart-money/alerts${alertQs.toString() ? `?${alertQs.toString()}` : ''}`,
          ),
          apiGet<{ clusters: NewsCluster[] }>(
            `/api/news?${newsQs.toString()}`,
          ),
        ]);

      setFunds(fundsRes.funds ?? []);
      setInsiders(insidersRes.trades ?? []);
      setCongress(congressRes.trades ?? []);
      setAlerts(alertsRes.alerts ?? []);
      setInvestorNews(newsRes.clusters ?? []);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to load Smart Money feeds.',
      );
    } finally {
      setIsLoading(false);
    }
  }, [symbolFilter, notableOnly, chamberFilter, politicianFilter]);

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
        institutionalCount: funds.length,
        insiderCount: insiders.length,
        congressCount: congress.length,
        notableHighlights: alerts.slice(0, 4).map((a) => a.title),
      },
      contextChipLabel: `Smart Money · ${activeTab}`,
    });
  }, [
    funds.length,
    insiders.length,
    congress.length,
    alerts,
    activeTab,
    symbolFilter,
    updateScreenContext,
  ]);

  const tabs: Array<{
    id: SmartMoneyTab;
    label: string;
    count: number;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'FUNDS', label: 'Institutional Funds', count: funds.length, icon: Building2 },
    { id: 'INSIDERS', label: 'Form 4 Insiders', count: insiders.length, icon: UserCheck },
    { id: 'CONGRESS', label: 'Congress STOCK Act', count: congress.length, icon: Landmark },
    {
      id: 'INVESTOR_NEWS',
      label: 'Investor News',
      count: investorNews.length,
      icon: Newspaper,
    },
  ];

  return (
    <div className="mx-auto max-w-[1440px] space-y-4 px-3 py-4 sm:px-5">
      {/* Header */}
      <div
        className="flex flex-wrap items-center justify-between gap-3 rounded border p-4"
        style={SURFACE_CARD_STYLE}
      >
        <div>
          <div className="flex items-center gap-2">
            <Landmark
              className="h-5 w-5"
              style={{ color: 'var(--accent)' }}
              aria-hidden="true"
            />
            <h1 className="text-lg font-bold tracking-tight">
              Smart Money Intelligence
            </h1>
          </div>
          <p className="mt-0.5 text-xs" style={{ color: 'var(--text-secondary)' }}>
            SEC 13F/13D/13G institutional filings, Form 4 insider cluster buys,
            and House/Senate STOCK Act trades
          </p>
        </div>

        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
            style={{ color: 'var(--text-secondary)' }}
            aria-hidden="true"
          />
          <input
            type="text"
            value={symbolFilter}
            onChange={(e) => setSymbolFilter(e.target.value.toUpperCase())}
            placeholder="Filter ticker (e.g. NVDA)"
            aria-label="Filter smart money activity by ticker"
            className="h-12 md:h-9 w-48 rounded border pl-8 pr-2.5 text-xs outline-none"
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)',
            }}
          />
        </div>
      </div>

      {/* Notable Activity Alerts Strip */}
      {alerts.length > 0 && (
        <div
          className="rounded border p-3.5"
          style={SURFACE_CARD_STYLE}
          aria-label="Notable smart money alerts"
        >
          <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold">
            <AlertTriangle
              className="h-3.5 w-3.5"
              style={{ color: 'var(--warn-text, var(--warn))' }}
              aria-hidden="true"
            />
            <span>Notable Activity Highlights</span>
          </div>
          <div className="grid gap-2 md:grid-cols-2 lg:grid-cols-3">
            {alerts.slice(0, 6).map((alert) => (
              <button
                key={alert.id}
                type="button"
                onClick={() =>
                  navigate(`/stock/${encodeURIComponent(alert.symbol)}`)
                }
                className="rounded border p-2.5 text-left text-xs transition-colors"
                style={{
                  ...ELEVATED_CARD_STYLE,
                  borderColor:
                    alert.severity === 'high'
                      ? 'var(--warn)'
                      : 'var(--border-subtle)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-bold" style={{ color: 'var(--accent)' }}>
                    {alert.symbol}
                  </span>
                  <span style={{ color: 'var(--text-secondary)', ...TABULAR_STYLE }}>
                    {formatDateShort(alert.date)}
                  </span>
                </div>
                <div className="mt-1 font-semibold">{alert.title}</div>
                <p
                  className="mt-0.5 line-clamp-2 text-[11px]"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {alert.description}
                </p>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Navigation Tabs */}
      <div
        className="flex flex-wrap items-center gap-1.5 rounded border p-2"
        style={SURFACE_CARD_STYLE}
        role="tablist"
        aria-label="Smart Money categories"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => selectTab(tab.id)}
              className="inline-flex min-h-[48px] md:min-h-[42px] items-center gap-2 rounded border px-3 py-1.5 text-xs font-semibold transition-colors"
              style={{
                ...TABULAR_STYLE,
                backgroundColor: active ? 'var(--accent)' : 'var(--bg-elevated)',
                borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                color: active ? 'var(--accent-fg)' : 'var(--text-primary)',
              }}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{tab.label}</span>
              <span
                className="rounded-sm px-1.5 py-0.5 text-[10px]"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  color: 'var(--text-primary)',
                }}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {errorMsg && (
        <div
          className="rounded border px-4 py-3 text-xs"
          style={{
            borderColor: 'var(--loss)',
            backgroundColor: 'var(--loss-soft, rgba(244, 63, 94, 0.12))',
            color: 'var(--loss-text, var(--loss))',
          }}
        >
          {errorMsg}
        </div>
      )}

      {/* Tab Content */}
      {activeTab === 'FUNDS' && (
        <div className="space-y-3">
          <div
            role="note"
            className="flex items-start gap-2.5 rounded border px-3.5 py-2.5 text-xs"
            style={{
              backgroundColor: 'var(--warn-soft, rgba(245, 158, 11, 0.12))',
              borderColor: 'var(--warn)',
              color: 'var(--warn-text, var(--warn))',
            }}
          >
            <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              <strong>13F Filing Notice:</strong> {LAG_NOTICE}
            </span>
          </div>

          {isLoading && funds.length === 0 ? (
            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
              {[0, 1, 2, 3, 4, 5].map((idx) => (
                <div
                  key={idx}
                  className="h-36 skeleton-shimmer rounded border"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
              ))}
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
              {funds.map((fund) => (
                <button
                  key={fund.id}
                  type="button"
                  onClick={() =>
                    navigate(`/smart-money/funds/${encodeURIComponent(fund.id)}`)
                  }
                  className="flex flex-col justify-between rounded border p-4 text-left transition-colors hover:opacity-95"
                  style={SURFACE_CARD_STYLE}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <h2
                        className="text-sm font-bold"
                        style={{ color: 'var(--accent)' }}
                      >
                        {fund.name}
                      </h2>
                      <span
                        className="rounded-sm border px-2 py-0.5 text-[11px] font-semibold font-mono"
                        style={{ ...ELEVATED_CARD_STYLE, ...TABULAR_STYLE }}
                      >
                        {formatMarketCap(fund.aumBillions)} AUM
                      </span>
                    </div>
                    <div
                      className="mt-0.5 text-xs font-medium"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {fund.manager} · {fund.strategy}
                    </div>
                    <p
                      className="mt-2 line-clamp-2 text-xs"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {fund.description}
                    </p>
                  </div>

                  <div
                    className="mt-3 flex items-center justify-between border-t pt-2 text-[11px]"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-secondary)',
                      ...TABULAR_STYLE,
                    }}
                  >
                    <span>CIK {fund.cik}</span>
                    <span>
                      {fund.latestReportPeriod
                        ? `Qtr ${fund.latestReportPeriod}`
                        : 'View Portfolio →'}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'INSIDERS' && (
        <div className="space-y-3">
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded border p-3 text-xs"
            style={SURFACE_CARD_STYLE}
          >
            <span style={{ color: 'var(--text-secondary)' }}>
              Near-real-time SEC Form 4 officer &amp; director trades
            </span>
            <label className="inline-flex cursor-pointer items-center gap-2 font-medium">
              <input
                type="checkbox"
                checked={notableOnly}
                onChange={(e) => setNotableOnly(e.target.checked)}
              />
              <span>Notable cluster buys &amp; whale trades only</span>
            </label>
          </div>
          <InsiderTable
            trades={insiders}
            fxRate={fx.rate}
            onSelectTicker={(sym) =>
              navigate(`/stock/${encodeURIComponent(sym)}`)
            }
            isLoading={isLoading}
          />
        </div>
      )}

      {activeTab === 'CONGRESS' && (
        <div className="space-y-3">
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded border p-3 text-xs"
            style={SURFACE_CARD_STYLE}
          >
            <div
              className="inline-flex rounded border p-0.5"
              style={ELEVATED_CARD_STYLE}
              role="group"
              aria-label="Filter by chamber"
            >
              {(['ALL', 'House', 'Senate'] as const).map((ch) => {
                const active = chamberFilter === ch;
                return (
                  <button
                    key={ch}
                    type="button"
                    onClick={() => setChamberFilter(ch)}
                    aria-pressed={active}
                    className="min-h-[48px] md:min-h-[30px] rounded-sm px-2.5 py-1 text-xs font-medium"
                    style={{
                      backgroundColor: active ? 'var(--accent)' : 'transparent',
                      color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
                    }}
                  >
                    {ch === 'ALL' ? 'All Chambers' : ch}
                  </button>
                );
              })}
            </div>

            <input
              type="text"
              value={politicianFilter}
              onChange={(e) => setPoliticianFilter(e.target.value)}
              placeholder="Filter politician..."
              aria-label="Filter by politician name"
              className="h-12 md:h-9 w-48 rounded border px-2.5 text-xs outline-none"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            />
          </div>

          <CongressTable
            trades={congress}
            onSelectTicker={(sym) =>
              navigate(`/stock/${encodeURIComponent(sym)}`)
            }
            onSelectPolitician={(pol) => setPoliticianFilter(pol)}
            isLoading={isLoading}
          />
        </div>
      )}

      {activeTab === 'INVESTOR_NEWS' && (
        <NewsFeed
          clusters={investorNews}
          activeSymbol={symbolFilter.trim() || undefined}
          onSelectTicker={(sym) =>
            navigate(`/stock/${encodeURIComponent(sym)}`)
          }
          isLoading={isLoading}
        />
      )}
    </div>
  );
};

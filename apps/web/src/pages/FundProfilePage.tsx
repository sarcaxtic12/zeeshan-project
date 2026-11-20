import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { FundProfile } from '@meridian/shared';
import { ArrowLeft, Building2, Clock } from 'lucide-react';
import {
  dedupeFundHoldings,
  FundPortfolioChart,
} from '../components/smartMoney/FundPortfolioChart';
import { InstitutionalTable } from '../components/smartMoney/InstitutionalTable';
import {
  ELEVATED_CARD_STYLE,
  SURFACE_CARD_STYLE,
  TABULAR_STYLE,
} from '../components/charts/chartUtils';
import { useLiveQuotes } from '../hooks/useLiveQuotes';
import { apiGet } from '../lib/api';
import { useScreenContext } from '../lib/contextBus';
import { formatDateShort, formatMarketCap } from '../lib/format';

const DEFAULT_LAG_NOTICE =
  'SEC Form 13F filings are delayed up to 45 days after quarter-end.';

export const FundProfilePage: React.FC = () => {
  const { fundId = '' } = useParams<{ fundId: string }>();
  const navigate = useNavigate();
  const { updateScreenContext } = useScreenContext();
  const { fx } = useLiveQuotes();

  const [fund, setFund] = useState<FundProfile | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!fundId) return;
    let cancelled = false;
    setIsLoading(true);
    setErrorMsg(null);

    void apiGet<FundProfile>(
      `/api/smart-money/funds/${encodeURIComponent(fundId)}`,
    )
      .then((res) => {
        if (!cancelled) {
          setFund(res);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : 'Unable to load institutional fund profile.',
          );
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [fundId]);

  const holdings = useMemo(
    () => dedupeFundHoldings(fund?.holdings ?? []),
    [fund?.holdings],
  );

  useEffect(() => {
    if (!fund) return;
    updateScreenContext({
      route: `/smart-money/funds/${fund.id}`,
      visibleFilingsCount: holdings.length,
      contextChipLabel: `${fund.name} · ${holdings.length} holdings`,
    });
  }, [fund, holdings.length, updateScreenContext]);

  if (isLoading && !fund) {
    return (
      <div className="mx-auto max-w-[1440px] space-y-4 px-3 py-4 sm:px-5">
        <div
          className="h-32 skeleton-shimmer rounded border"
          style={{ borderColor: 'var(--border-subtle)' }}
          role="status"
          aria-label="Loading fund profile"
        />
        <div
          className="h-72 skeleton-shimmer rounded border"
          style={{ borderColor: 'var(--border-subtle)' }}
        />
      </div>
    );
  }

  if (!fund) {
    return (
      <div className="mx-auto max-w-[1440px] space-y-4 px-3 py-4 sm:px-5">
        <button
          type="button"
          onClick={() => navigate('/smart-money')}
          className="inline-flex min-h-[48px] md:min-h-[38px] items-center gap-1.5 rounded border px-3 py-1.5 text-xs font-medium"
          style={ELEVATED_CARD_STYLE}
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to Smart Money</span>
        </button>
        <div
          className="rounded border p-6 text-xs"
          style={SURFACE_CARD_STYLE}
        >
          {errorMsg || `Fund "${fundId}" was not found.`}
        </div>
      </div>
    );
  }

  const lagNotice = fund.lagNotice || DEFAULT_LAG_NOTICE;

  return (
    <div className="mx-auto max-w-[1440px] space-y-4 px-3 py-4 sm:px-5">
      {/* Breadcrumb */}
      <div>
        <button
          type="button"
          onClick={() => navigate('/smart-money')}
          className="inline-flex min-h-[48px] md:min-h-[38px] items-center gap-1.5 rounded border px-3 py-1.5 text-xs font-medium"
          style={ELEVATED_CARD_STYLE}
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>All Institutional Funds</span>
        </button>
      </div>

      {/* Fund Profile Header */}
      <section
        className="rounded border p-4"
        style={SURFACE_CARD_STYLE}
        aria-label={`${fund.name} overview`}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Building2
                className="h-5 w-5"
                style={{ color: 'var(--accent)' }}
                aria-hidden="true"
              />
              <h1 className="text-lg font-bold tracking-tight">{fund.name}</h1>
            </div>
            <div
              className="mt-1 text-xs font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              Manager: <strong style={{ color: 'var(--text-primary)' }}>{fund.manager}</strong> ·{' '}
              Strategy: {fund.strategy} · SEC CIK{' '}
              <span className="font-mono">{fund.cik}</span>
            </div>
            <p
              className="mt-2 max-w-3xl text-xs leading-relaxed"
              style={{ color: 'var(--text-secondary)' }}
            >
              {fund.description}
            </p>
          </div>

          <div
            className="grid grid-cols-2 gap-2 text-xs sm:flex sm:flex-wrap"
            style={TABULAR_STYLE}
          >
            <div className="rounded border px-3 py-2" style={ELEVATED_CARD_STYLE}>
              <div className="text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                Est. Equity AUM
              </div>
              <div className="font-mono text-sm font-bold">
                {formatMarketCap(fund.aumBillions)}
              </div>
            </div>
            {fund.latestReportPeriod && (
              <div className="rounded border px-3 py-2" style={ELEVATED_CARD_STYLE}>
                <div className="text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                  Report Period
                </div>
                <div className="font-mono text-sm font-bold">
                  {fund.latestReportPeriod}
                </div>
              </div>
            )}
            {fund.latestFilingDate && (
              <div className="rounded border px-3 py-2" style={ELEVATED_CARD_STYLE}>
                <div className="text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                  Filed Date
                </div>
                <div className="font-mono text-sm font-bold">
                  {formatDateShort(fund.latestFilingDate)}
                </div>
              </div>
            )}
          </div>
        </div>

        <div
          role="note"
          className="mt-3 flex items-center gap-2 rounded border px-3 py-2 text-xs"
          style={{
            backgroundColor: 'var(--warn-soft, rgba(245, 158, 11, 0.12))',
            borderColor: 'var(--warn)',
            color: 'var(--warn-text, var(--warn))',
          }}
        >
          <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{lagNotice}</span>
        </div>
      </section>

      {/* Portfolio Concentration Chart */}
      <FundPortfolioChart
        fund={fund}
        holdings={holdings}
        onSelectTicker={(sym) => navigate(`/stock/${encodeURIComponent(sym)}`)}
        isLoading={isLoading}
      />

      {/* Full Top Holdings & QoQ Changes Table */}
      <InstitutionalTable
        holdings={holdings}
        lagNotice={lagNotice}
        fxRate={fx.rate}
        onSelectTicker={(sym) => navigate(`/stock/${encodeURIComponent(sym)}`)}
        onSelectFund={(id) =>
          navigate(`/smart-money/funds/${encodeURIComponent(id)}`)
        }
        isLoading={isLoading}
      />
    </div>
  );
};

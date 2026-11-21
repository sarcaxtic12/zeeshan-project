import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  getFundProfileById,
  type DataProvenance,
  type FundProfile,
} from '@meridian/shared';
import { ArrowLeft, Building2, Clock } from 'lucide-react';
import {
  GlassBadge,
  GlassButton,
  GlassVessel,
} from '../components/glass';
import {
  dedupeFundHoldings,
  FundPortfolioChart,
} from '../components/smartMoney/FundPortfolioChart';
import { InstitutionalTable } from '../components/smartMoney/InstitutionalTable';
import { useLiveQuotes } from '../hooks/useLiveQuotes';
import { apiGet } from '../lib/api';
import { useScreenContext } from '../lib/contextBus';
import { formatDateShort, formatMarketCap } from '../lib/format';

const DEFAULT_LAG_NOTICE =
  'SEC Form 13F-HR filings are delayed up to 45 days after quarter-end and fetched lazily from official SEC EDGAR (cached 24h in SQLite).';

export const FundProfilePage: React.FC = () => {
  const { fundId = '' } = useParams<{ fundId: string }>();
  const navigate = useNavigate();
  const { updateScreenContext } = useScreenContext();
  const { fx } = useLiveQuotes();

  const staticFund = useMemo(() => getFundProfileById(fundId), [fundId]);

  const [fund, setFund] = useState<FundProfile | null>(staticFund ?? null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!fundId) return;
    let cancelled = false;
    setIsLoading(true);
    setErrorMsg(null);
    setFund(getFundProfileById(fundId) ?? null);

    void apiGet<FundProfile>(
      `/api/smart-money/funds/${encodeURIComponent(fundId)}`,
    )
      .then((res) => {
        if (!cancelled && res) {
          setFund(res);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : 'Live SEC 13F data unavailable right now — tap to retry.',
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
      route: `/funds/${fund.id}`,
      visibleFilingsCount: holdings.length,
      contextChipLabel: `${fund.name} · ${holdings.length} 13F holdings`,
    });
  }, [fund, holdings.length, updateScreenContext]);

  if (isLoading && !fund) {
    return (
      <div className="space-y-4">
        <div
          className="h-32 skeleton-shimmer"
          role="status"
          aria-label="Loading fund profile"
        />
        <div className="h-72 skeleton-shimmer" />
      </div>
    );
  }

  if (!fund) {
    return (
      <div className="space-y-4">
        <GlassButton
          size="sm"
          variant="subtle"
          leftIcon={<ArrowLeft className="h-3.5 w-3.5" />}
          onClick={() => navigate('/smart-money?tab=FUNDS')}
        >
          Back to Institutional Funds
        </GlassButton>
        <GlassVessel padding="lg">
          <p className="text-xs text-secondary">
            {errorMsg || `Institutional fund "${fundId}" was not found.`}
          </p>
        </GlassVessel>
      </div>
    );
  }

  const lagNotice = fund.lagNotice || DEFAULT_LAG_NOTICE;
  const provenance: DataProvenance =
    fund.provenance ?? (holdings.length > 0 ? 'live' : 'unavailable');

  return (
    <div className="space-y-5 animate-enter">
      {/* Breadcrumb */}
      <div>
        <GlassButton
          size="sm"
          variant="subtle"
          leftIcon={<ArrowLeft className="h-3.5 w-3.5" />}
          onClick={() => navigate('/smart-money?tab=FUNDS')}
        >
          All Institutional 13F Funds
        </GlassButton>
      </div>

      {/* Fund Profile Header */}
      <GlassVessel
        padding="lg"
        variant="elevated"
        aria-label={`${fund.name} overview`}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <Building2
                className="h-5 w-5 text-accent"
                aria-hidden="true"
              />
              <h1 className="text-xl font-bold tracking-tight text-primary">
                {fund.name}
              </h1>
              <GlassBadge variant="provenance" value={provenance} />
            </div>
            <div className="mt-1 text-xs font-medium text-secondary">
              Manager: <strong className="text-primary">{fund.manager}</strong>{' '}
              · Strategy: {fund.strategy} · SEC CIK{' '}
              <span className="font-mono">{fund.cik}</span>
            </div>
            <p className="mt-2 max-w-3xl text-xs leading-relaxed text-secondary">
              {fund.description}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <div className="lg-reading-well px-3.5 py-2">
              <div className="text-[10px] text-secondary">Est. Equity AUM</div>
              <div className="tabular-nums font-mono text-sm font-bold text-primary">
                {formatMarketCap(fund.aumBillions)}
              </div>
            </div>
            {fund.latestReportPeriod && (
              <div className="lg-reading-well px-3.5 py-2">
                <div className="text-[10px] text-secondary">Report Period</div>
                <div className="tabular-nums font-mono text-sm font-bold text-primary">
                  {fund.latestReportPeriod}
                </div>
              </div>
            )}
            {fund.latestFilingDate && (
              <div className="lg-reading-well px-3.5 py-2">
                <div className="text-[10px] text-secondary">Filed Date</div>
                <div className="tabular-nums font-mono text-sm font-bold text-primary">
                  {formatDateShort(fund.latestFilingDate)}
                </div>
              </div>
            )}
          </div>
        </div>

        <div
          role="note"
          className="mt-4 flex items-center gap-2 rounded-full border border-[var(--warn-border)] bg-[var(--warn-soft)] px-4 py-2 text-xs text-warn-text"
        >
          <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{lagNotice}</span>
        </div>

        {errorMsg && (
          <p className="mt-2 text-xs text-loss-text">{errorMsg}</p>
        )}
      </GlassVessel>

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
        onSelectFund={(id) => navigate(`/funds/${encodeURIComponent(id)}`)}
        isLoading={isLoading}
      />
    </div>
  );
};

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Briefcase,
  Edit3,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  computePortfolioSummary,
  getTickerProfile,
  normalizeTickerSymbol,
  type CurrencyCode,
  type DataProvenance,
  type PortfolioPosition,
  type PortfolioSummary,
} from '@meridian/shared';
import {
  GlassBadge,
  GlassButton,
  GlassOrb,
  GlassSegmentedPill,
  GlassSheet,
  GlassVessel,
} from '../../components/glass';
import { onRealtimeStateSync, useLiveQuotes } from '../../hooks/useLiveQuotes';
import { useTheme } from '../../hooks/useTheme';
import {
  InlineError,
  showSnackbar,
  SurfaceTile,
  uxRadius,
  uxSurface,
} from '../../design-system';
import { apiDelete, apiGet, apiPut } from '../../lib/api';
import {
  formatCurrency,
  formatRelativeSeconds,
  formatSignedDollar,
  formatSignedPercent,
} from '../../lib/format';

const QUICK_TICKER_SUGGESTIONS = [
  'NVDA',
  'AAPL',
  'MSFT',
  'XEQT.TO',
  'VFV.TO',
  'SHOP.TO',
  'SPY',
  'QQQ',
];

export const PortfolioPage: React.FC = () => {
  const navigate = useNavigate();
  const { primaryCurrency, setPrimaryCurrency } = useTheme();
  const { quotesBySymbol, fx } = useLiveQuotes();

  const [serverSummary, setServerSummary] = useState<PortfolioSummary | null>(
    null,
  );
  const [positions, setPositions] = useState<PortfolioPosition[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [offlineWarning, setOfflineWarning] = useState<string | null>(null);

  // Add / Edit Position Sheet state
  const [sheetOpen, setSheetOpen] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [editingSymbol, setEditingSymbol] = useState('');
  const [sharesInput, setSharesInput] = useState('10');
  const [avgCostInput, setAvgCostInput] = useState('125.00');
  const [costCurrency, setCostCurrency] = useState<CurrencyCode>('USD');
  const [notesInput, setNotesInput] = useState('');
  const [saving, setSaving] = useState(false);

  const loadPortfolio = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const res = await apiGet<
        PortfolioSummary | { summary?: PortfolioSummary; positions?: PortfolioPosition[] }
      >('/api/portfolio');
      if (res && 'totalMarketValueUsd' in res) {
        setServerSummary(res);
        setPositions(res.positions.map((p) => p.position));
      } else if (res && 'summary' in res && res.summary) {
        setServerSummary(res.summary);
        setPositions(res.summary.positions.map((p) => p.position));
      } else if (res && 'positions' in res && Array.isArray(res.positions)) {
        setPositions(res.positions);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Unable to load portfolio positions.',
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPortfolio();
  }, [loadPortfolio]);

  // Live Discord-to-Web state_sync when /portfolio modifies positions
  useEffect(() => {
    return onRealtimeStateSync((domain) => {
      if (domain === 'portfolio') {
        void loadPortfolio();
      }
    });
  }, [loadPortfolio]);

  const effectiveFxRate = serverSummary?.fxRate ?? fx.rate ?? null;

  // Recompute live dual-currency P&L whenever live quotes or FX rate update
  const liveSummary = useMemo<PortfolioSummary>(() => {
    if (positions.length === 0 && serverSummary) {
      return serverSummary;
    }
    return computePortfolioSummary(positions, quotesBySymbol, effectiveFxRate);
  }, [positions, quotesBySymbol, effectiveFxRate, serverSummary]);

  const openAddModal = (presetSymbol = '') => {
    setEditingSymbol(presetSymbol);
    setSharesInput('10');
    setAvgCostInput('100.00');
    setCostCurrency(presetSymbol.endsWith('.TO') ? 'CAD' : primaryCurrency);
    setNotesInput('');
    setModalError(null);
    setSheetOpen(true);
  };

  const openEditModal = (pos: PortfolioPosition) => {
    setEditingSymbol(pos.symbol);
    setSharesInput(String(pos.shares));
    setAvgCostInput(String(pos.avgCost));
    setCostCurrency(pos.costCurrency);
    setNotesInput(pos.notes ?? '');
    setModalError(null);
    setSheetOpen(true);
  };

  const handleSavePosition = async (event: React.FormEvent) => {
    event.preventDefault();
    setFeedbackMsg(null);
    setOfflineWarning(null);
    setModalError(null);

    const canonicalSymbol = normalizeTickerSymbol(editingSymbol);
    const shares = Number.parseFloat(sharesInput);
    const avgCost = Number.parseFloat(avgCostInput);

    if (!canonicalSymbol) {
      setModalError('Please enter a valid stock or ETF symbol (like NVDA or XEQT.TO).');
      return;
    }
    if (!Number.isFinite(shares) || shares <= 0) {
      setModalError('Shares must be a positive number.');
      return;
    }
    if (!Number.isFinite(avgCost) || avgCost <= 0) {
      setModalError('Average cost must be a positive number.');
      return;
    }

    setSaving(true);
    const savedPos: PortfolioPosition = {
      id: `pos-${canonicalSymbol}`,
      symbol: canonicalSymbol,
      shares,
      avgCost,
      costCurrency,
      notes: notesInput.trim() || null,
      updatedAt: new Date().toISOString(),
    };

    try {
      await apiPut(
        `/api/portfolio/${encodeURIComponent(canonicalSymbol)}`,
        {
          symbol: canonicalSymbol,
          shares,
          avgCost,
          costCurrency,
          notes: notesInput.trim() || null,
        },
      );
      setPositions((prev) => {
        const filtered = prev.filter(
          (p) => normalizeTickerSymbol(p.symbol) !== canonicalSymbol,
        );
        return [...filtered, savedPos];
      });
      setFeedbackMsg(`Saved ${canonicalSymbol} (${shares} shares @ ${formatCurrency(avgCost, costCurrency)}).`);
      setSheetOpen(false);
      void loadPortfolio();
    } catch (err) {
      setModalError(
        err instanceof Error
          ? err.message
          : `Could not save ${canonicalSymbol} to the server. Please try again.`,
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDeletePosition = async (symbol: string) => {
    const canonical = normalizeTickerSymbol(symbol);
    const prevPositions = positions;
    const removed = prevPositions.find(
      (p) => normalizeTickerSymbol(p.symbol) === canonical,
    );
    setErrorMsg(null);
    setOfflineWarning(null);
    setPositions((prev) =>
      prev.filter((p) => normalizeTickerSymbol(p.symbol) !== canonical),
    );
    try {
      await apiDelete(`/api/portfolio/${encodeURIComponent(canonical)}`);
      if (removed) {
        showSnackbar({
          message: `Removed ${canonical} from your portfolio.`,
          actionLabel: 'Undo',
          onAction: async () => {
            try {
              await apiPut(`/api/portfolio/${encodeURIComponent(canonical)}`, {
                symbol: canonical,
                shares: removed.shares,
                avgCost: removed.avgCost,
                costCurrency: removed.costCurrency,
                notes: removed.notes,
              });
              setPositions((prev) => [
                ...prev.filter(
                  (p) => normalizeTickerSymbol(p.symbol) !== canonical,
                ),
                removed,
              ]);
              void loadPortfolio();
            } catch (undoErr) {
              showSnackbar({
                message:
                  undoErr instanceof Error
                    ? undoErr.message
                    : `Could not restore ${canonical}.`,
                tone: 'loss',
              });
            }
          },
        });
      }
      void loadPortfolio();
    } catch (err) {
      setPositions(prevPositions);
      setErrorMsg(
        err instanceof Error
          ? err.message
          : `Could not remove ${canonical} from the server.`,
      );
    }
  };

  const isCadPrimary = primaryCurrency === 'CAD';
  const totalValuePrimary = isCadPrimary
    ? liveSummary.totalMarketValueCad
    : liveSummary.totalMarketValueUsd;
  const totalValueSecondary = isCadPrimary
    ? liveSummary.totalMarketValueUsd
    : liveSummary.totalMarketValueCad;

  const totalCostPrimary = isCadPrimary
    ? liveSummary.totalCostBasisCad
    : liveSummary.totalCostBasisUsd;
  const totalCostSecondary = isCadPrimary
    ? liveSummary.totalCostBasisUsd
    : liveSummary.totalCostBasisCad;

  const totalUnrealizedPrimary = isCadPrimary
    ? liveSummary.totalUnrealizedGainCad
    : liveSummary.totalUnrealizedGainUsd;
  const totalUnrealizedSecondary = isCadPrimary
    ? liveSummary.totalUnrealizedGainUsd
    : liveSummary.totalUnrealizedGainCad;

  const totalDayPrimary = isCadPrimary
    ? liveSummary.totalDayChangeCad
    : liveSummary.totalDayChangeUsd;
  const totalDaySecondary = isCadPrimary
    ? liveSummary.totalDayChangeUsd
    : liveSummary.totalDayChangeCad;

  const secondaryCode: CurrencyCode = isCadPrimary ? 'USD' : 'CAD';
  const topHoldingWeight =
    liveSummary.positions.length > 0
      ? Math.max(...liveSummary.positions.map((p) => p.weightPct))
      : 0;

  return (
    <div className="space-y-5">
      <h1 className="sr-only" tabIndex={-1}>
        Portfolio
      </h1>

      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <GlassBadge
            variant="provenance"
            value={liveSummary.provenance ?? 'live'}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <GlassSegmentedPill
            size="sm"
            ariaLabel="Primary portfolio display currency"
            options={[
              { value: 'CAD', label: 'CAD Primary' },
              { value: 'USD', label: 'USD Primary' },
            ]}
            value={primaryCurrency}
            onChange={setPrimaryCurrency}
          />

          <GlassButton
            size="sm"
            variant="subtle"
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={() => void loadPortfolio()}
          >
            Refresh
          </GlassButton>

          <GlassButton
            size="sm"
            variant="primary"
            leftIcon={<Plus className="h-4 w-4" />}
            onClick={() => openAddModal('')}
          >
            Add Position
          </GlassButton>
        </div>
      </div>

      {feedbackMsg && (
        <div
          role="status"
          className={`${uxSurface({ tier: 'nested', radius: 'pill', tone: 'gain', border: 'subtle' })} px-4 py-2 text-xs font-medium text-gain-text`}
        >
          {feedbackMsg}
        </div>
      )}

      {offlineWarning && (
        <div
          role="status"
          className={`${uxSurface({ tier: 'nested', radius: 'pill', tone: 'warn', border: 'subtle' })} px-4 py-2 text-xs font-medium text-warn-text`}
        >
          {offlineWarning}
        </div>
      )}

      {errorMsg && (
        <InlineError
          message={errorMsg}
          onRetry={() => void loadPortfolio()}
        />
      )}

      {/* Centerpiece Portfolio Allocation Orb & Dual-Currency Summary Vessel */}
      <GlassVessel padding="lg" variant="elevated">
        <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-12">
          {/* Centerpiece Circular Orb (4 cols) */}
          <div className="flex flex-col items-center justify-center text-center lg:col-span-4">
            <GlassOrb
              size="hero"
              data-testid="portfolio-centerpiece-orb"
              tone={liveSummary.totalUnrealizedGainPct >= 0 ? 'gain' : 'loss'}
              progress={
                liveSummary.totalPositionsCount > 0
                  ? Math.min(100, Math.max(15, 100 - topHoldingWeight * 0.4))
                  : 0
              }
              pulseBead={liveSummary.totalDayChangePct >= 0 ? 'gain' : 'loss'}
              label={formatCurrency(totalValuePrimary, primaryCurrency, {
                compact: true,
              })}
              sublabel={`${liveSummary.totalPositionsCount} ${
                liveSummary.totalPositionsCount === 1 ? 'Holding' : 'Holdings'
              }`}
            />
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              <GlassBadge size="xs" tone="accent">
                USD/CAD{' '}
                {effectiveFxRate !== null && Number.isFinite(effectiveFxRate)
                  ? effectiveFxRate.toFixed(4)
                  : '—'}
              </GlassBadge>
              {topHoldingWeight > 45 && (
                <GlassBadge size="xs" tone="warn">
                  Top Concentration {topHoldingWeight.toFixed(0)}%
                </GlassBadge>
              )}
            </div>
          </div>

          {/* Dual-Currency Summary Metrics (8 cols) */}
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:col-span-8">
            <SurfaceTile padding="sm" className="p-4">
              <div className="text-xs font-medium text-secondary">
                Total Market Value
              </div>
              <div
                data-testid="portfolio-total-value"
                className="tabular-nums mt-1 font-mono text-2xl font-bold text-primary"
              >
                {formatCurrency(totalValuePrimary, primaryCurrency)}
              </div>
              <div className="tabular-nums mt-0.5 font-mono text-xs text-secondary">
                {formatCurrency(totalValueSecondary, secondaryCode)} • Cost
                Basis: {formatCurrency(totalCostPrimary, primaryCurrency)} (
                {formatCurrency(totalCostSecondary, secondaryCode)})
              </div>
            </SurfaceTile>

            <SurfaceTile padding="sm" className="p-4">
              <div className="text-xs font-medium text-secondary">
                Today&apos;s Session P&amp;L
              </div>
              <div
                data-testid="portfolio-day-pnl"
                className={`tabular-nums mt-1 font-mono text-2xl font-bold ${
                  totalDayPrimary >= 0 ? 'text-gain-text' : 'text-loss-text'
                }`}
              >
                {formatSignedDollar(totalDayPrimary, primaryCurrency)}
              </div>
              <div className="tabular-nums mt-0.5 font-mono text-xs text-secondary">
                {formatSignedDollar(totalDaySecondary, secondaryCode)} (
                {formatSignedPercent(liveSummary.totalDayChangePct, {
                  withArrow: Math.abs(liveSummary.totalDayChangePct) >= 1e-9,
                })}
                )
              </div>
            </SurfaceTile>

            <SurfaceTile padding="sm" className="p-4">
              <div className="text-xs font-medium text-secondary">
                Total Unrealized Gain / Loss
              </div>
              <div
                data-testid="portfolio-unrealized-pnl"
                className={`tabular-nums mt-1 font-mono text-xl font-bold ${
                  totalUnrealizedPrimary >= 0
                    ? 'text-gain-text'
                    : 'text-loss-text'
                }`}
              >
                {formatSignedDollar(totalUnrealizedPrimary, primaryCurrency)}{' '}
                <span className="text-sm tabular-nums">
                  (
                  {formatSignedPercent(liveSummary.totalUnrealizedGainPct, {
                    withArrow:
                      Math.abs(liveSummary.totalUnrealizedGainPct) >= 1e-9,
                  })}
                  )
                </span>
              </div>
              <div className="tabular-nums mt-0.5 font-mono text-xs text-secondary">
                {formatSignedDollar(totalUnrealizedSecondary, secondaryCode)}
              </div>
            </SurfaceTile>

            <SurfaceTile padding="sm" className="flex flex-col justify-between p-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-primary">
                <ShieldCheck className="h-4 w-4 text-gain-text" />
                <span>Holdings Mix &amp; Concentration</span>
              </div>
              <p className="mt-1 text-xs leading-relaxed tabular-nums text-secondary">
                {liveSummary.positions.length > 0
                  ? `${liveSummary.positions.length} active holdings · Largest position is ${topHoldingWeight.toFixed(1)}% of your portfolio.`
                  : 'Add shares below to track your CAD/USD value and prioritize news for stocks you own.'}
              </p>
              <div className="mt-2 font-mono text-xs tabular-nums text-muted">
                Updated {formatRelativeSeconds(liveSummary.asOf)}
              </div>
            </SurfaceTile>
          </div>
        </div>
      </GlassVessel>

      {/* Holdings List */}
      <GlassVessel
        padding="md"
        header={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Briefcase className="h-4 w-4 text-accent" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-primary tabular-nums">
                Your Holdings ({liveSummary.positions.length})
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-muted">Quick add:</span>
              {QUICK_TICKER_SUGGESTIONS.map((sym) => (
                <button
                  key={sym}
                  type="button"
                  onClick={() => openAddModal(sym)}
                  className={`coarse-hit-target ${uxRadius('pill')} border border-[var(--border-subtle)] bg-[var(--surface-low)] px-2.5 py-0.5 font-mono text-xs font-medium text-secondary hover:border-accent hover:text-primary`}
                >
                  +{sym}
                </button>
              ))}
            </div>
          </div>
        }
      >
        {isLoading && liveSummary.positions.length === 0 ? (
          <div className="space-y-3 py-2">
            <div className={`h-16 skeleton-shimmer ${uxRadius('nested')}`} />
            <div className={`h-16 skeleton-shimmer ${uxRadius('nested')}`} />
          </div>
        ) : liveSummary.positions.length === 0 ? (
          <div className="py-10 text-center">
            <p className="text-sm font-medium text-primary">
              No portfolio positions logged yet.
            </p>
            <p className="mt-1 text-xs text-secondary">
              Track US equities (<code className="font-mono">NVDA</code>,{' '}
              <code className="font-mono">AAPL</code>), Canadian TSX stocks/ETFs
              (<code className="font-mono">XEQT.TO</code>,{' '}
              <code className="font-mono">VFV.TO</code>,{' '}
              <code className="font-mono">SHOP.TO</code>), or US ETFs (
              <code className="font-mono">SPY</code>,{' '}
              <code className="font-mono">QQQ</code>).
            </p>
            <div className="mt-4">
              <GlassButton
                variant="primary"
                size="sm"
                leftIcon={<Plus className="h-4 w-4" />}
                onClick={() => openAddModal('NVDA')}
              >
                Add First Position
              </GlassButton>
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            {liveSummary.positions.map((item) => {
              const { position } = item;
              const profile = getTickerProfile(position.symbol);
              const marketValPrimary = isCadPrimary
                ? item.marketValueCad
                : item.marketValueUsd;
              const marketValSecondary = isCadPrimary
                ? item.marketValueUsd
                : item.marketValueCad;
              const unrealizedPrimary = isCadPrimary
                ? item.unrealizedGainCad
                : item.unrealizedGainUsd;
              const dayDeltaPrimary = isCadPrimary
                ? item.dayChangeCad
                : item.dayChangeUsd;

              const provenance: DataProvenance = item.provenance;

              return (
                <SurfaceTile
                  key={position.symbol}
                  data-testid={`portfolio-row-${position.symbol}`}
                  padding="sm"
                  className="flex flex-wrap items-center justify-between gap-4"
                >
                  <div className="min-w-[200px] flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          navigate(
                            `/stock/${encodeURIComponent(position.symbol)}`,
                          )
                        }
                        className="font-mono text-base font-bold text-primary hover:text-accent"
                      >
                        {position.symbol}
                      </button>
                      <span className="text-xs text-secondary">
                        {profile?.name ?? position.symbol}
                      </span>
                      <GlassBadge
                        size="xs"
                        variant="provenance"
                        value={provenance}
                      />
                      <GlassBadge size="xs" tone="accent">
                        {item.weightPct.toFixed(1)}% weight
                      </GlassBadge>
                    </div>

                    <div className="tabular-nums mt-1 flex flex-wrap items-center gap-3 font-mono text-xs text-secondary">
                      <span className="tabular-nums">
                        <strong>{position.shares}</strong> shares @ avg{' '}
                        {formatCurrency(
                          position.avgCost,
                          position.costCurrency,
                        )}{' '}
                        {position.costCurrency}
                      </span>
                      <span className="tabular-nums">
                        • Cost Basis:{' '}
                        {formatCurrency(
                          isCadPrimary ? item.costBasisCad : item.costBasisUsd,
                          primaryCurrency,
                        )}
                      </span>
                      {position.notes && (
                        <span className="italic text-muted">
                          “{position.notes}”
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Live Valuation & P&L */}
                  <div className="flex flex-wrap items-center gap-5">
                    <div className="text-end">
                      <div className="text-xs uppercase text-muted">
                        Market Value
                      </div>
                      <div className="tabular-nums font-mono text-sm font-bold text-primary">
                        {formatCurrency(marketValPrimary, primaryCurrency)}
                      </div>
                      <div className="tabular-nums font-mono text-xs text-secondary">
                        {formatCurrency(marketValSecondary, secondaryCode)}
                      </div>
                    </div>

                    <div className="text-end">
                      <div className="text-xs uppercase text-muted">
                        Today&apos;s Change
                      </div>
                      <div
                        className={`tabular-nums font-mono text-xs font-semibold ${
                          (dayDeltaPrimary ?? 0) >= 0
                            ? 'text-gain-text'
                            : 'text-loss-text'
                        }`}
                      >
                        {formatSignedDollar(dayDeltaPrimary, primaryCurrency)}
                      </div>
                      <div className="tabular-nums font-mono text-xs text-secondary">
                        {formatSignedPercent(item.dayChangePct, {
                          withArrow: true,
                        })}
                      </div>
                    </div>

                    <div className="text-end">
                      <div className="text-xs uppercase text-muted">
                        Total Profit / Loss
                      </div>
                      <div
                        className={`tabular-nums font-mono text-xs font-semibold ${
                          (unrealizedPrimary ?? 0) >= 0
                            ? 'text-gain-text'
                            : 'text-loss-text'
                        }`}
                      >
                        {formatSignedDollar(unrealizedPrimary, primaryCurrency)}
                      </div>
                      <div className="tabular-nums font-mono text-xs text-secondary">
                        {formatSignedPercent(item.unrealizedGainPct, {
                          withArrow: true,
                        })}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <GlassButton
                        size="xs"
                        shape="circle"
                        variant="subtle"
                        aria-label={`Edit ${position.symbol} position`}
                        onClick={() => openEditModal(position)}
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </GlassButton>
                      <GlassButton
                        size="xs"
                        shape="circle"
                        variant="loss"
                        aria-label={`Remove ${position.symbol} position`}
                        onClick={() =>
                          void handleDeletePosition(position.symbol)
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </GlassButton>
                    </div>
                  </div>
                </SurfaceTile>
              );
            })}
          </div>
        )}
      </GlassVessel>

      {/* Add / Edit Position Sheet */}
      <GlassSheet
        isOpen={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="Add or Update Holding"
        subtitle="Enter any US stock (NVDA, AAPL), Canadian TSX stock/ETF (XEQT.TO, VFV.TO), or US ETF (SPY, QQQ)"
      >
        <form onSubmit={handleSavePosition} className="space-y-4">
          {modalError && (
            <div
              role="alert"
              className={`${uxSurface({ tier: 'nested', radius: 'nested', tone: 'loss', border: 'subtle' })} px-3.5 py-2.5 text-xs font-medium text-loss-text`}
            >
              {modalError}
            </div>
          )}

          <div>
            <label
              htmlFor="portfolio-symbol-input"
              className="mb-1 block text-xs font-medium text-primary"
            >
              Stock or ETF Symbol
            </label>
            <input
              id="portfolio-symbol-input"
              type="text"
              required
              value={editingSymbol}
              onChange={(e) => setEditingSymbol(e.target.value.toUpperCase())}
              placeholder="e.g. NVDA, XEQT.TO, VFV.TO, SPY"
              className={`h-11 w-full ${uxRadius('pill')} border border-[var(--border-outline)] bg-[var(--surface-input)] px-4 font-mono text-base md:text-sm uppercase text-primary focus:border-accent focus:outline-none`}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label
                htmlFor="portfolio-shares-input"
                className="mb-1 block text-xs font-medium text-primary"
              >
                Number of Shares
              </label>
              <input
                id="portfolio-shares-input"
                type="number"
                required
                min="0.0001"
                step="any"
                value={sharesInput}
                onChange={(e) => setSharesInput(e.target.value)}
                className={`tabular-nums h-11 w-full ${uxRadius('pill')} border border-[var(--border-outline)] bg-[var(--surface-input)] px-4 font-mono text-base md:text-sm text-primary focus:border-accent focus:outline-none`}
              />
            </div>

            <div>
              <label
                htmlFor="portfolio-avgcost-input"
                className="mb-1 block text-xs font-medium text-primary"
              >
                Avg Cost per Share
              </label>
              <input
                id="portfolio-avgcost-input"
                type="number"
                required
                min="0.01"
                step="any"
                value={avgCostInput}
                onChange={(e) => setAvgCostInput(e.target.value)}
                className={`tabular-nums h-11 w-full ${uxRadius('pill')} border border-[var(--border-outline)] bg-[var(--surface-input)] px-4 font-mono text-base md:text-sm text-primary focus:border-accent focus:outline-none`}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-primary">
                Currency Paid
              </label>
              <GlassSegmentedPill
                fullWidth
                mode="segmented"
                ariaLabel="Cost Basis Currency"
                options={[
                  { value: 'CAD', label: 'CAD' },
                  { value: 'USD', label: 'USD' },
                ]}
                value={costCurrency}
                onChange={setCostCurrency}
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="portfolio-notes-input"
              className="mb-1 block text-xs font-medium text-primary"
            >
              Notes (Optional)
            </label>
            <input
              id="portfolio-notes-input"
              type="text"
              value={notesInput}
              onChange={(e) => setNotesInput(e.target.value)}
              placeholder="e.g. TFSA core holding"
              className={`h-11 w-full ${uxRadius('pill')} border border-[var(--border-outline)] bg-[var(--surface-input)] px-4 text-base md:text-xs text-primary focus:border-accent focus:outline-none`}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <GlassButton
              type="button"
              variant="subtle"
              onClick={() => setSheetOpen(false)}
            >
              Cancel
            </GlassButton>
            <GlassButton type="submit" variant="primary" loading={saving}>
              Save Position
            </GlassButton>
          </div>
        </form>
      </GlassSheet>
    </div>
  );
};

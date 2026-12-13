import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  Briefcase,
  Check,
  Edit3,
  Eye,
  FolderPlus,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  computePortfolioSummary,
  getTickerProfile,
  normalizeTickerSymbol,
  type AlertRuleType,
  type CurrencyCode,
  type DataProvenance,
  type PortfolioPosition,
  type PortfolioSummary,
} from '@meridian/shared';
import {
  AppPillButton,
  AppPillSegmentedControl,
  AppPillTabs,
  AppSheet,
  AppStatusBadge,
  EmptyState,
  FlatDataCard,
  InlineError,
  SurfaceTile,
  showSnackbar,
  uxRadius,
  uxSurface,
} from '../../design-system';
import { DualPrice } from '../../components/common/DualPrice';
import { PrivacyValue } from '../../components/common/PrivacyValue';
import { useAlerts } from '../../hooks/useAlerts';
import { onRealtimeStateSync, useLiveQuotes } from '../../hooks/useLiveQuotes';
import { useTheme } from '../../hooks/useTheme';
import { useWatchlist } from '../../hooks/useWatchlist';
import { apiDelete, apiGet, apiPut } from '../../lib/api';
import {
  formatCurrency,
  formatRelativeSeconds,
  formatSignedDollar,
  formatSignedPercent,
} from '../../lib/format';
import { stockDetailPath } from '../../routes';
import { EmptyPortfolioState } from './EmptyPortfolioState';

const SAMPLE_MODE_STORAGE_KEY = 'meridian:sampleMode';
const PORTFOLIO_QUERY_KEY = ['portfolio'] as const;

type StocksTab = 'holdings' | 'alerts';

interface SampleModeState {
  packName: string;
  symbols: string[];
}

const RULE_TYPE_LABELS: Record<AlertRuleType, string> = {
  price_above: 'Price crosses above (USD)',
  price_below: 'Price crosses below (USD)',
  pct_move: 'Daily move exceeds (+/- %)',
  critical_news: 'Critical verified story',
  sec_8k: 'SEC Form 8-K material event',
  insider_cluster: 'SEC Form 4 insider cluster buy',
  price_anomaly: 'Intraday price / volume anomaly',
};

const NEEDS_THRESHOLD = new Set<AlertRuleType>([
  'price_above',
  'price_below',
  'pct_move',
]);

function readSampleMode(): SampleModeState | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(SAMPLE_MODE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (
      parsed &&
      typeof parsed === 'object' &&
      'packName' in parsed &&
      'symbols' in parsed &&
      typeof (parsed as { packName: unknown }).packName === 'string' &&
      Array.isArray((parsed as { symbols: unknown }).symbols)
    ) {
      const symbols = (parsed as { symbols: unknown[] }).symbols
        .filter((s): s is string => typeof s === 'string')
        .map((s) => normalizeTickerSymbol(s))
        .filter(Boolean);
      if (symbols.length > 0) {
        return {
          packName: (parsed as { packName: string }).packName,
          symbols,
        };
      }
    }
    return null;
  } catch {
    return null;
  }
}

function writeSampleMode(next: SampleModeState | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (!next) {
      localStorage.removeItem(SAMPLE_MODE_STORAGE_KEY);
    } else {
      localStorage.setItem(SAMPLE_MODE_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore storage failures in private browsing
  }
}

type PortfolioApiResponse =
  | PortfolioSummary
  | { summary?: PortfolioSummary; positions?: PortfolioPosition[] };

function extractPortfolioData(res: PortfolioApiResponse | undefined): {
  summary: PortfolioSummary | null;
  positions: PortfolioPosition[];
} {
  if (!res) return { summary: null, positions: [] };
  if ('totalMarketValueUsd' in res) {
    return {
      summary: res,
      positions: res.positions.map((p) => p.position),
    };
  }
  if ('summary' in res && res.summary) {
    return {
      summary: res.summary,
      positions: res.summary.positions.map((p) => p.position),
    };
  }
  if ('positions' in res && Array.isArray(res.positions)) {
    return {
      summary: null,
      positions: res.positions,
    };
  }
  return { summary: null, positions: [] };
}

export const StocksPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();

  const { primaryCurrency, setPrimaryCurrency } = useTheme();
  const {
    items: watchlistItems,
    addSymbol,
    addCustomSymbol,
    removeSymbol,
  } = useWatchlist();
  const {
    rules,
    events,
    unreadCount,
    createRule,
    deleteRule,
    markAsRead,
  } = useAlerts();

  const [sampleMode, setSampleMode] = useState<SampleModeState | null>(() =>
    readSampleMode(),
  );
  const [savingPack, setSavingPack] = useState(false);

  const activeTab: StocksTab =
    searchParams.get('tab') === 'alerts' ? 'alerts' : 'holdings';

  const handleTabChange = (nextTab: StocksTab) => {
    const next = new URLSearchParams(searchParams);
    if (nextTab === 'holdings') {
      next.delete('tab');
    } else {
      next.set('tab', nextTab);
    }
    setSearchParams(next, { replace: true });
  };

  // Load portfolio via TanStack Query
  const portfolioQuery = useQuery({
    queryKey: PORTFOLIO_QUERY_KEY,
    queryFn: ({ signal }) =>
      apiGet<PortfolioApiResponse>('/api/portfolio', {
        skipCache: true,
        signal,
      }),
  });

  useEffect(() => {
    return onRealtimeStateSync((domain) => {
      if (domain === 'portfolio') {
        void queryClient.invalidateQueries({ queryKey: PORTFOLIO_QUERY_KEY });
      }
    });
  }, [queryClient]);

  const { summary: serverSummary, positions } = useMemo(
    () => extractPortfolioData(portfolioQuery.data),
    [portfolioQuery.data],
  );

  // Active symbols for live quotes
  const displayedWatchSymbols = useMemo(() => {
    if (watchlistItems.length > 0) {
      return watchlistItems.map((i) => normalizeTickerSymbol(i.symbol));
    }
    if (sampleMode) {
      return sampleMode.symbols;
    }
    return [];
  }, [watchlistItems, sampleMode]);

  const allTrackedSymbols = useMemo(() => {
    const set = new Set<string>();
    for (const p of positions) set.add(normalizeTickerSymbol(p.symbol));
    for (const sym of displayedWatchSymbols) set.add(sym);
    return Array.from(set);
  }, [positions, displayedWatchSymbols]);

  const { quotesBySymbol, fx, flashBySymbol } = useLiveQuotes({
    symbols: allTrackedSymbols,
  });

  const effectiveFxRate = serverSummary?.fxRate ?? fx.rate ?? null;

  const liveSummary = useMemo<PortfolioSummary>(() => {
    if (positions.length === 0 && serverSummary) {
      return serverSummary;
    }
    return computePortfolioSummary(positions, quotesBySymbol, effectiveFxRate);
  }, [positions, quotesBySymbol, effectiveFxRate, serverSummary]);

  // Add / Edit Position Sheet state
  const [sheetOpen, setSheetOpen] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [editingSymbol, setEditingSymbol] = useState('');
  const [sharesInput, setSharesInput] = useState('10');
  const [avgCostInput, setAvgCostInput] = useState('100.00');
  const [costCurrency, setCostCurrency] = useState<CurrencyCode>('USD');
  const [notesInput, setNotesInput] = useState('');
  const [savingPosition, setSavingPosition] = useState(false);

  // Watchlist quick-add form
  const [quickTickerInput, setQuickTickerInput] = useState('');
  const [addingTicker, setAddingTicker] = useState(false);

  // Alerts creation form
  const paramSymbol = searchParams.get('symbol')?.trim().toUpperCase() || '';
  const [alertSymbol, setAlertSymbol] = useState(
    paramSymbol || displayedWatchSymbols[0] || positions[0]?.symbol || 'NVDA',
  );
  const [alertType, setAlertType] = useState<AlertRuleType>('price_above');
  const [thresholdInput, setThresholdInput] = useState('150');
  const [creatingRule, setCreatingRule] = useState(false);
  const [ruleError, setRuleError] = useState<string | null>(null);

  useEffect(() => {
    if (paramSymbol) {
      setAlertSymbol(paramSymbol);
    }
  }, [paramSymbol]);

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
    setModalError(null);

    const canonicalSymbol = normalizeTickerSymbol(editingSymbol);
    const shares = Number.parseFloat(sharesInput);
    const avgCost = Number.parseFloat(avgCostInput);

    if (!canonicalSymbol) {
      setModalError('Enter a valid stock or ETF symbol (e.g. NVDA, XEQT.TO).');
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

    setSavingPosition(true);
    try {
      await apiPut(`/api/portfolio/${encodeURIComponent(canonicalSymbol)}`, {
        symbol: canonicalSymbol,
        shares,
        avgCost,
        costCurrency,
        notes: notesInput.trim() || null,
      });
      setSheetOpen(false);
      await queryClient.invalidateQueries({ queryKey: PORTFOLIO_QUERY_KEY });
      showSnackbar({
        message: `Saved ${canonicalSymbol} position.`,
        tone: 'gain',
      });
    } catch (err) {
      setModalError(
        err instanceof Error
          ? err.message
          : `Could not save ${canonicalSymbol}. Please try again.`,
      );
    } finally {
      setSavingPosition(false);
    }
  };

  const handleDeletePosition = async (symbol: string) => {
    const canonical = normalizeTickerSymbol(symbol);
    const removed = positions.find(
      (p) => normalizeTickerSymbol(p.symbol) === canonical,
    );
    try {
      await apiDelete(`/api/portfolio/${encodeURIComponent(canonical)}`);
      await queryClient.invalidateQueries({ queryKey: PORTFOLIO_QUERY_KEY });
      if (removed) {
        showSnackbar({
          message: `Removed ${canonical} from your holdings.`,
          actionLabel: 'Undo',
          durationMs: 6000,
          onAction: async () => {
            try {
              await apiPut(`/api/portfolio/${encodeURIComponent(canonical)}`, {
                symbol: canonical,
                shares: removed.shares,
                avgCost: removed.avgCost,
                costCurrency: removed.costCurrency,
                notes: removed.notes,
              });
              await queryClient.invalidateQueries({
                queryKey: PORTFOLIO_QUERY_KEY,
              });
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
    } catch (err) {
      showSnackbar({
        message:
          err instanceof Error
            ? err.message
            : `Could not remove ${canonical}.`,
        tone: 'loss',
      });
    }
  };

  const handleActivateSamplePack = useCallback(
    (packName: string, symbols: readonly string[]) => {
      const next: SampleModeState = {
        packName,
        symbols: symbols.map((s) => normalizeTickerSymbol(s)).filter(Boolean),
      };
      writeSampleMode(next);
      setSampleMode(next);
    },
    [],
  );

  const handleClearSampleMode = useCallback(() => {
    writeSampleMode(null);
    setSampleMode(null);
  }, []);

  const handleSaveSymbolsToWatchlist = useCallback(
    async (symbols: readonly string[]) => {
      setSavingPack(true);
      try {
        for (const sym of symbols) {
          const canonical = normalizeTickerSymbol(sym);
          if (canonical) {
            await addCustomSymbol({ symbol: canonical });
          }
        }
        writeSampleMode(null);
        setSampleMode(null);
        showSnackbar({
          message: `Saved ${symbols.length} symbols to your watchlist.`,
          tone: 'gain',
        });
      } catch (err) {
        showSnackbar({
          message:
            err instanceof Error
              ? err.message
              : 'Could not save symbols to watchlist.',
          tone: 'loss',
        });
      } finally {
        setSavingPack(false);
      }
    },
    [addCustomSymbol],
  );

  const handleQuickAddTicker = async (e: React.FormEvent) => {
    e.preventDefault();
    const canonical = normalizeTickerSymbol(quickTickerInput);
    if (!canonical) return;
    setAddingTicker(true);
    try {
      await addCustomSymbol({ symbol: canonical });
      setQuickTickerInput('');
      if (sampleMode) {
        writeSampleMode(null);
        setSampleMode(null);
      }
      showSnackbar({
        message: `Added ${canonical} to your watchlist.`,
        tone: 'gain',
      });
    } catch (err) {
      showSnackbar({
        message:
          err instanceof Error
            ? err.message
            : `Could not add ${canonical} to watchlist.`,
        tone: 'loss',
      });
    } finally {
      setAddingTicker(false);
    }
  };

  const handleRemoveWatchSymbol = (symbol: string) => {
    const canonical = normalizeTickerSymbol(symbol);
    removeSymbol(canonical);
    showSnackbar({
      message: `Removed ${canonical} from your watchlist.`,
      actionLabel: 'Undo',
      durationMs: 6000,
      onAction: () => addSymbol(canonical),
    });
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setRuleError(null);
    const canonical = normalizeTickerSymbol(alertSymbol);
    if (!canonical) {
      setRuleError('Enter a valid ticker symbol.');
      return;
    }
    const needsNum = NEEDS_THRESHOLD.has(alertType);
    const parsedNum = Number.parseFloat(thresholdInput);
    if (needsNum && (!Number.isFinite(parsedNum) || parsedNum <= 0)) {
      setRuleError('Enter a valid positive threshold value.');
      return;
    }

    setCreatingRule(true);
    try {
      await createRule({
        symbol: canonical,
        type: alertType,
        threshold: needsNum ? parsedNum : null,
      });
      showSnackbar({
        message: `Alert rule created for ${canonical}.`,
        tone: 'gain',
      });
    } catch (err) {
      setRuleError(
        err instanceof Error ? err.message : 'Unable to save alert rule.',
      );
    } finally {
      setCreatingRule(false);
    }
  };

  const handleDeleteRule = async (ruleId: string) => {
    const removed = rules.find((r) => r.id === ruleId);
    try {
      await deleteRule(ruleId);
      if (removed) {
        showSnackbar({
          message: `Deleted ${removed.symbol} alert rule.`,
          actionLabel: 'Undo',
          durationMs: 6000,
          onAction: async () => {
            await createRule({
              symbol: removed.symbol,
              type: removed.type,
              threshold: removed.threshold ?? null,
            });
          },
        });
      }
    } catch (err) {
      showSnackbar({
        message:
          err instanceof Error ? err.message : 'Could not delete alert rule.',
        tone: 'loss',
      });
    }
  };

  const isCadPrimary = primaryCurrency === 'CAD';
  const secondaryCode: CurrencyCode = isCadPrimary ? 'USD' : 'CAD';
  const totalValuePrimary = isCadPrimary
    ? liveSummary.totalMarketValueCad
    : liveSummary.totalMarketValueUsd;
  const totalValueSecondary = isCadPrimary
    ? liveSummary.totalMarketValueUsd
    : liveSummary.totalMarketValueCad;
  const totalCostPrimary = isCadPrimary
    ? liveSummary.totalCostBasisCad
    : liveSummary.totalCostBasisUsd;
  const totalUnrealizedPrimary = isCadPrimary
    ? liveSummary.totalUnrealizedGainCad
    : liveSummary.totalUnrealizedGainUsd;
  const totalDayPrimary = isCadPrimary
    ? liveSummary.totalDayChangeCad
    : liveSummary.totalDayChangeUsd;

  const isEmptyWorkspace =
    !portfolioQuery.isLoading &&
    positions.length === 0 &&
    watchlistItems.length === 0 &&
    !sampleMode;

  return (
    <div className="space-y-5" data-testid="stocks-page">
      <h1 className="sr-only" tabIndex={-1}>
        Stocks
      </h1>

      {/* Top Navigation Switcher + Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <AppPillTabs<StocksTab>
          size="md"
          ariaLabel="Stocks sections"
          value={activeTab}
          onChange={handleTabChange}
          options={[
            { value: 'holdings', label: 'Holdings & Watchlist' },
            {
              value: 'alerts',
              label: 'Alerts',
              count: unreadCount > 0 ? unreadCount : undefined,
            },
          ]}
        />

        <div className="flex flex-wrap items-center gap-2">
          <AppPillSegmentedControl<CurrencyCode>
            size="sm"
            ariaLabel="Primary display currency"
            options={[
              { value: 'CAD', label: 'CAD' },
              { value: 'USD', label: 'USD' },
            ]}
            value={primaryCurrency}
            onChange={setPrimaryCurrency}
          />

          <AppPillButton
            size="sm"
            variant="subtle"
            loading={portfolioQuery.isFetching}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={() => void portfolioQuery.refetch()}
          >
            Refresh
          </AppPillButton>

          <AppPillButton
            size="sm"
            variant="primary"
            leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
            onClick={() => openAddModal('')}
          >
            Add Position
          </AppPillButton>
        </div>
      </div>

      {/* Sample Mode Banner */}
      {sampleMode && (
        <FlatDataCard padding="sm" tone="accent" data-testid="sample-mode-banner">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <AppStatusBadge
                size="sm"
                tone="accent"
                data-testid="sample-mode-badge"
                icon={<Sparkles className="h-3.5 w-3.5" aria-hidden="true" />}
              >
                Sample Mode · Clear anytime
              </AppStatusBadge>
              <span className="text-xs text-[var(--text-secondary)]">
                Previewing <strong className="text-[var(--text-primary)]">{sampleMode.packName}</strong> ({sampleMode.symbols.join(', ')})
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <AppPillButton
                size="xs"
                variant="primary"
                loading={savingPack}
                leftIcon={
                  <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
                }
                onClick={() =>
                  void handleSaveSymbolsToWatchlist(sampleMode.symbols)
                }
              >
                Save to Watchlist
              </AppPillButton>
              <AppPillButton
                size="xs"
                variant="subtle"
                leftIcon={<X className="h-3.5 w-3.5" aria-hidden="true" />}
                onClick={handleClearSampleMode}
              >
                Clear
              </AppPillButton>
            </div>
          </div>
        </FlatDataCard>
      )}

      {portfolioQuery.isError && (
        <InlineError
          message={
            portfolioQuery.error instanceof Error
              ? portfolioQuery.error.message
              : 'Unable to load portfolio positions.'
          }
          onRetry={() => void portfolioQuery.refetch()}
        />
      )}

      {/* TAB 1: Holdings & Watchlist */}
      {activeTab === 'holdings' && (
        <div className="space-y-5">
          {isEmptyWorkspace ? (
            <EmptyPortfolioState
              onActivateSamplePack={handleActivateSamplePack}
              onSaveToWatchlist={handleSaveSymbolsToWatchlist}
              onAddPosition={() => openAddModal('')}
            />
          ) : (
            <>
              {/* Calm Wealthsimple-style Portfolio Summary */}
              {positions.length > 0 && (
                <FlatDataCard padding="lg" variant="elevated">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                          Total Holdings Value
                        </span>
                        <AppStatusBadge
                          size="xs"
                          variant="provenance"
                          value={liveSummary.provenance ?? 'live'}
                        />
                      </div>
                      <div
                        data-testid="portfolio-total-value"
                        aria-live="off"
                        className="mt-1.5 font-mono text-3xl font-bold tabular-nums tracking-tight text-[var(--text-primary)]"
                      >
                        <PrivacyValue srLabel="Total market value hidden">
                          {formatCurrency(totalValuePrimary, primaryCurrency)}
                        </PrivacyValue>
                      </div>
                      <div
                        aria-live="off"
                        className="mt-1 flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums text-[var(--text-secondary)]"
                      >
                        <PrivacyValue srLabel="Secondary currency total hidden">
                          {formatCurrency(totalValueSecondary, secondaryCode)}
                        </PrivacyValue>
                        <span aria-hidden="true">·</span>
                        <span>
                          Cost Basis:{' '}
                          <PrivacyValue srLabel="Cost basis hidden">
                            {formatCurrency(totalCostPrimary, primaryCurrency)}
                          </PrivacyValue>
                        </span>
                        {effectiveFxRate !== null &&
                          Number.isFinite(effectiveFxRate) && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>USD/CAD {effectiveFxRate.toFixed(4)}</span>
                            </>
                          )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <SurfaceTile tier="nested" padding="sm">
                        <div className="text-xs text-[var(--text-secondary)]">
                          Today&apos;s Change
                        </div>
                        <div
                          data-testid="portfolio-day-pnl"
                          aria-live="off"
                          className={`mt-1 font-mono text-base font-bold tabular-nums ${
                            totalDayPrimary >= 0
                              ? 'text-[var(--gain-text)]'
                              : 'text-[var(--loss-text)]'
                          }`}
                        >
                          <PrivacyValue srLabel="Today's dollar P&L hidden">
                            {formatSignedDollar(
                              totalDayPrimary,
                              primaryCurrency,
                            )}
                          </PrivacyValue>{' '}
                          <span className="text-xs font-semibold">
                            (
                            {formatSignedPercent(liveSummary.totalDayChangePct, {
                              withArrow:
                                Math.abs(liveSummary.totalDayChangePct) >= 1e-9,
                            })}
                            )
                          </span>
                        </div>
                      </SurfaceTile>

                      <SurfaceTile tier="nested" padding="sm">
                        <div className="text-xs text-[var(--text-secondary)]">
                          Total Return
                        </div>
                        <div
                          data-testid="portfolio-unrealized-pnl"
                          aria-live="off"
                          className={`mt-1 font-mono text-base font-bold tabular-nums ${
                            totalUnrealizedPrimary >= 0
                              ? 'text-[var(--gain-text)]'
                              : 'text-[var(--loss-text)]'
                          }`}
                        >
                          <PrivacyValue srLabel="Total unrealized P&L hidden">
                            {formatSignedDollar(
                              totalUnrealizedPrimary,
                              primaryCurrency,
                            )}
                          </PrivacyValue>{' '}
                          <span className="text-xs font-semibold">
                            (
                            {formatSignedPercent(
                              liveSummary.totalUnrealizedGainPct,
                              {
                                withArrow:
                                  Math.abs(liveSummary.totalUnrealizedGainPct) >=
                                  1e-9,
                              },
                            )}
                            )
                          </span>
                        </div>
                      </SurfaceTile>
                    </div>
                  </div>
                </FlatDataCard>
              )}

              {/* Holdings List */}
              {positions.length > 0 && (
                <FlatDataCard
                  padding="md"
                  header={
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Briefcase
                          className="h-4 w-4 text-[var(--accent)]"
                          aria-hidden="true"
                        />
                        <h2 className="text-sm font-semibold tabular-nums text-[var(--text-primary)]">
                          Your Holdings ({liveSummary.positions.length})
                        </h2>
                      </div>
                      <span className="font-mono text-xs tabular-nums text-[var(--text-muted)]">
                        Updated {formatRelativeSeconds(liveSummary.asOf)}
                      </span>
                    </div>
                  }
                >
                  <div className="space-y-2.5">
                    {liveSummary.positions.map((item) => {
                      const { position } = item;
                      const profile = getTickerProfile(position.symbol);
                      const marketValPrimary = isCadPrimary
                        ? item.marketValueCad
                        : item.marketValueUsd;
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
                          tier="nested"
                          padding="sm"
                          className="flex flex-wrap items-center justify-between gap-4"
                        >
                          <div className="min-w-[180px] flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  navigate(stockDetailPath(position.symbol))
                                }
                                className="font-mono text-base font-bold text-[var(--text-primary)] hover:text-[var(--accent)]"
                              >
                                {position.symbol}
                              </button>
                              <span className="text-xs text-[var(--text-secondary)]">
                                {profile?.name ?? position.symbol}
                              </span>
                              {provenance !== 'live' && (
                                <AppStatusBadge
                                  size="xs"
                                  variant="provenance"
                                  value={provenance}
                                />
                              )}
                            </div>

                            <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums text-[var(--text-secondary)]">
                              <span>
                                <PrivacyValue
                                  mask="•••"
                                  srLabel="Share count hidden"
                                >
                                  <strong>{position.shares}</strong> sh
                                </PrivacyValue>
                                {' @ '}
                                <PrivacyValue srLabel="Average cost hidden">
                                  {formatCurrency(
                                    position.avgCost,
                                    position.costCurrency,
                                  )}
                                </PrivacyValue>
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>{item.weightPct.toFixed(1)}% weight</span>
                            </div>
                          </div>

                          <div
                            aria-live="off"
                            className="flex flex-wrap items-center gap-5"
                          >
                            <div className="text-end">
                              <div className="text-xs text-[var(--text-muted)]">
                                Value
                              </div>
                              <div className="font-mono text-sm font-bold tabular-nums text-[var(--text-primary)]">
                                <PrivacyValue srLabel="Position market value hidden">
                                  {formatCurrency(
                                    marketValPrimary,
                                    primaryCurrency,
                                  )}
                                </PrivacyValue>
                              </div>
                            </div>

                            <div className="text-end">
                              <div className="text-xs text-[var(--text-muted)]">
                                Today
                              </div>
                              <div
                                className={`font-mono text-xs font-semibold tabular-nums ${
                                  (dayDeltaPrimary ?? 0) >= 0
                                    ? 'text-[var(--gain-text)]'
                                    : 'text-[var(--loss-text)]'
                                }`}
                              >
                                <PrivacyValue srLabel="Position day change hidden">
                                  {formatSignedDollar(
                                    dayDeltaPrimary,
                                    primaryCurrency,
                                  )}
                                </PrivacyValue>
                              </div>
                              <div className="font-mono text-xs tabular-nums text-[var(--text-secondary)]">
                                {formatSignedPercent(item.dayChangePct, {
                                  withArrow: true,
                                })}
                              </div>
                            </div>

                            <div className="text-end">
                              <div className="text-xs text-[var(--text-muted)]">
                                Total P&amp;L
                              </div>
                              <div
                                className={`font-mono text-xs font-semibold tabular-nums ${
                                  (unrealizedPrimary ?? 0) >= 0
                                    ? 'text-[var(--gain-text)]'
                                    : 'text-[var(--loss-text)]'
                                }`}
                              >
                                <PrivacyValue srLabel="Position total return hidden">
                                  {formatSignedDollar(
                                    unrealizedPrimary,
                                    primaryCurrency,
                                  )}
                                </PrivacyValue>
                              </div>
                              <div className="font-mono text-xs tabular-nums text-[var(--text-secondary)]">
                                {formatSignedPercent(item.unrealizedGainPct, {
                                  withArrow: true,
                                })}
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5">
                              <AppPillButton
                                size="xs"
                                shape="circle"
                                variant="subtle"
                                aria-label={`Edit ${position.symbol} position`}
                                onClick={() => openEditModal(position)}
                              >
                                <Edit3
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                              </AppPillButton>
                              <AppPillButton
                                size="xs"
                                shape="circle"
                                variant="loss"
                                aria-label={`Remove ${position.symbol} position`}
                                onClick={() =>
                                  void handleDeletePosition(position.symbol)
                                }
                              >
                                <Trash2
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                              </AppPillButton>
                            </div>
                          </div>
                        </SurfaceTile>
                      );
                    })}
                  </div>
                </FlatDataCard>
              )}

              {/* Watchlist Section */}
              <FlatDataCard
                padding="md"
                header={
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Eye
                        className="h-4 w-4 text-[var(--accent)]"
                        aria-hidden="true"
                      />
                      <h2 className="text-sm font-semibold tabular-nums text-[var(--text-primary)]">
                        {watchlistItems.length > 0
                          ? `Watchlist (${watchlistItems.length})`
                          : sampleMode
                            ? `${sampleMode.packName} (${sampleMode.symbols.length})`
                            : 'Watchlist (0)'}
                      </h2>
                    </div>

                    <form
                      onSubmit={handleQuickAddTicker}
                      className="flex flex-wrap items-center gap-2"
                    >
                      <input
                        type="text"
                        value={quickTickerInput}
                        onChange={(e) =>
                          setQuickTickerInput(e.target.value.toUpperCase())
                        }
                        placeholder="Add ticker (e.g. NVDA, XEQT.TO)"
                        aria-label="Add ticker to watchlist"
                        className={`h-9 w-56 ${uxRadius('pill')} border border-[var(--border-outline)] bg-[var(--surface-input)] px-3.5 font-mono text-base uppercase text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none md:text-xs`}
                      />
                      <AppPillButton
                        type="submit"
                        size="sm"
                        variant="primary"
                        loading={addingTicker}
                        leftIcon={
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        }
                      >
                        Add
                      </AppPillButton>
                    </form>
                  </div>
                }
              >
                {displayedWatchSymbols.length === 0 ? (
                  <EmptyState
                    title="No watched symbols yet"
                    description="Add any US or Canadian (.TO) ticker above to track live CAD & USD prices."
                  />
                ) : (
                  <div className="space-y-2">
                    {displayedWatchSymbols.map((sym) => {
                      const quote = quotesBySymbol[sym];
                      const profile = getTickerProfile(sym);
                      const priceUsd =
                        quote?.priceUsd &&
                        Number.isFinite(quote.priceUsd) &&
                        quote.priceUsd > 0
                          ? quote.priceUsd
                          : 0;
                      const isSampleItem = watchlistItems.length === 0 && Boolean(sampleMode);

                      return (
                        <SurfaceTile
                          key={sym}
                          data-testid={`watchlist-row-${sym}`}
                          tier="nested"
                          padding="sm"
                          className="flex flex-wrap items-center justify-between gap-3"
                        >
                          <button
                            type="button"
                            onClick={() => navigate(stockDetailPath(sym))}
                            className="min-w-[160px] flex-1 text-start"
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-sm font-bold text-[var(--text-primary)] hover:text-[var(--accent)]">
                                {sym}
                              </span>
                              {profile?.sector && (
                                <AppStatusBadge size="xs" tone="neutral">
                                  {profile.sector}
                                </AppStatusBadge>
                              )}
                            </div>
                            <div className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">
                              {profile?.name ?? sym}
                            </div>
                          </button>

                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => navigate(stockDetailPath(sym))}
                              className="text-right"
                            >
                              {priceUsd > 0 ? (
                                <DualPrice
                                  priceUsd={priceUsd}
                                  fxRate={effectiveFxRate}
                                  primaryCurrency={primaryCurrency}
                                  changePct={quote?.changePct}
                                  flashDirection={flashBySymbol[sym] ?? null}
                                  size="sm"
                                  layout="stacked"
                                />
                              ) : (
                                <span
                                  aria-live="off"
                                  className="font-mono text-sm tabular-nums text-[var(--text-muted)]"
                                >
                                  —
                                </span>
                              )}
                            </button>

                            {!isSampleItem && (
                              <AppPillButton
                                size="xs"
                                shape="circle"
                                variant="subtle"
                                aria-label={`Remove ${sym} from watchlist`}
                                onClick={() => handleRemoveWatchSymbol(sym)}
                              >
                                <Trash2
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                              </AppPillButton>
                            )}
                          </div>
                        </SurfaceTile>
                      );
                    })}
                  </div>
                )}
              </FlatDataCard>
            </>
          )}
        </div>
      )}

      {/* TAB 2: Alerts */}
      {activeTab === 'alerts' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Create Alert Rule */}
          <div className="space-y-5 lg:col-span-5">
            <FlatDataCard
              padding="md"
              header={
                <div className="flex items-center gap-2">
                  <Bell
                    className="h-4 w-4 text-[var(--accent)]"
                    aria-hidden="true"
                  />
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                    Create Alert Rule
                  </h2>
                </div>
              }
            >
              <form onSubmit={handleCreateRule} className="space-y-3.5">
                <div>
                  <label
                    htmlFor="stocks-alert-symbol"
                    className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Ticker Symbol
                  </label>
                  <input
                    id="stocks-alert-symbol"
                    type="text"
                    required
                    value={alertSymbol}
                    onChange={(e) =>
                      setAlertSymbol(e.target.value.toUpperCase())
                    }
                    placeholder="e.g. NVDA, XEQT.TO"
                    className={`h-10 w-full ${uxRadius('pill')} border border-[var(--border-outline)] bg-[var(--surface-input)] px-3.5 font-mono text-base uppercase text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none md:text-sm`}
                  />
                </div>

                <div>
                  <label
                    htmlFor="stocks-alert-type"
                    className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Trigger Condition
                  </label>
                  <select
                    id="stocks-alert-type"
                    value={alertType}
                    onChange={(e) =>
                      setAlertType(e.target.value as AlertRuleType)
                    }
                    className={`h-10 w-full ${uxRadius('pill')} border border-[var(--border-outline)] bg-[var(--surface-input)] px-3.5 text-base text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none md:text-sm`}
                  >
                    {(Object.keys(RULE_TYPE_LABELS) as AlertRuleType[]).map(
                      (key) => (
                        <option key={key} value={key}>
                          {RULE_TYPE_LABELS[key]}
                        </option>
                      ),
                    )}
                  </select>
                </div>

                {NEEDS_THRESHOLD.has(alertType) && (
                  <div>
                    <label
                      htmlFor="stocks-alert-threshold"
                      className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
                    >
                      {alertType === 'pct_move'
                        ? 'Move Threshold (%)'
                        : 'Target Price (USD)'}
                    </label>
                    <input
                      id="stocks-alert-threshold"
                      type="number"
                      step="any"
                      min="0.01"
                      required
                      value={thresholdInput}
                      onChange={(e) => setThresholdInput(e.target.value)}
                      className={`h-10 w-full ${uxRadius('pill')} border border-[var(--border-outline)] bg-[var(--surface-input)] px-3.5 font-mono text-base tabular-nums text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none md:text-sm`}
                    />
                  </div>
                )}

                {ruleError && (
                  <p className="text-xs font-medium text-[var(--loss-text)]">
                    {ruleError}
                  </p>
                )}

                <AppPillButton
                  type="submit"
                  size="sm"
                  variant="primary"
                  loading={creatingRule}
                  leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
                  className="w-full"
                >
                  Save Alert Rule
                </AppPillButton>
              </form>
            </FlatDataCard>

            {/* Active Rules List */}
            <FlatDataCard
              padding="md"
              header={
                <h2 className="text-xs font-semibold uppercase tracking-wider tabular-nums text-[var(--text-secondary)]">
                  Active Rules ({rules.length})
                </h2>
              }
            >
              {rules.length === 0 ? (
                <p className="text-xs text-[var(--text-secondary)]">
                  No custom alert rules yet. Create one above for price targets,
                  large daily moves, or SEC 8-K filings.
                </p>
              ) : (
                <div className="space-y-2">
                  {rules.map((rule) => (
                    <SurfaceTile
                      key={rule.id}
                      tier="nested"
                      padding="xs"
                      className="flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              navigate(stockDetailPath(rule.symbol))
                            }
                            className="font-mono font-bold text-[var(--text-primary)] hover:text-[var(--accent)]"
                          >
                            {rule.symbol}
                          </button>
                          <span className="text-[var(--text-secondary)]">
                            {RULE_TYPE_LABELS[rule.type] ?? rule.type}
                          </span>
                        </div>
                        {rule.threshold !== null &&
                          rule.threshold !== undefined && (
                            <div className="mt-0.5 font-mono tabular-nums text-[var(--text-muted)]">
                              Threshold:{' '}
                              {rule.type === 'pct_move'
                                ? `${rule.threshold}%`
                                : formatCurrency(rule.threshold, 'USD')}
                            </div>
                          )}
                      </div>

                      <AppPillButton
                        size="xs"
                        shape="circle"
                        variant="loss"
                        aria-label={`Delete ${rule.symbol} alert rule`}
                        onClick={() => void handleDeleteRule(rule.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </AppPillButton>
                    </SurfaceTile>
                  ))}
                </div>
              )}
            </FlatDataCard>
          </div>

          {/* Triggered Alert Events */}
          <div className="lg:col-span-7">
            <FlatDataCard
              padding="md"
              header={
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider tabular-nums text-[var(--text-secondary)]">
                    Recent Alerts ({events.length})
                  </h2>
                  {unreadCount > 0 && (
                    <AppStatusBadge size="xs" tone="accent">
                      {unreadCount} unread
                    </AppStatusBadge>
                  )}
                </div>
              }
            >
              {events.length === 0 ? (
                <EmptyState
                  title="All quiet"
                  description="Triggered price targets, major moves, and SEC filings will appear here."
                />
              ) : (
                <div className="space-y-2.5">
                  {events.map((ev) => {
                    const isRead = Boolean(
                      ev.isRead || (ev as { read?: boolean }).read,
                    );
                    return (
                      <SurfaceTile
                        key={ev.id}
                        tier="nested"
                        padding="sm"
                        tone={isRead ? 'neutral' : 'accent'}
                        className="flex items-start justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                navigate(stockDetailPath(ev.symbol))
                              }
                              className="font-mono text-xs font-bold text-[var(--text-primary)] hover:text-[var(--accent)]"
                            >
                              {ev.symbol}
                            </button>
                            <AppStatusBadge
                              size="xs"
                              variant="severity"
                              value={ev.severity}
                            />
                            <span className="font-mono text-xs text-[var(--text-muted)]">
                              {formatRelativeSeconds(ev.triggeredAt)}
                            </span>
                          </div>
                          <p className="mt-1 text-xs font-medium text-[var(--text-primary)]">
                            {ev.title}
                          </p>
                          {ev.body && (
                            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                              {ev.body}
                            </p>
                          )}
                        </div>

                        {!isRead && (
                          <AppPillButton
                            size="xs"
                            variant="subtle"
                            leftIcon={
                              <Check
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                            }
                            onClick={() => void markAsRead(ev.id)}
                          >
                            Mark Read
                          </AppPillButton>
                        )}
                      </SurfaceTile>
                    );
                  })}
                </div>
              )}
            </FlatDataCard>
          </div>
        </div>
      )}

      {/* Add / Edit Position Sheet */}
      <AppSheet
        isOpen={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="Add or Update Holding"
        subtitle="Enter any US stock (NVDA, AAPL), Canadian TSX ETF (XEQT.TO, VFV.TO), or US ETF (SPY, QQQ)"
      >
        <form onSubmit={handleSavePosition} className="space-y-4">
          {modalError && (
            <div
              role="alert"
              className={`${uxSurface({
                tier: 'nested',
                radius: 'nested',
                tone: 'loss',
                border: 'subtle',
              })} px-3.5 py-2.5 text-xs font-medium text-[var(--loss-text)]`}
            >
              {modalError}
            </div>
          )}

          <div>
            <label
              htmlFor="stocks-position-symbol"
              className="mb-1 block text-xs font-medium text-[var(--text-primary)]"
            >
              Stock or ETF Symbol
            </label>
            <input
              id="stocks-position-symbol"
              type="text"
              required
              value={editingSymbol}
              onChange={(e) => setEditingSymbol(e.target.value.toUpperCase())}
              placeholder="e.g. NVDA, XEQT.TO, VFV.TO, SPY"
              className={`h-11 w-full ${uxRadius('pill')} border border-[var(--border-outline)] bg-[var(--surface-input)] px-4 font-mono text-base uppercase text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none md:text-sm`}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label
                htmlFor="stocks-position-shares"
                className="mb-1 block text-xs font-medium text-[var(--text-primary)]"
              >
                Number of Shares
              </label>
              <input
                id="stocks-position-shares"
                type="number"
                required
                min="0.0001"
                step="any"
                value={sharesInput}
                onChange={(e) => setSharesInput(e.target.value)}
                className={`h-11 w-full ${uxRadius('pill')} border border-[var(--border-outline)] bg-[var(--surface-input)] px-4 font-mono text-base tabular-nums text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none md:text-sm`}
              />
            </div>

            <div>
              <label
                htmlFor="stocks-position-avgcost"
                className="mb-1 block text-xs font-medium text-[var(--text-primary)]"
              >
                Avg Cost per Share
              </label>
              <input
                id="stocks-position-avgcost"
                type="number"
                required
                min="0.01"
                step="any"
                value={avgCostInput}
                onChange={(e) => setAvgCostInput(e.target.value)}
                className={`h-11 w-full ${uxRadius('pill')} border border-[var(--border-outline)] bg-[var(--surface-input)] px-4 font-mono text-base tabular-nums text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none md:text-sm`}
              />
            </div>

            <div>
              <span className="mb-1 block text-xs font-medium text-[var(--text-primary)]">
                Currency Paid
              </span>
              <AppPillSegmentedControl<CurrencyCode>
                fullWidth
                size="md"
                ariaLabel="Cost basis currency"
                value={costCurrency}
                onChange={setCostCurrency}
                options={[
                  { value: 'USD', label: 'USD' },
                  { value: 'CAD', label: 'CAD' },
                ]}
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="stocks-position-notes"
              className="mb-1 block text-xs font-medium text-[var(--text-primary)]"
            >
              Notes (optional)
            </label>
            <input
              id="stocks-position-notes"
              type="text"
              value={notesInput}
              onChange={(e) => setNotesInput(e.target.value)}
              placeholder="e.g. TFSA core holding"
              className={`h-10 w-full ${uxRadius('pill')} border border-[var(--border-outline)] bg-[var(--surface-input)] px-4 text-base text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none md:text-sm`}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <AppPillButton
              type="button"
              size="sm"
              variant="subtle"
              onClick={() => setSheetOpen(false)}
            >
              Cancel
            </AppPillButton>
            <AppPillButton
              type="submit"
              size="sm"
              variant="primary"
              loading={savingPosition}
            >
              Save Position
            </AppPillButton>
          </div>
        </form>
      </AppSheet>
    </div>
  );
};

StocksPage.displayName = 'StocksPage';

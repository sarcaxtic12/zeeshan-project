import React from 'react';
import { ArrowUpRight, Briefcase, TrendingDown, TrendingUp } from 'lucide-react';
import type { CurrencyCode, PortfolioSummary } from '@meridian/shared';
import { GlassOrb } from '../glass';
import {
  AppPillButton,
  FlatDataCard,
  SurfaceTile,
  cn,
} from '../../design-system';
import {
  formatCurrency,
  formatSignedDollar,
  formatSignedPercent,
} from '../../lib/format';

export interface HomePortfolioCardProps {
  portfolio: PortfolioSummary | null;
  primaryCurrency: CurrencyCode;
  onOpenPortfolio: () => void;
  className?: string;
}

export const HomePortfolioCard: React.FC<HomePortfolioCardProps> = ({
  portfolio,
  primaryCurrency,
  onOpenPortfolio,
  className = '',
}) => {
  const secondaryCurrency: CurrencyCode =
    primaryCurrency === 'CAD' ? 'USD' : 'CAD';
  const hasPositions = Boolean(portfolio && portfolio.totalPositionsCount > 0);

  const totalValuePrimary = portfolio
    ? primaryCurrency === 'CAD'
      ? portfolio.totalMarketValueCad
      : portfolio.totalMarketValueUsd
    : 0;
  const totalValueSecondary = portfolio
    ? primaryCurrency === 'CAD'
      ? portfolio.totalMarketValueUsd
      : portfolio.totalMarketValueCad
    : 0;
  const spentPrimary = portfolio
    ? primaryCurrency === 'CAD'
      ? portfolio.totalCostBasisCad
      : portfolio.totalCostBasisUsd
    : 0;
  const earnedPrimary = portfolio
    ? primaryCurrency === 'CAD'
      ? portfolio.totalUnrealizedGainCad
      : portfolio.totalUnrealizedGainUsd
    : 0;
  const earnedPct = portfolio?.totalUnrealizedGainPct ?? 0;
  const dayDeltaPrimary = portfolio
    ? primaryCurrency === 'CAD'
      ? portfolio.totalDayChangeCad
      : portfolio.totalDayChangeUsd
    : 0;
  const dayDeltaPct = portfolio?.totalDayChangePct ?? 0;

  const trajectoryTone: 'gain' | 'loss' | 'neutral' = !hasPositions
    ? 'neutral'
    : earnedPct > 0.1
      ? 'gain'
      : earnedPct < -0.1
        ? 'loss'
        : 'neutral';

  const trajectoryLabel = !hasPositions
    ? 'Not started'
    : earnedPct > 0.1
      ? `Up ${formatSignedPercent(earnedPct)}`
      : earnedPct < -0.1
        ? `Down ${formatSignedPercent(earnedPct)}`
        : 'Flat (0.00%)';

  const orbTone: 'gain' | 'loss' | 'neutral' = !hasPositions
    ? 'neutral'
    : dayDeltaPct > 0.05
      ? 'gain'
      : dayDeltaPct < -0.05
        ? 'loss'
        : 'neutral';

  return (
    <FlatDataCard
      className={className}
      data-testid="overview-portfolio-card"
      header={
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Briefcase className="h-4 w-4 text-accent" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-primary">Portfolio</h2>
          </div>
          <AppPillButton
            size="xs"
            variant="subtle"
            rightIcon={<ArrowUpRight className="h-3.5 w-3.5" />}
            onClick={onOpenPortfolio}
          >
            Open Portfolio
          </AppPillButton>
        </div>
      }
    >
      <div className="flex flex-col items-center gap-4 sm:flex-row">
        <GlassOrb
          size="xl"
          tone={orbTone}
          progress={hasPositions ? 100 : 18}
          onClick={onOpenPortfolio}
          ariaLabel="Open Portfolio"
          label={
            hasPositions
              ? formatCurrency(totalValuePrimary, primaryCurrency, {
                  compact: true,
                })
              : '$0.00'
          }
          sublabel={
            hasPositions
              ? formatSignedPercent(dayDeltaPct, { withArrow: true })
              : '0 Holdings'
          }
        />

        <div className="min-w-0 flex-1 space-y-2.5 text-center sm:text-start">
          <div>
            <div className="text-xs font-medium uppercase tracking-wider text-secondary">
              Total Value ({primaryCurrency} / {secondaryCurrency})
            </div>
            <div className="tabular-nums mt-0.5 font-mono text-lg font-bold text-primary">
              {formatCurrency(totalValuePrimary, primaryCurrency)}
              <span className="ms-2 text-xs font-normal text-secondary">
                ({formatCurrency(totalValueSecondary, secondaryCurrency)})
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <SurfaceTile padding="xs">
              <div className="text-xs font-medium text-secondary">Earned</div>
              <div
                className={cn(
                  'tabular-nums mt-0.5 font-mono text-xs font-semibold',
                  !hasPositions
                    ? 'text-[var(--text-secondary)]'
                    : earnedPrimary >= 0
                      ? 'text-[var(--gain-text)]'
                      : 'text-[var(--loss-text)]',
                )}
              >
                {formatSignedDollar(earnedPrimary, primaryCurrency)} (
                {formatSignedPercent(earnedPct, { withArrow: true })})
              </div>
              <div
                className={cn(
                  'tabular-nums mt-0.5 font-mono text-xs',
                  !hasPositions
                    ? 'text-[var(--text-muted)]'
                    : dayDeltaPrimary >= 0
                      ? 'text-[var(--gain-text)]'
                      : 'text-[var(--loss-text)]',
                )}
              >
                Today: {formatSignedDollar(dayDeltaPrimary, primaryCurrency)} (
                {formatSignedPercent(dayDeltaPct, { withArrow: true })})
              </div>
            </SurfaceTile>

            <SurfaceTile padding="xs">
              <div className="text-xs font-medium text-secondary">Spent</div>
              <div className="tabular-nums mt-0.5 font-mono text-xs font-semibold text-primary">
                {formatCurrency(spentPrimary, primaryCurrency)}
              </div>
              <div className="mt-1 flex items-center justify-center gap-1.5 sm:justify-start">
                <span className="text-xs text-secondary">Trajectory:</span>
                <span
                  className={cn(
                    'inline-flex items-center gap-1 font-mono text-xs font-semibold tabular-nums',
                    trajectoryTone === 'gain'
                      ? 'text-[var(--gain-text)]'
                      : trajectoryTone === 'loss'
                        ? 'text-[var(--loss-text)]'
                        : 'text-[var(--text-secondary)]',
                  )}
                >
                  {trajectoryTone === 'gain' ? (
                    <TrendingUp className="h-3 w-3" aria-hidden="true" />
                  ) : trajectoryTone === 'loss' ? (
                    <TrendingDown className="h-3 w-3" aria-hidden="true" />
                  ) : null}
                  {trajectoryLabel}
                </span>
              </div>
            </SurfaceTile>
          </div>

          {!hasPositions && (
            <p className="text-xs text-secondary">
              Add your holdings on the Portfolio page to track total value, cost
              basis, and returns.
            </p>
          )}
        </div>
      </div>
    </FlatDataCard>
  );
};

import React from 'react';
import { LineChart } from 'lucide-react';
import type { ChartRange } from '@meridian/shared';
import { GlassSegmentedPill, GlassVessel } from '../../components/glass';
import { AppPillSwitch } from '../../design-system';
import { useTheme } from '../../hooks/useTheme';

const CHART_RANGES: ChartRange[] = [
  '1D',
  '5D',
  '1M',
  '6M',
  'YTD',
  '1Y',
  '5Y',
  'MAX',
];

export const SettingsMarketSection: React.FC = () => {
  const {
    primaryCurrency,
    setPrimaryCurrency,
    defaultChartRange,
    showMovingAverages,
    showDrawdowns,
    showCatalystMarkers,
    updateSettings,
  } = useTheme();

  return (
    <GlassVessel
      padding="md"
      header={
        <div className="flex items-center gap-2">
          <LineChart className="h-4 w-4 text-accent" aria-hidden="true" />
          <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
            Currency &amp; Chart Preferences
          </h2>
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <div className="mb-1.5 text-xs font-medium text-primary">
            Primary Currency Display
          </div>
          <GlassSegmentedPill
            size="sm"
            mode="segmented"
            ariaLabel="Primary currency display"
            options={[
              { value: 'CAD', label: 'CAD Primary' },
              { value: 'USD', label: 'USD Primary' },
            ]}
            value={primaryCurrency}
            onChange={(code) => {
              setPrimaryCurrency(code);
            }}
          />
          <p className="mt-1.5 text-xs text-muted">
            Both CAD and USD prices always appear side-by-side using live
            exchange rates.
          </p>
        </div>

        <div>
          <label
            htmlFor="default-chart-range"
            className="mb-1.5 block text-xs font-medium text-primary"
          >
            Default Chart Timeframe
          </label>
          <select
            id="default-chart-range"
            value={defaultChartRange}
            onChange={(e) => {
              updateSettings({
                defaultChartRange: e.target.value as ChartRange,
              });
            }}
            className="meridian-select h-10 w-full rounded-full border border-[var(--border-outline)] bg-[var(--surface-input)] px-3 font-mono text-base md:text-xs"
          >
            {CHART_RANGES.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-2.5 border-t border-[var(--border-subtle)] pt-4 sm:grid-cols-3">
        <AppPillSwitch
          checked={showMovingAverages}
          onChange={(checked) => {
            updateSettings({ showMovingAverages: checked });
          }}
          label="50 & 200-Day Averages"
        />

        <AppPillSwitch
          checked={showDrawdowns}
          onChange={(checked) => {
            updateSettings({ showDrawdowns: checked });
          }}
          label="Highlight Big Price Drops"
        />

        <AppPillSwitch
          checked={showCatalystMarkers}
          onChange={(checked) => {
            updateSettings({ showCatalystMarkers: checked });
          }}
          label="Show Event Markers"
        />
      </div>
    </GlassVessel>
  );
};

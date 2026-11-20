import React, { useMemo, useRef, useState } from 'react';
import type {
  HeatmapSector,
  HeatmapStock,
  SectorHeatmapProps,
} from '@meridian/shared';
import { formatCurrency, formatSignedPercent } from '../../lib/format';
import {
  ChartSkeleton,
  ELEVATED_CARD_STYLE,
  squarifyTreemap,
  SURFACE_CARD_STYLE,
  TABULAR_STYLE,
  useContainerWidth,
} from './chartUtils';

interface SectorLayout {
  sector: HeatmapSector;
  x: number;
  y: number;
  width: number;
  height: number;
  stocks: Array<{
    stock: HeatmapStock;
    x: number;
    y: number;
    width: number;
    height: number;
  }>;
}

const SECTOR_ABBR: Record<string, { medium: string; short: string }> = {
  'Information Technology': { medium: 'Info Tech', short: 'Tech' },
  Technology: { medium: 'Tech', short: 'Tech' },
  'Communication Services': { medium: 'Comm Svcs', short: 'Comm' },
  'Consumer Discretionary': { medium: 'Cons Disc', short: 'Disc' },
  'Consumer Staples': { medium: 'Cons Stpl', short: 'Stpl' },
  'Health Care': { medium: 'Health Care', short: 'Health' },
  Healthcare: { medium: 'Health', short: 'Health' },
  Financials: { medium: 'Financials', short: 'Fin' },
  'Financial Services': { medium: 'Financials', short: 'Fin' },
  Industrials: { medium: 'Industrials', short: 'Ind' },
  Energy: { medium: 'Energy', short: 'Engy' },
  Materials: { medium: 'Materials', short: 'Mat' },
  'Basic Materials': { medium: 'Materials', short: 'Mat' },
  Utilities: { medium: 'Utilities', short: 'Util' },
  'Real Estate': { medium: 'Real Estate', short: 'REIT' },
};

function pickSectorHeaderLabel(sectorName: string, availWidth: number): string {
  const clean = sectorName.trim();
  if (availWidth >= clean.length * 6.4 + 12) return clean;
  const abbr = SECTOR_ABBR[clean];
  if (abbr) {
    if (availWidth >= abbr.medium.length * 6.2 + 10) return abbr.medium;
    if (availWidth >= abbr.short.length * 5.8 + 8) return abbr.short;
  }
  if (availWidth >= 42) {
    return clean.slice(0, Math.max(3, Math.floor((availWidth - 8) / 6)));
  }
  return '';
}

function tileBackground(changePct: number): string {
  const clamped = Math.max(-5, Math.min(5, changePct));
  const intensity = Math.abs(clamped) / 5; // 0 .. 1
  if (Math.abs(clamped) < 0.05) {
    return 'var(--bg-elevated)';
  }
  if (clamped > 0) {
    const alpha = (0.12 + intensity * 0.22).toFixed(2);
    return `rgba(31, 169, 113, ${alpha})`;
  }
  const alpha = (0.12 + intensity * 0.22).toFixed(2);
  return `rgba(224, 79, 95, ${alpha})`;
}

export const SectorHeatmap: React.FC<SectorHeatmapProps> = ({
  sectors,
  primaryCurrency,
  onSelectTicker,
  isLoading = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const width = useContainerWidth(containerRef, 860);
  const [hoveredStock, setHoveredStock] = useState<HeatmapStock | null>(null);

  const canvasWidth = Math.max(320, width - 32);
  const canvasHeight =
    canvasWidth < 520 ? 540 : canvasWidth >= 1100 ? 480 : 430;

  const sectorLayouts: SectorLayout[] = useMemo(() => {
    if (!sectors || sectors.length === 0) return [];

    const sectorRects = squarifyTreemap(
      sectors.map((s) => ({
        id: s.sector,
        value: Math.max(1, s.totalMarketCapBillions),
        data: s,
      })),
      0,
      0,
      canvasWidth,
      canvasHeight,
    );

    return sectorRects.map((rect) => {
      const headerHeight = rect.height < 56 ? 16 : 20;
      const innerX = rect.x + 2;
      const innerY = rect.y + headerHeight;
      const innerW = Math.max(0, rect.width - 4);
      const innerH = Math.max(0, rect.height - headerHeight - 2);

      const stockRects =
        innerW > 0 && innerH > 0
          ? squarifyTreemap(
              rect.data.stocks.map((st) => ({
                id: st.symbol,
                value: Math.max(1, st.marketCapBillions),
                data: st,
              })),
              innerX,
              innerY,
              innerW,
              innerH,
            )
          : [];

      return {
        sector: rect.data,
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        stocks: stockRects.map((sr) => ({
          stock: sr.data,
          x: sr.x,
          y: sr.y,
          width: sr.width,
          height: sr.height,
        })),
      };
    });
  }, [sectors, canvasWidth, canvasHeight]);

  if (isLoading && sectors.length === 0) {
    return <ChartSkeleton height={420} label="Loading sector heatmap" />;
  }

  return (
    <section
      ref={containerRef}
      className="rounded border p-4"
      style={SURFACE_CARD_STYLE}
      aria-label="S&P market cap sector heatmap"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">Market Cap Sector Heatmap</h3>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            Tile area proportional to market capitalization · Colored by daily % change
          </p>
        </div>

        {/* Scale Legend */}
        <div
          className="flex flex-wrap items-center gap-2 text-[11px]"
          style={TABULAR_STYLE}
        >
          <span
            className="rounded-sm border px-1.5 py-0.5 font-medium"
            style={{
              backgroundColor: 'rgba(224, 79, 95, 0.30)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--loss-text, var(--loss))',
            }}
          >
            ▼ -3%+
          </span>
          <span
            className="rounded-sm border px-1.5 py-0.5 font-medium"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            0.0%
          </span>
          <span
            className="rounded-sm border px-1.5 py-0.5 font-medium"
            style={{
              backgroundColor: 'rgba(31, 169, 113, 0.30)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--gain-text, var(--gain))',
            }}
          >
            ▲ +3%+
          </span>
        </div>
      </div>

      {/* Hovered Ticker Inspector Bar */}
      <div
        className="mb-2.5 flex min-h-[34px] flex-wrap items-center justify-between gap-2 rounded border px-3 py-1.5 text-xs"
        style={{ ...ELEVATED_CARD_STYLE, ...TABULAR_STYLE }}
      >
        {hoveredStock ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono font-bold">{hoveredStock.symbol}</span>
              <span style={{ color: 'var(--text-secondary)' }}>
                {hoveredStock.name} · {hoveredStock.sector}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <span>
                {primaryCurrency === 'CAD'
                  ? `${formatCurrency(hoveredStock.priceCad, 'CAD')} (${formatCurrency(hoveredStock.priceUsd, 'USD')})`
                  : `${formatCurrency(hoveredStock.priceUsd, 'USD')} (${formatCurrency(hoveredStock.priceCad, 'CAD')})`}
              </span>
              <span
                className="font-semibold"
                style={{
                  color:
                    hoveredStock.changePct >= 0
                      ? 'var(--gain-text, var(--gain))'
                      : 'var(--loss-text, var(--loss))',
                }}
              >
                {formatSignedPercent(hoveredStock.changePct, { withArrow: true })}
              </span>
              <span style={{ color: 'var(--text-secondary)' }}>
                MCap: ${hoveredStock.marketCapBillions.toFixed(0)}B
              </span>
            </div>
          </>
        ) : (
          <span style={{ color: 'var(--text-secondary)' }}>
            Tap or focus any ticker tile to inspect details or open stock view
          </span>
        )}
      </div>

      {sectorLayouts.length === 0 ? (
        <div
          className="flex h-64 items-center justify-center rounded border text-xs"
          style={{
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          No sector heatmap data available.
        </div>
      ) : (
        <div
          className="relative w-full overflow-hidden rounded border"
          style={{
            height: canvasHeight,
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--bg-canvas, var(--bg-elevated))',
          }}
          onMouseLeave={() => setHoveredStock(null)}
        >
          {sectorLayouts.map((layout) => {
            const secPos = layout.sector.avgChangePct >= 0;
            const compactHeader = layout.height < 56;
            const showHeaderAvg = layout.width >= 132;
            const availTextW = showHeaderAvg
              ? layout.width - 58
              : layout.width - 6;
            const headerLabel = pickSectorHeaderLabel(
              layout.sector.sector,
              availTextW,
            );
            const sectorTooltip = `${layout.sector.sector} (${secPos ? '▲ +' : '▼ '}${layout.sector.avgChangePct.toFixed(2)}%)`;

            return (
              <div
                key={layout.sector.sector}
                className="absolute overflow-hidden border"
                style={{
                  left: layout.x,
                  top: layout.y,
                  width: layout.width,
                  height: layout.height,
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--bg-surface)',
                }}
              >
                {/* Sector Header */}
                <div
                  title={sectorTooltip}
                  className={`flex items-center justify-between gap-1 font-semibold uppercase tracking-wide ${
                    compactHeader ? 'h-4 text-[9px]' : 'h-5 text-[10px]'
                  } ${layout.width < 90 ? 'px-1' : 'px-1.5'}`}
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    color: 'var(--text-secondary)',
                    ...TABULAR_STYLE,
                  }}
                >
                  {headerLabel ? (
                    <span className="whitespace-nowrap">{headerLabel}</span>
                  ) : (
                    <span aria-label={layout.sector.sector} />
                  )}
                  {showHeaderAvg && (
                    <span
                      className="whitespace-nowrap"
                      style={{
                        color: secPos
                          ? 'var(--gain-text, var(--gain))'
                          : 'var(--loss-text, var(--loss))',
                      }}
                    >
                      {secPos ? '▲+' : '▼'}
                      {layout.sector.avgChangePct.toFixed(2)}%
                    </span>
                  )}
                </div>

                {/* Stock Tiles */}
                {layout.stocks.map(({ stock, x, y, width: sw, height: sh }) => {
                  const localX = x - layout.x;
                  const localY = y - layout.y;
                  const pos = stock.changePct >= 0;
                  const arrow = pos ? '▲' : '▼';
                  const sign = pos ? '+' : '';
                  const priceLabel =
                    primaryCurrency === 'CAD'
                      ? formatCurrency(stock.priceCad, 'CAD')
                      : formatCurrency(stock.priceUsd, 'USD');
                  const pctText = formatSignedPercent(stock.changePct, {
                    withArrow: true,
                  });
                  const pctLabel = `${arrow} ${sign}${stock.changePct.toFixed(2)}%`;

                  const symbolFontSize =
                    sw >= 82 && sh >= 50 ? 12 : sw >= 48 && sh >= 28 ? 10.5 : 9;
                  const minSymbolWidth =
                    stock.symbol.length * (symbolFontSize * 0.62) + 6;
                  const showTicker = sw >= minSymbolWidth && sh >= 16;
                  const showPct =
                    showTicker &&
                    sw >= Math.max(60, pctLabel.length * 6.1 + 8) &&
                    sh >= 36;
                  const showPrice =
                    showPct &&
                    sw >= Math.max(76, priceLabel.length * 6 + 10) &&
                    sh >= 54;

                  return (
                    <button
                      key={stock.symbol}
                      type="button"
                      onClick={() => onSelectTicker(stock.symbol)}
                      onMouseEnter={() => setHoveredStock(stock)}
                      onFocus={() => setHoveredStock(stock)}
                      title={`${stock.symbol} · ${stock.name} (${pctText}, ${priceLabel})`}
                      aria-label={`${stock.symbol}, ${stock.name}, ${pctText}, ${priceLabel}`}
                      className="absolute flex flex-col items-center justify-center overflow-hidden border p-0.5 text-center transition-opacity hover:opacity-90 focus-visible:z-10"
                      style={{
                        left: localX,
                        top: localY,
                        width: sw,
                        height: sh,
                        backgroundColor: tileBackground(stock.changePct),
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)',
                        ...TABULAR_STYLE,
                      }}
                    >
                      {showTicker && (
                        <span
                          className="whitespace-nowrap font-mono font-bold leading-tight"
                          style={{ fontSize: symbolFontSize }}
                        >
                          {stock.symbol}
                        </span>
                      )}
                      {showPct && (
                        <span
                          className="whitespace-nowrap text-[10px] font-semibold leading-tight"
                          style={{
                            color: pos
                              ? 'var(--gain-text, var(--gain))'
                              : 'var(--loss-text, var(--loss))',
                          }}
                        >
                          {pctLabel}
                        </span>
                      )}
                      {showPrice && (
                        <span
                          className="mt-0.5 whitespace-nowrap text-[9.5px]"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {priceLabel}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};

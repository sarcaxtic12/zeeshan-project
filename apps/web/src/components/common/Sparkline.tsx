import React, { useId } from 'react';

export interface SparklineProps {
  data: number[];
  width?: number;
  height?: number;
  positive?: boolean;
  strokeWidth?: number;
  showArea?: boolean;
  label?: string;
  className?: string;
}

export const Sparkline: React.FC<SparklineProps> = ({
  data,
  width = 88,
  height = 28,
  positive,
  strokeWidth = 1.6,
  showArea = true,
  label = 'Price trend sparkline',
  className = '',
}) => {
  const gradId = useId().replace(/:/g, '');
  const valid = data.filter((v) => Number.isFinite(v));

  if (valid.length < 2) {
    return (
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className={className}
        role="img"
        aria-label={label}
      >
        <line
          x1={2}
          y1={height / 2}
          x2={width - 2}
          y2={height / 2}
          stroke="var(--text-muted)"
          strokeWidth={1.2}
          strokeDasharray="2 2"
        />
      </svg>
    );
  }

  const first = valid[0];
  const last = valid[valid.length - 1];
  const isUp = positive !== undefined ? positive : last >= first;
  const strokeColor = isUp ? 'var(--gain)' : 'var(--loss)';

  const pad = 2;
  const min = Math.min(...valid);
  const max = Math.max(...valid);
  const range = max - min;

  const points = valid.map((val, idx) => {
    const x = pad + (idx / (valid.length - 1)) * (width - pad * 2);
    const y =
      range <= 1e-9
        ? height / 2
        : pad + (1 - (val - min) / range) * (height - pad * 2);
    return { x, y };
  });

  const linePath = points
    .map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(2)},${pt.y.toFixed(2)}`)
    .join(' ');
  const areaPath = `${linePath} L${points[points.length - 1].x.toFixed(2)},${height} L${points[0].x.toFixed(2)},${height} Z`;

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className={`overflow-visible ${className}`}
      role="img"
      aria-label={label}
    >
      {showArea && (
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity="0.22" />
            <stop offset="100%" stopColor={strokeColor} stopOpacity="0.0" />
          </linearGradient>
        </defs>
      )}
      {showArea && <path d={areaPath} fill={`url(#${gradId})`} />}
      <path
        d={linePath}
        fill="none"
        stroke={strokeColor}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};

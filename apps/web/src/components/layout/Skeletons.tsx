import React from 'react';
import { cn, uxRadius, type UxRadiusRole } from '../../design-system';

export const SkeletonBlock: React.FC<{
  className?: string;
  radius?: UxRadiusRole;
}> = ({ className = 'h-4 w-full', radius }) => {
  const hasExplicitRadius = /\brounded-/.test(className);
  const radiusClass = radius
    ? uxRadius(radius)
    : hasExplicitRadius
      ? ''
      : uxRadius('pill');

  return (
    <div
      className={cn('skeleton-shimmer', radiusClass, className)}
      aria-hidden="true"
    />
  );
};

export const CardSkeleton: React.FC<{ lines?: number; className?: string }> = ({
  lines = 3,
  className = '',
}) => (
  <div
    className={cn(
      uxRadius('card'),
      'border border-[var(--hairline-border)] bg-[var(--surface-default)] p-5',
      className,
    )}
    aria-hidden="true"
  >
    <SkeletonBlock className="h-3.5 w-28" />
    <div className="mt-3 space-y-2.5">
      {Array.from({ length: lines }).map((_, idx) => (
        <SkeletonBlock
          key={idx}
          className={`h-3.5 ${idx === lines - 1 ? 'w-2/3' : 'w-full'}`}
        />
      ))}
    </div>
  </div>
);

export const TableSkeleton: React.FC<{ rows?: number }> = ({ rows = 8 }) => (
  <div
    className={cn(
      uxRadius('card'),
      'overflow-hidden border border-[var(--hairline-border)] bg-[var(--surface-default)] p-2',
    )}
    aria-hidden="true"
  >
    <div className="border-b border-[var(--border-subtle)] px-4 py-3">
      <SkeletonBlock className="h-4 w-44" />
    </div>
    <div className="divide-y divide-[var(--border-subtle)]">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="flex items-center justify-between gap-4 px-4 py-3"
        >
          <div className="flex items-center gap-3">
            <SkeletonBlock className="h-5 w-14" />
            <SkeletonBlock className="h-4 w-32" />
          </div>
          <div className="flex items-center gap-4">
            <SkeletonBlock className="h-4 w-20" />
            <SkeletonBlock className="h-4 w-16" />
          </div>
        </div>
      ))}
    </div>
  </div>
);

export const HomePageSkeleton: React.FC = () => (
  <div className="space-y-4" aria-label="Loading homepage">
    <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
      <CardSkeleton lines={2} />
      <CardSkeleton lines={2} />
      <CardSkeleton lines={2} />
      <CardSkeleton lines={2} />
    </div>
    <div
      className={cn(
        uxRadius('card'),
        'border border-[var(--hairline-border)] bg-[var(--surface-default)] p-5',
      )}
    >
      <SkeletonBlock className="h-4 w-40" />
      <SkeletonBlock radius="nested" className="mt-3 h-72 w-full" />
    </div>
    <TableSkeleton rows={6} />
  </div>
);

export const MarketOverviewSkeleton = HomePageSkeleton;

export const RadarSkeleton: React.FC = () => (
  <div className="space-y-3" aria-label="Loading live radar news">
    {Array.from({ length: 4 }).map((_, idx) => (
      <div
        key={idx}
        className={cn(
          uxRadius('card'),
          'border border-[var(--hairline-border)] bg-[var(--surface-default)] p-4',
        )}
        aria-hidden="true"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <SkeletonBlock className="h-5 w-16" />
            <SkeletonBlock className="h-5 w-14" />
          </div>
          <SkeletonBlock className="h-4 w-20" />
        </div>
        <SkeletonBlock className="mt-3 h-4 w-4/5" />
        <SkeletonBlock className="mt-2 h-3.5 w-full" />
        <SkeletonBlock className="mt-1.5 h-3.5 w-2/3" />
      </div>
    ))}
  </div>
);

export const StockDetailSkeleton: React.FC = () => (
  <div className="space-y-4" aria-label="Loading stock detail">
    <div
      className={cn(
        uxRadius('card'),
        'border border-[var(--hairline-border)] bg-[var(--surface-default)] p-6',
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-2">
          <SkeletonBlock className="h-7 w-48" />
          <SkeletonBlock className="h-4 w-72" />
        </div>
        <SkeletonBlock className="h-10 w-56" />
      </div>
    </div>
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
      <div
        className={cn(
          uxRadius('card'),
          'border border-[var(--hairline-border)] bg-[var(--surface-default)] p-5 xl:col-span-2',
        )}
      >
        <SkeletonBlock className="h-6 w-64" />
        <SkeletonBlock radius="nested" className="mt-4 h-80 w-full" />
      </div>
      <CardSkeleton lines={6} />
    </div>
  </div>
);

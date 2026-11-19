import React from 'react';

export const SkeletonBlock: React.FC<{ className?: string }> = ({
  className = 'h-4 w-full',
}) => <div className={`skeleton-shimmer ${className}`} aria-hidden="true" />;

export const CardSkeleton: React.FC<{ lines?: number; className?: string }> = ({
  lines = 3,
  className = '',
}) => (
  <div className={`theme-surface p-4 ${className}`} aria-hidden="true">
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
  <div className="theme-surface overflow-hidden" aria-hidden="true">
    <div className="border-b border-subtle px-4 py-3">
      <SkeletonBlock className="h-4 w-44" />
    </div>
    <div className="divide-y divide-subtle">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center justify-between gap-4 px-4 py-3">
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

export const MarketOverviewSkeleton: React.FC = () => (
  <div className="space-y-4" aria-label="Loading market overview">
    <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
      <CardSkeleton lines={2} />
      <CardSkeleton lines={2} />
      <CardSkeleton lines={2} />
      <CardSkeleton lines={2} />
    </div>
    <div className="theme-surface p-4">
      <SkeletonBlock className="h-4 w-40" />
      <SkeletonBlock className="mt-3 h-64 w-full" />
    </div>
    <TableSkeleton rows={8} />
  </div>
);

export const StockDetailSkeleton: React.FC = () => (
  <div className="space-y-4" aria-label="Loading stock detail">
    <div className="theme-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-2">
          <SkeletonBlock className="h-7 w-48" />
          <SkeletonBlock className="h-4 w-72" />
        </div>
        <SkeletonBlock className="h-10 w-56" />
      </div>
    </div>
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
      <div className="theme-surface p-4 xl:col-span-2">
        <SkeletonBlock className="h-6 w-64" />
        <SkeletonBlock className="mt-4 h-80 w-full" />
      </div>
      <CardSkeleton lines={6} />
    </div>
  </div>
);

import React, { useEffect, useState } from 'react';
import { RefreshCw, WifiOff } from 'lucide-react';
import {
  getApiStatusSnapshot,
  subscribeApiStatus,
  type ApiStatusSnapshot,
} from '../../lib/api';
import { formatRelativeSeconds } from '../../lib/format';

export interface OfflineBannerProps {
  isStaleData?: boolean;
  onRetry?: () => void;
}

export const OfflineBanner: React.FC<OfflineBannerProps> = ({
  isStaleData = false,
  onRetry,
}) => {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [apiStatus, setApiStatus] = useState<ApiStatusSnapshot>(() =>
    getApiStatusSnapshot(),
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    const unsubscribe = subscribeApiStatus(setApiStatus);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      unsubscribe();
    };
  }, []);

  if (isOnline && !apiStatus.isDegraded && !isStaleData) {
    return null;
  }

  const label = !isOnline
    ? 'Offline mode — showing cached market data.'
    : apiStatus.isDegraded
      ? `Live feed unreachable — showing cached snapshot${
          apiStatus.lastFallbackAt
            ? ` (${formatRelativeSeconds(apiStatus.lastFallbackAt)})`
            : ''
        }.`
      : 'Market quotes are delayed / using fallback feed.';

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-wrap items-center justify-between gap-2 border-b border-warn/30 bg-warn-soft px-4 py-2 text-xs text-warn-text"
    >
      <div className="flex items-center gap-2">
        <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="font-medium">{label}</span>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 rounded border border-warn/40 bg-surface px-2.5 py-1 text-[11px] font-semibold text-primary hover:bg-hover"
        >
          <RefreshCw className="h-3 w-3" aria-hidden="true" />
          Retry
        </button>
      )}
    </div>
  );
};

import React, { useEffect, useState } from 'react';
import { RefreshCw, WifiOff } from 'lucide-react';
import { GlassButton } from '../glass';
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
    ? 'Offline mode — showing last real cached SQLite snapshot.'
    : apiStatus.isDegraded
      ? `Live feed unreachable — showing real cached snapshot${
          apiStatus.lastFallbackAt
            ? ` (${formatRelativeSeconds(apiStatus.lastFallbackAt)})`
            : ''
        }.`
      : 'Market quotes are cached from last active session.';

  return (
    <div
      role="status"
      aria-live="polite"
      className="lg-surface my-2 flex flex-wrap items-center justify-between gap-2 rounded-full border-[var(--warn-border)] bg-[var(--warn-glass)] px-4 py-2 text-xs text-[var(--warn-text)]"
    >
      <div className="flex items-center gap-2">
        <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="font-medium">{label}</span>
      </div>
      {onRetry && (
        <GlassButton
          size="xs"
          variant="warn"
          onClick={onRetry}
          leftIcon={<RefreshCw className="h-3 w-3" aria-hidden="true" />}
        >
          Retry
        </GlassButton>
      )}
    </div>
  );
};

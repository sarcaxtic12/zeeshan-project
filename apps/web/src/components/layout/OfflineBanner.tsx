import React, { useEffect, useState } from 'react';
import { RefreshCw, WifiOff } from 'lucide-react';
import { AppPillButton } from '../../design-system';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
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
  const { isOnline, isChecking, checkNow } = useOnlineStatus();
  const [apiStatus, setApiStatus] = useState<ApiStatusSnapshot>(() =>
    getApiStatusSnapshot(),
  );

  useEffect(() => subscribeApiStatus(setApiStatus), []);

  if (isOnline && !apiStatus.isDegraded && !isStaleData) {
    return null;
  }

  const label = !isOnline
    ? 'Offline — showing saved market data.'
    : apiStatus.isDegraded
      ? `Live updates paused — showing last saved data${
          apiStatus.lastFallbackAt
            ? ` (${formatRelativeSeconds(apiStatus.lastFallbackAt)})`
            : ''
        }.`
      : 'Showing recent saved market prices.';

  const handleRetry = () => {
    void checkNow();
    onRetry?.();
  };

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="offline-banner"
      className="lg-surface my-2 flex flex-wrap items-center justify-between gap-2 rounded-full border-[var(--warn-border)] bg-[var(--warn-soft)] px-4 py-2 text-xs text-[var(--warn-text)]"
    >
      <div className="flex items-center gap-2">
        <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="font-medium">{label}</span>
      </div>
      <AppPillButton
        size="xs"
        variant="warn"
        loading={isChecking}
        onClick={handleRetry}
        leftIcon={<RefreshCw className="h-3 w-3" aria-hidden="true" />}
      >
        Retry
      </AppPillButton>
    </div>
  );
};

import React from 'react';
import { PauseCircle } from 'lucide-react';
import type { FeedCircuitStatus } from '@meridian/shared';
import { AppStatusBadge } from '../../design-system';

export interface DegradedFeedPillProps {
  circuits: readonly FeedCircuitStatus[];
}

export const DegradedFeedPill: React.FC<DegradedFeedPillProps> = ({
  circuits,
}) => {
  const openCircuits = circuits.filter(
    (circuit) => circuit.circuitState === 'OPEN',
  );

  if (openCircuits.length === 0) {
    return null;
  }

  const label =
    openCircuits.length === 1
      ? '1 feed paused'
      : `${openCircuits.length} feeds paused`;

  const tooltip = `Paused feeds: ${openCircuits.map((c) => c.name).join(', ')}`;

  return (
    <AppStatusBadge
      data-testid="degraded-feed-pill"
      tone="warn"
      shape="capsule"
      size="sm"
      icon={<PauseCircle className="h-3.5 w-3.5" />}
      title={tooltip}
    >
      {label}
    </AppStatusBadge>
  );
};

DegradedFeedPill.displayName = 'DegradedFeedPill';

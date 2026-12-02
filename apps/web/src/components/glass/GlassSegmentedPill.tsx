import React from 'react';
import {
  AppPillSegmentedControl,
  AppPillTabs,
  type AppSegmentOption,
} from '../../design-system';

export type GlassSegmentOption<T extends string = string> = AppSegmentOption<T>;

export interface GlassSegmentedPillProps<T extends string = string> {
  options: readonly GlassSegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  size?: 'sm' | 'md';
  fullWidth?: boolean;
  ariaLabel?: string;
  mode?: 'tabs' | 'segmented';
  className?: string;
  'data-testid'?: string;
}

export function GlassSegmentedPill<T extends string = string>({
  mode = 'tabs',
  'data-testid': dataTestId = 'glass-segmented-pill',
  ...rest
}: GlassSegmentedPillProps<T>): React.ReactElement {
  if (mode === 'segmented') {
    return <AppPillSegmentedControl data-testid={dataTestId} {...rest} />;
  }
  return <AppPillTabs data-testid={dataTestId} {...rest} />;
}

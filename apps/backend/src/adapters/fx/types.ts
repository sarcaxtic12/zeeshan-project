import type { FxRate } from '@meridian/shared';
import type { FetchLike } from '../market/types.js';

export interface RawFxRate extends FxRate {
  isDelayed: boolean;
}

export interface FxAdapter {
  readonly name: string;
  fetchUsdCad(): Promise<RawFxRate>;
}

export interface FxProviderOptions {
  fetchFn?: FetchLike;
}

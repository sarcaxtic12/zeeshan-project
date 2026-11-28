import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import {
  isValidUsername,
  normalizeUsername,
  type UserAccount,
} from '@meridian/shared';
import {
  ApiError,
  clearApiCache,
  getAuthMe,
  loginWithUsername,
  logoutSession,
  registerWithUsername,
} from '../lib/api';
import { reloadAlertsForUser, resetAlertsForLogout } from './useAlerts';
import {
  reloadPortfolioForUser,
  resetPortfolioForLogout,
} from './usePortfolio';
import { resetPreferencesOnLogout, syncPreferencesFromServer } from './useTheme';
import {
  reloadWatchlistForUser,
  resetWatchlistForLogout,
} from './useWatchlist';

const IS_VITEST = Boolean(import.meta.env?.VITEST);
const INVALID_USERNAME_MESSAGE =
  'Username must be 2–32 characters (letters, numbers, ".", "_", or "-").';

export interface AuthStoreState {
  user: UserAccount | null;
  isChecking: boolean;
  isSubmitting: boolean;
  error: string | null;
  errorCode?: string | null;
}

let state: AuthStoreState = {
  user: null,
  isChecking: !IS_VITEST,
  isSubmitting: false,
  error: null,
  errorCode: null,
};

const listeners = new Set<() => void>();

function emit(next: AuthStoreState): void {
  state = next;
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): AuthStoreState {
  return state;
}

let initialCheckStarted = false;

async function fetchAuthSession(): Promise<UserAccount | null> {
  emit({ ...state, isChecking: true, error: null, errorCode: null });
  try {
    const res = await getAuthMe();
    const nextUser = res?.authenticated && res.user ? res.user : null;
    emit({
      user: nextUser,
      isChecking: false,
      isSubmitting: false,
      error: null,
      errorCode: null,
    });
    return nextUser;
  } catch {
    emit({
      user: null,
      isChecking: false,
      isSubmitting: false,
      error: null,
      errorCode: null,
    });
    return null;
  }
}

export function resetAuthForTests(): void {
  initialCheckStarted = false;
  emit({
    user: null,
    isChecking: false,
    isSubmitting: false,
    error: null,
    errorCode: null,
  });
}

export function seedAuthForTests(user: UserAccount | null): void {
  initialCheckStarted = true;
  emit({
    user,
    isChecking: false,
    isSubmitting: false,
    error: null,
    errorCode: null,
  });
}

export function useAuth() {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    if (!initialCheckStarted && typeof window !== 'undefined' && !IS_VITEST) {
      initialCheckStarted = true;
      void fetchAuthSession();
    }
  }, []);

  const refreshSession = useCallback(async (): Promise<UserAccount | null> => {
    initialCheckStarted = true;
    return fetchAuthSession();
  }, []);

  const login = useCallback(
    async (rawUsername: string): Promise<UserAccount | null> => {
      const username = normalizeUsername(rawUsername);
      if (!isValidUsername(username)) {
        emit({
          ...state,
          error: INVALID_USERNAME_MESSAGE,
          errorCode: 'INVALID_USERNAME',
        });
        return null;
      }

      emit({ ...state, isSubmitting: true, error: null, errorCode: null });
      try {
        const res = await loginWithUsername(username);
        const nextUser = res?.user ?? null;
        clearApiCache();
        emit({
          user: nextUser,
          isChecking: false,
          isSubmitting: false,
          error: null,
          errorCode: null,
        });
        if (nextUser) {
          void Promise.allSettled([
            syncPreferencesFromServer(),
            reloadWatchlistForUser(),
            reloadPortfolioForUser(),
            reloadAlertsForUser(),
          ]);
        }
        return nextUser;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to log in';
        const errorCode = err instanceof ApiError ? (err.code ?? null) : null;
        emit({
          ...state,
          isSubmitting: false,
          error: message,
          errorCode,
        });
        return null;
      }
    },
    [],
  );

  const register = useCallback(
    async (rawUsername: string): Promise<UserAccount | null> => {
      const username = normalizeUsername(rawUsername);
      if (!isValidUsername(username)) {
        emit({
          ...state,
          error: INVALID_USERNAME_MESSAGE,
          errorCode: 'INVALID_USERNAME',
        });
        return null;
      }

      emit({ ...state, isSubmitting: true, error: null, errorCode: null });
      try {
        const res = await registerWithUsername(username);
        const nextUser = res?.user ?? null;
        clearApiCache();
        emit({
          user: nextUser,
          isChecking: false,
          isSubmitting: false,
          error: null,
          errorCode: null,
        });
        if (nextUser) {
          void Promise.allSettled([
            syncPreferencesFromServer(),
            reloadWatchlistForUser(),
            reloadPortfolioForUser(),
            reloadAlertsForUser(),
          ]);
        }
        return nextUser;
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Unable to create account';
        const errorCode = err instanceof ApiError ? (err.code ?? null) : null;
        emit({
          ...state,
          isSubmitting: false,
          error: message,
          errorCode,
        });
        return null;
      }
    },
    [],
  );

  const logout = useCallback(async (): Promise<void> => {
    await logoutSession().catch(() => {});
    clearApiCache();
    resetWatchlistForLogout();
    resetPortfolioForLogout();
    resetAlertsForLogout();
    resetPreferencesOnLogout();
    emit({
      user: null,
      isChecking: false,
      isSubmitting: false,
      error: null,
      errorCode: null,
    });
  }, []);

  const clearError = useCallback((): void => {
    if (state.error !== null || state.errorCode !== null) {
      emit({ ...state, error: null, errorCode: null });
    }
  }, []);

  return useMemo(
    () => ({
      user: snap.user,
      isAuthenticated: snap.user !== null,
      isChecking: snap.isChecking,
      isSubmitting: snap.isSubmitting,
      error: snap.error,
      errorCode: snap.errorCode ?? null,
      refreshSession,
      login,
      register,
      logout,
      clearError,
    }),
    [snap, refreshSession, login, register, logout, clearError],
  );
}

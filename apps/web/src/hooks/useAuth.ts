import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import {
  isValidUsername,
  normalizeUsername,
  type UnlockStatus,
  type UserAccount,
  type UserRole,
  type UserStatus,
} from '@meridian/shared';
import {
  ApiError,
  deleteMyAccount,
  getAuthMe,
  getUnlockStatus,
  loginAccount,
  logoutSession,
  purgeClientCaches as purgeApiAndSwCaches,
  registerWithUsername,
  registerAuthErrorHandler,
  unlockServer,
} from '../lib/api';
import { queryClient } from '../lib/queryClient';
import {
  broadcastLogout,
  subscribeLogoutBroadcast,
} from '../lib/sessionBroadcast';
import { reloadAlertsForUser, resetAlertsForLogout } from './useAlerts';
import {
  disconnectRealtimeForLogout,
  onRealtimeSessionRevoked,
} from './useLiveQuotes';
import { resetPreferencesOnLogout, syncPreferencesFromServer } from './useTheme';
import {
  reloadWatchlistForUser,
  resetWatchlistForLogout,
} from './useWatchlist';

const IS_VITEST = Boolean(import.meta.env?.VITEST);
const INVALID_USERNAME_MESSAGE =
  'Username must be 2–32 characters (letters, numbers, ".", "_", or "-").';

const DEFAULT_UNLOCK_STATUS: UnlockStatus = {
  gateEnabled: false,
  unlocked: true,
};

export interface AuthStoreState {
  user: UserAccount | null;
  unlockStatus: UnlockStatus;
  isChecking: boolean;
  isSubmitting: boolean;
  error: string | null;
  errorCode?: string | null;
}

export type SeedUserAccountInput = Omit<UserAccount, 'role' | 'status'> & {
  role?: UserRole;
  status?: UserStatus;
};

function normalizeUserAccount(
  raw: SeedUserAccountInput | UserAccount | null | undefined,
): UserAccount | null {
  if (!raw) return null;
  return {
    ...raw,
    role: raw.role ?? 'user',
    status: raw.status ?? 'approved',
  };
}

let state: AuthStoreState = {
  user: null,
  unlockStatus: DEFAULT_UNLOCK_STATUS,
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

async function purgeClientCaches(): Promise<void> {
  queryClient.clear();
  await purgeApiAndSwCaches();
}

function resetPerUserStores(): void {
  resetWatchlistForLogout();
  resetAlertsForLogout();
  resetPreferencesOnLogout();
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('meridian:sampleMode');
      localStorage.removeItem('meridian:dismissedToasts');
    }
  } catch {
    // ignore storage errors
  }
}

function reloadPerUserStores(): void {
  void Promise.allSettled([
    syncPreferencesFromServer(),
    reloadWatchlistForUser(),
    reloadAlertsForUser(),
  ]);
}

function resetToLockedState(error: string | null = null): void {
  void purgeClientCaches();
  resetPerUserStores();
  emit({
    user: null,
    unlockStatus: {
      gateEnabled: true,
      unlocked: false,
      accessContext: 'remote',
    },
    isChecking: false,
    isSubmitting: false,
    error,
    errorCode: 'LOCKED',
  });
}

function resetToAuthRequiredState(): void {
  void purgeClientCaches();
  resetPerUserStores();
  emit({
    ...state,
    user: null,
    isChecking: false,
    isSubmitting: false,
    error: null,
    errorCode: 'AUTH_REQUIRED',
  });
}

function navigateBrowserToLogin(): void {
  if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
    window.history.replaceState(null, '', '/login');
    try {
      window.dispatchEvent(
        typeof PopStateEvent === 'function'
          ? new PopStateEvent('popstate')
          : new Event('popstate'),
      );
    } catch {
      // ignore synthetic popstate failure in restricted test environments
    }
  }
}

async function performLocalLogoutCleanup(): Promise<void> {
  disconnectRealtimeForLogout();
  await purgeClientCaches();
  resetPerUserStores();
  navigateBrowserToLogin();
  emit({
    ...state,
    user: null,
    isChecking: false,
    isSubmitting: false,
    error: null,
    errorCode: null,
  });
}

let initialCheckStarted = false;
let crossTabBound = false;

function ensureCrossTabLogoutSubscriptions(): void {
  if (crossTabBound || typeof window === 'undefined') return;
  crossTabBound = true;
  subscribeLogoutBroadcast(() => {
    void performLocalLogoutCleanup();
  });
  onRealtimeSessionRevoked(() => {
    broadcastLogout('session_revoked');
    void performLocalLogoutCleanup();
  });
}

registerAuthErrorHandler((err) => {
  if (err.status === 401 && err.code === 'LOCKED') {
    resetToLockedState();
    return;
  }

  if (err.status === 401 && err.code === 'AUTH_REQUIRED') {
    resetToAuthRequiredState();
    return;
  }

  if (
    err.status === 403 &&
    (err.code === 'ACCOUNT_PENDING' || err.code === 'ACCOUNT_SUSPENDED')
  ) {
    const nextStatus: UserStatus =
      err.code === 'ACCOUNT_SUSPENDED' ? 'suspended' : 'pending';
    void purgeClientCaches();
    resetPerUserStores();
    emit({
      ...state,
      user: state.user ? { ...state.user, status: nextStatus } : null,
      isChecking: false,
      isSubmitting: false,
      error: null,
      errorCode: err.code,
    });
  }
});

async function fetchAuthSession(
  options: { silent?: boolean } = {},
): Promise<UserAccount | null> {
  const silent = Boolean(options.silent);
  if (!silent) {
    emit({ ...state, isChecking: true, error: null, errorCode: null });
  }

  let nextUnlockStatus: UnlockStatus = silent
    ? state.unlockStatus
    : DEFAULT_UNLOCK_STATUS;
  try {
    const statusRes = await getUnlockStatus();
    if (statusRes && typeof statusRes.unlocked === 'boolean') {
      nextUnlockStatus = statusRes;
    }
  } catch (err) {
    if (err instanceof ApiError && err.code === 'LOCKED') {
      nextUnlockStatus = {
        gateEnabled: true,
        unlocked: false,
        accessContext: 'remote',
      };
    }
  }

  if (nextUnlockStatus.gateEnabled && !nextUnlockStatus.unlocked) {
    void purgeClientCaches();
    resetPerUserStores();
    emit({
      user: null,
      unlockStatus: nextUnlockStatus,
      isChecking: false,
      isSubmitting: false,
      error: null,
      errorCode: null,
    });
    return null;
  }

  try {
    const res = await getAuthMe();
    const nextUser =
      res?.authenticated && res.user ? normalizeUserAccount(res.user) : null;
    emit({
      user: nextUser,
      unlockStatus: nextUnlockStatus,
      isChecking: false,
      isSubmitting: false,
      error: null,
      errorCode: null,
    });
    return nextUser;
  } catch (err) {
    if (err instanceof ApiError && err.code === 'LOCKED') {
      void purgeClientCaches();
      resetPerUserStores();
      emit({
        user: null,
        unlockStatus: {
          gateEnabled: true,
          unlocked: false,
          accessContext: 'remote',
        },
        isChecking: false,
        isSubmitting: false,
        error: null,
        errorCode: 'LOCKED',
      });
      return null;
    }
    const isNetworkOrServerError =
      !(err instanceof ApiError) || err.status >= 500;
    if (silent && isNetworkOrServerError) {
      emit({
        ...state,
        unlockStatus: nextUnlockStatus,
        isChecking: false,
        isSubmitting: false,
        error: 'Could not reach the server. Check your connection and try again.',
        errorCode: 'SERVER_UNREACHABLE',
      });
      throw err;
    }
    emit({
      user: null,
      unlockStatus: nextUnlockStatus,
      isChecking: false,
      isSubmitting: false,
      error:
        !silent && isNetworkOrServerError
          ? 'Could not reach the server. Check your connection and try again.'
          : null,
      errorCode:
        !silent && isNetworkOrServerError ? 'SERVER_UNREACHABLE' : null,
    });
    return null;
  }
}

export function resetAuthForTests(): void {
  initialCheckStarted = false;
  emit({
    user: null,
    unlockStatus: DEFAULT_UNLOCK_STATUS,
    isChecking: false,
    isSubmitting: false,
    error: null,
    errorCode: null,
  });
}

export function seedAuthForTests(user: SeedUserAccountInput | null): void {
  initialCheckStarted = true;
  emit({
    user: normalizeUserAccount(user),
    unlockStatus: DEFAULT_UNLOCK_STATUS,
    isChecking: false,
    isSubmitting: false,
    error: null,
    errorCode: null,
  });
}

export function seedUnlockStatusForTests(unlockStatus: UnlockStatus): void {
  initialCheckStarted = true;
  emit({
    ...state,
    unlockStatus,
    isChecking: false,
    isSubmitting: false,
    error: null,
    errorCode: null,
  });
}

export function useAuth() {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    ensureCrossTabLogoutSubscriptions();
    if (!initialCheckStarted && typeof window !== 'undefined' && !IS_VITEST) {
      initialCheckStarted = true;
      void fetchAuthSession();
    }
  }, []);

  const refreshSession = useCallback(async (): Promise<UserAccount | null> => {
    initialCheckStarted = true;
    const prevStatus = state.user?.status ?? null;
    const nextUser = await fetchAuthSession({ silent: true });
    if (nextUser && nextUser.status === 'approved' && prevStatus !== 'approved') {
      reloadPerUserStores();
    }
    return nextUser;
  }, []);

  const unlock = useCallback(async (rawPassphrase: string): Promise<boolean> => {
    if (state.isSubmitting) return false;
    const passphrase = rawPassphrase.trim();
    if (!passphrase) {
      emit({
        ...state,
        error: 'Please enter the access passphrase.',
        errorCode: 'MISSING_ACCESS_TOKEN',
      });
      return false;
    }

    emit({ ...state, isSubmitting: true, error: null, errorCode: null });
    try {
      const unlockRes = await unlockServer(passphrase);
      const nextUnlockStatus: UnlockStatus =
        unlockRes && typeof unlockRes.unlocked === 'boolean'
          ? unlockRes
          : { gateEnabled: true, unlocked: true, accessContext: 'remote' };

      if (!nextUnlockStatus.unlocked) {
        emit({
          ...state,
          unlockStatus: nextUnlockStatus,
          isSubmitting: false,
          error: 'Wrong access passphrase. Try again.',
          errorCode: 'INVALID_ACCESS_TOKEN',
        });
        return false;
      }

      let nextUser: UserAccount | null = null;
      try {
        const meRes = await getAuthMe();
        nextUser =
          meRes?.authenticated && meRes.user
            ? normalizeUserAccount(meRes.user)
            : null;
      } catch {
        nextUser = null;
      }

      emit({
        user: nextUser,
        unlockStatus: nextUnlockStatus,
        isChecking: false,
        isSubmitting: false,
        error: null,
        errorCode: null,
      });

      if (nextUser && nextUser.status === 'approved') {
        reloadPerUserStores();
      }
      return true;
    } catch (err) {
      const errorCode = err instanceof ApiError ? (err.code ?? null) : null;
      const message =
        errorCode === 'INVALID_ACCESS_TOKEN'
          ? 'Wrong access passphrase. Try again.'
          : err instanceof Error
            ? err.message
            : 'Unable to unlock workspace';
      emit({
        ...state,
        isSubmitting: false,
        error: message,
        errorCode,
      });
      return false;
    }
  }, []);

  const login = useCallback(
    async (
      rawUsername: string,
      adminSecret?: string,
    ): Promise<UserAccount | null> => {
      if (state.isSubmitting) return null;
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
        const res = await loginAccount(username, adminSecret);
        const nextUser = normalizeUserAccount(res?.user ?? null);
        await purgeClientCaches();
        emit({
          ...state,
          user: nextUser,
          isChecking: false,
          isSubmitting: false,
          error: null,
          errorCode: null,
        });
        if (nextUser && nextUser.status === 'approved') {
          reloadPerUserStores();
        }
        return nextUser;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401 && err.code === 'LOCKED') {
          resetToLockedState();
          return null;
        }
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
      if (state.isSubmitting) return null;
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
        const nextUser = normalizeUserAccount(res?.user ?? null);
        await purgeClientCaches();
        emit({
          ...state,
          user: nextUser,
          isChecking: false,
          isSubmitting: false,
          error: null,
          errorCode: null,
        });
        if (nextUser && nextUser.status === 'approved') {
          reloadPerUserStores();
        }
        return nextUser;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401 && err.code === 'LOCKED') {
          resetToLockedState();
          return null;
        }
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
    if (state.isSubmitting) return;
    emit({ ...state, isSubmitting: true, error: null, errorCode: null });
    await logoutSession().catch(() => undefined);
    broadcastLogout('user_logout');
    await performLocalLogoutCleanup();
  }, []);

  const deleteAccount = useCallback(
    async (confirmUsername: string): Promise<boolean> => {
      if (state.isSubmitting) return false;
      emit({ ...state, isSubmitting: true, error: null, errorCode: null });
      try {
        await deleteMyAccount(confirmUsername);
        broadcastLogout('account_deleted');
        await performLocalLogoutCleanup();
        return true;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401 && err.code === 'LOCKED') {
          resetToLockedState();
          return false;
        }
        if (err instanceof ApiError && err.status === 401 && err.code === 'AUTH_REQUIRED') {
          resetToAuthRequiredState();
          return false;
        }
        const message =
          err instanceof Error ? err.message : 'Unable to delete account';
        const errorCode = err instanceof ApiError ? (err.code ?? null) : null;
        emit({
          ...state,
          isSubmitting: false,
          error: message,
          errorCode,
        });
        return false;
      }
    },
    [],
  );

  const setAuthenticatedUser = useCallback((nextUser: UserAccount): void => {
    emit({
      ...state,
      user: normalizeUserAccount(nextUser),
      error: null,
      errorCode: null,
    });
  }, []);

  const clearError = useCallback((): void => {
    if (state.error !== null || state.errorCode !== null) {
      emit({ ...state, error: null, errorCode: null });
    }
  }, []);

  return useMemo(() => {
    const isLocked = Boolean(
      snap.unlockStatus.gateEnabled && !snap.unlockStatus.unlocked,
    );
    const isApproved = snap.user?.status === 'approved';
    const isAdmin =
      snap.user?.role === 'admin' && snap.user?.status === 'approved';

    return {
      user: snap.user,
      unlockStatus: snap.unlockStatus,
      isLocked,
      isApproved,
      isAdmin,
      isAuthenticated: snap.user !== null,
      isChecking: snap.isChecking,
      isSubmitting: snap.isSubmitting,
      error: snap.error,
      errorCode: snap.errorCode ?? null,
      refreshSession,
      unlock,
      login,
      register,
      logout,
      deleteAccount,
      setAuthenticatedUser,
      clearError,
    };
  }, [
    snap,
    refreshSession,
    unlock,
    login,
    register,
    logout,
    deleteAccount,
    setAuthenticatedUser,
    clearError,
  ]);
}

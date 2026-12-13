import { useCallback, useSyncExternalStore } from 'react';

export const PRIVACY_MODE_STORAGE_KEY = 'meridian:privacyMode';

function readStoredPrivacyMode(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(PRIVACY_MODE_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

let privacyEnabled = readStoredPrivacyMode();
const listeners = new Set<() => void>();

function emit(): void {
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

function getSnapshot(): boolean {
  return privacyEnabled;
}

export function setPrivacyMode(next: boolean): void {
  privacyEnabled = Boolean(next);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PRIVACY_MODE_STORAGE_KEY, String(privacyEnabled));
    }
  } catch {
    // ignore restricted storage contexts
  }
  emit();
}

export function togglePrivacyMode(): void {
  setPrivacyMode(!privacyEnabled);
}

export function resetPrivacyModeForTests(): void {
  privacyEnabled = false;
  emit();
}

export function usePrivacyMode() {
  const isPrivacyMode = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const toggle = useCallback(() => {
    togglePrivacyMode();
  }, []);

  const setEnabled = useCallback((next: boolean) => {
    setPrivacyMode(next);
  }, []);

  return {
    isPrivacyMode,
    togglePrivacyMode: toggle,
    setPrivacyMode: setEnabled,
  };
}

export const LOGOUT_BROADCAST_CHANNEL = 'meridian-auth';
export const LOGOUT_STORAGE_FALLBACK_KEY = 'meridian:logoutBroadcast';

export interface LogoutBroadcastEvent {
  type: 'LOGOUT';
  reason: string;
  at: number;
  senderId: string;
}

const TAB_SENDER_ID = `tab_${Math.random().toString(36).slice(2, 10)}_${Date.now()}`;

export function notifyServiceWorkerLogout(): void {
  try {
    if (
      typeof navigator !== 'undefined' &&
      'serviceWorker' in navigator &&
      navigator.serviceWorker.controller
    ) {
      navigator.serviceWorker.controller.postMessage({ type: 'LOGOUT' });
    }
  } catch {
    // Ignore when SW controller is unavailable
  }
}

export function broadcastLogout(reason = 'user_logout'): void {
  const payload: LogoutBroadcastEvent = {
    type: 'LOGOUT',
    reason,
    at: Date.now(),
    senderId: TAB_SENDER_ID,
  };

  notifyServiceWorkerLogout();

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const channel = new BroadcastChannel(LOGOUT_BROADCAST_CHANNEL);
      channel.postMessage(payload);
      channel.close();
    } catch {
      // Fall through to localStorage fallback
    }
  }

  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LOGOUT_STORAGE_FALLBACK_KEY, JSON.stringify(payload));
    }
  } catch {
    // Ignore restricted storage contexts
  }
}

export function subscribeLogoutBroadcast(
  onLogout: (event: LogoutBroadcastEvent) => void,
): () => void {
  let channel: BroadcastChannel | null = null;
  let lastHandledAt = 0;

  const dispatchIfRemote = (raw: unknown) => {
    if (!raw || typeof raw !== 'object') return;
    const evt = raw as Partial<LogoutBroadcastEvent>;
    if (evt.type !== 'LOGOUT') return;
    if (evt.senderId === TAB_SENDER_ID) return;
    const at = typeof evt.at === 'number' ? evt.at : Date.now();
    if (at <= lastHandledAt) return;
    lastHandledAt = at;
    onLogout({
      type: 'LOGOUT',
      reason: typeof evt.reason === 'string' ? evt.reason : 'remote_logout',
      at,
      senderId: typeof evt.senderId === 'string' ? evt.senderId : 'unknown',
    });
  };

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel(LOGOUT_BROADCAST_CHANNEL);
      channel.onmessage = (messageEvent) => {
        dispatchIfRemote(messageEvent.data);
      };
    } catch {
      channel = null;
    }
  }

  const onStorage = (storageEvent: StorageEvent) => {
    if (storageEvent.key !== LOGOUT_STORAGE_FALLBACK_KEY || !storageEvent.newValue) {
      return;
    }
    try {
      dispatchIfRemote(JSON.parse(storageEvent.newValue));
    } catch {
      // Ignore malformed storage event payload
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage);
  }

  return () => {
    if (channel) {
      try {
        channel.close();
      } catch {
        // Ignore close failure
      }
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorage);
    }
  };
}

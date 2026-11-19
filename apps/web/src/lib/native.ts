import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { Network } from '@capacitor/network';
import { PushNotifications } from '@capacitor/push-notifications';
import { StatusBar, Style } from '@capacitor/status-bar';
import { apiPost } from './api';

export function isNativeAndroid(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export async function syncNativeStatusBar(
  resolvedTheme: 'dark' | 'light',
): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await StatusBar.setOverlaysWebView({ overlay: false });
    await StatusBar.setStyle({
      style: resolvedTheme === 'dark' ? Style.Dark : Style.Light,
    });
    await StatusBar.setBackgroundColor({
      color: resolvedTheme === 'dark' ? '#090B0E' : '#F6F7F9',
    });
  } catch {
    // ignore on platforms without StatusBar
  }
}

export async function triggerHaptic(
  intensity: 'light' | 'medium' = 'light',
): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await Haptics.impact({
      style: intensity === 'medium' ? ImpactStyle.Medium : ImpactStyle.Light,
    });
  } catch {
    // ignore
  }
}

export async function registerAndroidPushNotifications(): Promise<
  string | null
> {
  if (!isNativeAndroid()) return null;
  try {
    let perm = await PushNotifications.checkPermissions();
    if (perm.receive === 'prompt') {
      perm = await PushNotifications.requestPermissions();
    }
    if (perm.receive !== 'granted') {
      return null;
    }

    return await new Promise<string | null>((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve(null);
        }
      }, 6000);

      void PushNotifications.addListener('registration', async (token) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          await apiPost('/api/user/push/subscribe', {
            kind: 'fcm',
            subscription: { token: token.value },
          });
        } catch {
          // ignore network failures during token sync
        }
        resolve(token.value);
      });

      void PushNotifications.addListener('registrationError', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(null);
      });

      void PushNotifications.register();
    });
  } catch {
    return null;
  }
}

export interface NativeBridgeCallbacks {
  onBackButton: () => boolean;
  onNetworkChange?: (isOnline: boolean) => void;
  onNavigateRoute?: (route: string) => void;
}

export async function initNativeBridge(
  callbacks: NativeBridgeCallbacks,
): Promise<() => void> {
  const cleanups: Array<() => void> = [];

  if (!isNativeAndroid()) {
    return () => {};
  }

  try {
    const backHandle = await App.addListener('backButton', ({ canGoBack }) => {
      const handled = callbacks.onBackButton();
      if (handled) return;
      if (canGoBack) {
        window.history.back();
      } else {
        void App.exitApp();
      }
    });
    cleanups.push(() => {
      void backHandle.remove();
    });
  } catch {
    // ignore
  }

  try {
    const status = await Network.getStatus();
    callbacks.onNetworkChange?.(status.connected);
    const netHandle = await Network.addListener(
      'networkStatusChange',
      (next) => {
        callbacks.onNetworkChange?.(next.connected);
      },
    );
    cleanups.push(() => {
      void netHandle.remove();
    });
  } catch {
    // ignore
  }

  try {
    const actionHandle = await PushNotifications.addListener(
      'pushNotificationActionPerformed',
      (action) => {
        const data = action.notification?.data as
          | { symbol?: string; route?: string }
          | undefined;
        if (data?.route) {
          callbacks.onNavigateRoute?.(data.route);
        } else if (data?.symbol) {
          callbacks.onNavigateRoute?.(
            `/stock/${encodeURIComponent(data.symbol)}`,
          );
        }
      },
    );
    cleanups.push(() => {
      void actionHandle.remove();
    });
  } catch {
    // ignore
  }

  return () => {
    for (const fn of cleanups) {
      try {
        fn();
      } catch {
        // ignore
      }
    }
  };
}

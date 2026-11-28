import { useCallback, useEffect, useState } from 'react';
import type {
  AppSettings,
  CustomWatchTopic,
  GeminiQuotaStatus,
  NoiseBlocklistEntry,
  NoiseBlocklistKind,
  ServerHealthMetrics,
} from '@meridian/shared';
import {
  createNoiseBlocklistEntry,
  createWatchTopic,
  deleteNoiseBlocklistEntry,
  deleteWatchTopic,
  getNoiseBlocklist,
  getServerHealth,
  getServerQuota,
  getWatchTopics,
  sendTestDiscordAlert,
  triggerServerBackup,
  type BackupTriggerResponse,
} from '../lib/api';
import { onRealtimeQuota, onRealtimeStateSync } from './useLiveQuotes';
import { useTheme } from './useTheme';

/**
 * Single-owner server controls hook for Meridian V2:
 * - AppSettings & Discord Sentinel routing
 * - Custom Executive / Supply-Chain Watch Topics (`/api/topics`)
 * - Self-training Noise Blocklist (`/api/noise-blocklist`)
 * - Broken-Laptop Ubuntu Server Health, SQLite Hot Backup & Gemini Free-Tier Quota
 */
export function useOwnerSettings(options?: {
  autoLoadTopics?: boolean;
  autoLoadNoiseBlocklist?: boolean;
  autoLoadServerHealth?: boolean;
}) {
  const {
    autoLoadTopics = true,
    autoLoadNoiseBlocklist = true,
    autoLoadServerHealth = true,
  } = options ?? {};

  const { settings, syncFromServer, updateSettings } = useTheme();
  const [topics, setTopics] = useState<CustomWatchTopic[]>([]);
  const [noiseBlocklist, setNoiseBlocklist] = useState<NoiseBlocklistEntry[]>(
    [],
  );
  const [serverHealth, setServerHealth] = useState<ServerHealthMetrics | null>(
    null,
  );
  const [quota, setQuota] = useState<GeminiQuotaStatus | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isMutating, setIsMutating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshTopics = useCallback(async () => {
    try {
      const list = await getWatchTopics({ skipCache: true });
      setTopics(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load topics');
    }
  }, []);

  const refreshNoiseBlocklist = useCallback(async () => {
    try {
      const entries = await getNoiseBlocklist({ skipCache: true });
      setNoiseBlocklist(entries);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to load noise blocklist',
      );
    }
  }, []);

  const refreshServerHealth = useCallback(async () => {
    try {
      const [healthRes, quotaRes] = await Promise.allSettled([
        getServerHealth(),
        getServerQuota(),
      ]);
      if (healthRes.status === 'fulfilled' && healthRes.value) {
        setServerHealth(healthRes.value);
        if (healthRes.value.quota) {
          setQuota(healthRes.value.quota);
        }
      }
      if (quotaRes.status === 'fulfilled' && quotaRes.value) {
        setQuota(quotaRes.value);
      }
    } catch {
      // ignore offline
    }
  }, []);

  const refreshAll = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    await Promise.allSettled([
      syncFromServer(),
      autoLoadTopics ? refreshTopics() : Promise.resolve(),
      autoLoadNoiseBlocklist ? refreshNoiseBlocklist() : Promise.resolve(),
      autoLoadServerHealth ? refreshServerHealth() : Promise.resolve(),
    ]);
    setIsLoading(false);
  }, [
    autoLoadNoiseBlocklist,
    autoLoadServerHealth,
    autoLoadTopics,
    refreshNoiseBlocklist,
    refreshServerHealth,
    refreshTopics,
    syncFromServer,
  ]);

  useEffect(() => {
    if (typeof window === 'undefined' || import.meta.env?.VITEST) return;
    void refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    const unsubSync = onRealtimeStateSync((domain) => {
      if (domain === 'topics') void refreshTopics();
      if (domain === 'noise_blocklist') void refreshNoiseBlocklist();
      if (domain === 'settings') void syncFromServer();
    });
    const unsubQuota = onRealtimeQuota((nextQuota) => {
      setQuota(nextQuota);
    });
    return () => {
      unsubSync();
      unsubQuota();
    };
  }, [refreshNoiseBlocklist, refreshTopics, syncFromServer]);

  const updateOwnerSettings = useCallback(
    (patch: Partial<AppSettings>) => {
      updateSettings(patch);
    },
    [updateSettings],
  );

  const addTopic = useCallback(
    async (input: {
      query: string;
      linkedTickers: string[];
      severityBoost?: number;
      enabled?: boolean;
    }) => {
      setIsMutating(true);
      try {
        const created = await createWatchTopic(input);
        setTopics((prev) => [created, ...prev]);
        return created;
      } finally {
        setIsMutating(false);
      }
    },
    [],
  );

  const removeTopic = useCallback(async (id: string) => {
    setTopics((prev) => prev.filter((t) => t.id !== id));
    await deleteWatchTopic(id);
  }, []);

  const addNoiseEntry = useCallback(
    async (input: {
      kind: NoiseBlocklistKind;
      pattern: string;
      reason?: string | null;
    }) => {
      setIsMutating(true);
      try {
        const created = await createNoiseBlocklistEntry(input);
        setNoiseBlocklist((prev) => [created, ...prev]);
        return created;
      } finally {
        setIsMutating(false);
      }
    },
    [],
  );

  const removeNoiseEntry = useCallback(async (id: string) => {
    setNoiseBlocklist((prev) => prev.filter((e) => e.id !== id));
    await deleteNoiseBlocklistEntry(id);
  }, []);

  const triggerBackup = useCallback(async (): Promise<BackupTriggerResponse> => {
    setIsMutating(true);
    try {
      const res = await triggerServerBackup();
      void refreshServerHealth();
      return res;
    } finally {
      setIsMutating(false);
    }
  }, [refreshServerHealth]);

  const sendTestDiscord = useCallback(async () => {
    setIsMutating(true);
    try {
      return await sendTestDiscordAlert();
    } finally {
      setIsMutating(false);
    }
  }, []);

  return {
    settings,
    updateSettings: updateOwnerSettings,
    topics,
    addTopic,
    removeTopic,
    refreshTopics,
    noiseBlocklist,
    addNoiseEntry,
    removeNoiseEntry,
    refreshNoiseBlocklist,
    serverHealth,
    quota: quota ?? serverHealth?.quota ?? null,
    refreshServerHealth,
    triggerBackup,
    sendTestDiscord,
    refreshAll,
    isLoading,
    isMutating,
    error,
  };
}

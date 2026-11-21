import type { CacheAdapter } from '../types/container.js';

interface MemoryEntry {
  valueJson: string;
  expiresAt: number | null;
}

const DEFAULT_MAX_ENTRIES = 2_000;

/**
 * Bounded LRU in-memory cache for broken-laptop Ubuntu coexistence.
 * Caps entry count at `maxEntries` (default 2,000) to guarantee bounded RAM usage.
 */
export class MemoryCache implements CacheAdapter {
  private readonly store = new Map<string, MemoryEntry>();
  private readonly channels = new Map<
    string,
    Set<(payload: unknown) => void>
  >();
  private readonly maxEntries: number;

  constructor(options?: { maxEntries?: number }) {
    this.maxEntries =
      options?.maxEntries && options.maxEntries > 0
        ? options.maxEntries
        : DEFAULT_MAX_ENTRIES;
  }

  async get<T>(key: string): Promise<T | null> {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== null && Date.now() >= entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    // Refresh LRU order
    this.store.delete(key);
    this.store.set(key, entry);

    try {
      return JSON.parse(entry.valueJson) as T;
    } catch {
      return null;
    }
  }

  async set<T>(key: string, value: T, ttlSeconds?: number): Promise<void> {
    const expiresAt =
      ttlSeconds !== undefined && ttlSeconds > 0
        ? Date.now() + ttlSeconds * 1000
        : null;

    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      // Evict expired entries first, then oldest LRU entry
      const now = Date.now();
      for (const [k, v] of this.store.entries()) {
        if (v.expiresAt !== null && now >= v.expiresAt) {
          this.store.delete(k);
        }
      }
      while (this.store.size >= this.maxEntries) {
        const oldestKey = this.store.keys().next().value;
        if (oldestKey === undefined) break;
        this.store.delete(oldestKey);
      }
    }

    this.store.set(key, {
      valueJson: JSON.stringify(value),
      expiresAt,
    });
  }

  async del(key: string): Promise<void> {
    this.store.delete(key);
  }

  async publish(channel: string, payload: unknown): Promise<void> {
    const handlers = this.channels.get(channel);
    if (!handlers || handlers.size === 0) return;
    for (const handler of handlers) {
      try {
        handler(payload);
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  async subscribe(
    channel: string,
    handler: (payload: unknown) => void,
  ): Promise<() => Promise<void>> {
    let handlers = this.channels.get(channel);
    if (!handlers) {
      handlers = new Set();
      this.channels.set(channel, handlers);
    }
    handlers.add(handler);
    return async () => {
      const set = this.channels.get(channel);
      if (set) {
        set.delete(handler);
        if (set.size === 0) {
          this.channels.delete(channel);
        }
      }
    };
  }

  size(): number {
    return this.store.size;
  }

  async healthCheck(): Promise<{
    ok: boolean;
    engine: 'memory';
    entries: number;
  }> {
    return { ok: true, engine: 'memory', entries: this.store.size };
  }

  async close(): Promise<void> {
    this.store.clear();
    this.channels.clear();
  }
}

import { Redis } from 'ioredis';
import type { CacheAdapter } from '../types/container.js';

interface MemoryEntry {
  valueJson: string;
  expiresAt: number | null;
}

export class MemoryCache implements CacheAdapter {
  private readonly store = new Map<string, MemoryEntry>();
  private readonly channels = new Map<string, Set<(payload: unknown) => void>>();

  async get<T>(key: string): Promise<T | null> {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== null && Date.now() >= entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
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

  async healthCheck(): Promise<{ ok: boolean; engine: 'redis' | 'memory' }> {
    return { ok: true, engine: 'memory' };
  }

  async close(): Promise<void> {
    this.store.clear();
    this.channels.clear();
  }
}

export class RedisCache implements CacheAdapter {
  private readonly client: Redis;
  private subClient: Redis | null = null;
  private readonly fallback = new MemoryCache();
  private readonly channelHandlers = new Map<
    string,
    Set<(payload: unknown) => void>
  >();
  private redisHealthy = false;
  private warnedFallback = false;

  constructor(redisUrl: string) {
    this.client = new Redis(redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      connectTimeout: 2500,
      enableOfflineQueue: false,
      retryStrategy: (times) => (times > 3 ? null : Math.min(times * 250, 1500)),
    });

    this.client.on('ready', () => {
      this.redisHealthy = true;
    });
    this.client.on('close', () => {
      this.redisHealthy = false;
    });
    this.client.on('error', (err: Error) => {
      this.redisHealthy = false;
      this.logFallbackOnce(err.message);
    });
  }

  private logFallbackOnce(reason: string): void {
    if (!this.warnedFallback) {
      this.warnedFallback = true;
      console.warn(
        `[cache] Redis unavailable (${reason}); using in-memory fallback cache.`,
      );
    }
  }

  async connect(): Promise<boolean> {
    try {
      await this.client.connect();
      await this.client.ping();
      this.redisHealthy = true;
      return true;
    } catch (err) {
      this.redisHealthy = false;
      this.logFallbackOnce(err instanceof Error ? err.message : String(err));
      return false;
    }
  }

  private async ensureSubClient(): Promise<Redis | null> {
    if (!this.redisHealthy) return null;
    if (this.subClient) return this.subClient;
    try {
      const sub = this.client.duplicate({
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
      });
      sub.on('error', (err: Error) => {
        this.logFallbackOnce(err.message);
      });
      sub.on('message', (channel: string, raw: string) => {
        const handlers = this.channelHandlers.get(channel);
        if (!handlers) return;
        let parsed: unknown = raw;
        try {
          parsed = JSON.parse(raw);
        } catch {
          // Keep raw string if not JSON
        }
        for (const handler of handlers) {
          try {
            handler(parsed);
          } catch {
            // Isolate subscriber error
          }
        }
      });
      await sub.connect();
      this.subClient = sub;
      return sub;
    } catch {
      return null;
    }
  }

  async get<T>(key: string): Promise<T | null> {
    if (!this.redisHealthy) {
      return this.fallback.get<T>(key);
    }
    try {
      const raw = await this.client.get(key);
      if (raw === null) return null;
      return JSON.parse(raw) as T;
    } catch {
      return this.fallback.get<T>(key);
    }
  }

  async set<T>(key: string, value: T, ttlSeconds?: number): Promise<void> {
    await this.fallback.set(key, value, ttlSeconds);
    if (!this.redisHealthy) return;
    try {
      const serialized = JSON.stringify(value);
      if (ttlSeconds !== undefined && ttlSeconds > 0) {
        await this.client.set(key, serialized, 'EX', Math.ceil(ttlSeconds));
      } else {
        await this.client.set(key, serialized);
      }
    } catch {
      // Fallback already populated
    }
  }

  async del(key: string): Promise<void> {
    await this.fallback.del(key);
    if (!this.redisHealthy) return;
    try {
      await this.client.del(key);
    } catch {
      // Ignore transient Redis delete error
    }
  }

  async publish(channel: string, payload: unknown): Promise<void> {
    if (!this.redisHealthy) {
      await this.fallback.publish(channel, payload);
      return;
    }
    try {
      await this.client.publish(channel, JSON.stringify(payload));
    } catch {
      await this.fallback.publish(channel, payload);
    }
  }

  async subscribe(
    channel: string,
    handler: (payload: unknown) => void,
  ): Promise<() => Promise<void>> {
    const unsubMemory = await this.fallback.subscribe(channel, handler);
    let handlers = this.channelHandlers.get(channel);
    const isFirst = !handlers;
    if (!handlers) {
      handlers = new Set();
      this.channelHandlers.set(channel, handlers);
    }
    handlers.add(handler);

    const sub = await this.ensureSubClient();
    if (sub && isFirst) {
      try {
        await sub.subscribe(channel);
      } catch {
        // Fallback subscription already attached
      }
    }

    return async () => {
      await unsubMemory();
      const set = this.channelHandlers.get(channel);
      if (set) {
        set.delete(handler);
        if (set.size === 0) {
          this.channelHandlers.delete(channel);
          if (this.subClient) {
            try {
              await this.subClient.unsubscribe(channel);
            } catch {
              // Ignore
            }
          }
        }
      }
    };
  }

  async healthCheck(): Promise<{ ok: boolean; engine: 'redis' | 'memory' }> {
    if (this.redisHealthy) {
      try {
        await this.client.ping();
        return { ok: true, engine: 'redis' };
      } catch {
        this.redisHealthy = false;
      }
    }
    return { ok: true, engine: 'memory' };
  }

  async close(): Promise<void> {
    await this.fallback.close();
    this.channelHandlers.clear();
    if (this.subClient) {
      try {
        await this.subClient.quit();
      } catch {
        this.subClient.disconnect();
      }
      this.subClient = null;
    }
    try {
      await this.client.quit();
    } catch {
      this.client.disconnect();
    }
  }
}

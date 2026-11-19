import type { AppConfig } from '../config.js';
import type { CacheAdapter, StorageAdapter } from '../types/container.js';
import { MemoryCache, RedisCache } from './cache.js';
import { PostgresStorage } from './postgres.js';
import { SqliteStorage } from './sqlite.js';

export { MemoryCache, RedisCache } from './cache.js';
export { PostgresStorage } from './postgres.js';
export { SqliteStorage } from './sqlite.js';

export function createStorage(config: AppConfig): StorageAdapter {
  if (config.databaseUrl) {
    return new PostgresStorage(config.databaseUrl);
  }
  return new SqliteStorage(config.sqlitePath);
}

export function createCache(config: AppConfig): CacheAdapter {
  if (!config.redisUrl) {
    return new MemoryCache();
  }
  const redisCache = new RedisCache(config.redisUrl);
  void redisCache.connect();
  return redisCache;
}

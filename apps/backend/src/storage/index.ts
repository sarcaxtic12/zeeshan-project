import type { AppConfig } from '../config.js';
import type { CacheAdapter, StorageAdapter } from '../types/container.js';
import { MemoryCache } from './cache.js';
import { SqliteStorage } from './sqlite.js';

export { MemoryCache } from './cache.js';
export { SqliteStorage } from './sqlite.js';

export function createStorage(config: AppConfig): StorageAdapter {
  return new SqliteStorage(config.sqlitePath, {
    activityLogMaxRows: config.activityLogMaxRows,
    activityLogRetentionDays: config.activityLogRetentionDays,
  });
}

export function createCache(_config?: AppConfig): CacheAdapter {
  return new MemoryCache({ maxEntries: 2_000 });
}

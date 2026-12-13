import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  CustomThemeConfig,
  NoiseBlocklistKind,
} from '@meridian/shared';
import type {
  HotBackupResult,
  NightlyMaintenanceResult,
  StorageHealthResult,
} from '../types/container.js';

export const DEFAULT_USER_ID = 'default';

export function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || raw.length === 0) {
    return fallback;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function asString(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val : val == null ? fallback : String(val);
}

export function asNullableString(val: unknown): string | null {
  return typeof val === 'string' ? val : null;
}

export function asNumber(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

export function asNullableNumber(val: unknown): number | null {
  if (val === null || val === undefined) {
    return null;
  }
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

export function asBool(val: unknown): boolean {
  return val === 1 || val === true || val === '1';
}

export function clampBubbleCount(raw: unknown, fallback = 8): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.min(10, Math.max(1, Math.round(raw)));
  }
  return fallback;
}

export function normalizeBubbleSymbols(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const cleaned = item.trim().toUpperCase();
    if (!cleaned || cleaned.length > 20 || !/^[A-Z0-9.^_-]+$/.test(cleaned)) {
      continue;
    }
    if (seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= 10) break;
  }
  return out;
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function normalizeCustomThemeConfig(raw: unknown): CustomThemeConfig | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const canvas = typeof obj.canvas === 'string' ? obj.canvas.trim() : '';
  const surface = typeof obj.surface === 'string' ? obj.surface.trim() : '';
  const accent = typeof obj.accent === 'string' ? obj.accent.trim() : '';
  if (
    !HEX_COLOR_RE.test(canvas) ||
    !HEX_COLOR_RE.test(surface) ||
    !HEX_COLOR_RE.test(accent)
  ) {
    return null;
  }
  return {
    canvas: canvas.toUpperCase(),
    surface: surface.toUpperCase(),
    accent: accent.toUpperCase(),
  };
}

export const DEFAULT_NOISE_BLOCKLIST: ReadonlyArray<{
  id: string;
  kind: NoiseBlocklistKind;
  pattern: string;
  reason: string;
}> = [
  { id: 'nb-domain-fool', kind: 'domain', pattern: 'fool.com', reason: 'Motley Fool promotional listicle domain' },
  { id: 'nb-domain-zacks', kind: 'domain', pattern: 'zacks.com', reason: 'Zacks automated rank spam domain' },
  { id: 'nb-domain-investorplace', kind: 'domain', pattern: 'investorplace.com', reason: 'InvestorPlace clickbait listicle domain' },
  { id: 'nb-domain-tipranks', kind: 'domain', pattern: 'tipranks.com', reason: 'TipRanks aggregator noise domain' },
  { id: 'nb-domain-benzinga-opinion', kind: 'domain', pattern: 'benzinga.com/opinion', reason: 'Benzinga opinion clickbait path' },
  { id: 'nb-regex-listicle', kind: 'title_regex', pattern: '^\\d+\\s+(stocks|reasons|things|etfs)\\b', reason: 'Numbered stock listicle headline' },
  { id: 'nb-regex-should-you-buy', kind: 'title_regex', pattern: 'should you buy|is it too late to buy', reason: 'Retail clickbait question headline' },
  { id: 'nb-regex-invested-1000', kind: 'title_regex', pattern: 'if you invested\\s*\\$[\\d,]+', reason: 'Hindsight clickbait article' },
  { id: 'nb-regex-cramer', kind: 'title_regex', pattern: 'jim cramer says|price prediction 2030', reason: 'Pundit / long-term speculation noise' },
];

export interface SqliteStorageOptions {
  activityLogMaxRows?: number;
  activityLogRetentionDays?: number;
}

export function withImmediateTransaction<T>(
  db: DatabaseSync,
  fn: (txDb: DatabaseSync) => T,
): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn(db);
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Transaction already closed
    }
    throw error;
  }
}

export class SqliteDbContext {
  private db: DatabaseSync | null = null;
  readonly sqlitePath: string;
  readonly activityLogMaxRows: number;
  readonly activityLogRetentionDays: number;
  private lastBackupAt: string | null = null;
  private lastBackupFile: string | null = null;

  constructor(sqlitePath: string, options?: SqliteStorageOptions) {
    this.sqlitePath = sqlitePath;
    this.activityLogMaxRows =
      options?.activityLogMaxRows && options.activityLogMaxRows > 0
        ? options.activityLogMaxRows
        : 5000;
    this.activityLogRetentionDays =
      options?.activityLogRetentionDays && options.activityLogRetentionDays > 0
        ? options.activityLogRetentionDays
        : 30;
  }

  open(): DatabaseSync {
    if (this.db) {
      return this.db;
    }

    if (this.sqlitePath !== ':memory:') {
      fs.mkdirSync(path.dirname(this.sqlitePath), { recursive: true });
    }

    const db = new DatabaseSync(this.sqlitePath, { timeout: 5000 });
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
      PRAGMA temp_store = MEMORY;
      PRAGMA busy_timeout = 5000;
      PRAGMA cache_size = -16000;
    `);

    // AC-01: Verify foreign key enforcement is actually active at boot
    const fkRow = db.prepare('PRAGMA foreign_keys').get() as
      | { foreign_keys?: unknown }
      | undefined;
    if (asNumber(fkRow?.foreign_keys, 0) !== 1) {
      db.close();
      throw new Error(
        'FATAL: SQLite PRAGMA foreign_keys enforcement failed to activate',
      );
    }

    this.db = db;
    return db;
  }

  isOpen(): boolean {
    return this.db !== null;
  }

  getDb(): DatabaseSync {
    if (!this.db) {
      throw new Error('SqliteStorage is not initialized. Call init() first.');
    }
    return this.db;
  }

  withTransaction<T>(fn: (db: DatabaseSync) => T): T {
    return withImmediateTransaction(this.getDb(), fn);
  }

  async close(): Promise<void> {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }

  private getDatabaseFileSizeBytes(): number {
    if (this.sqlitePath === ':memory:') {
      return 0;
    }
    try {
      return fs.statSync(this.sqlitePath).size;
    } catch {
      return 0;
    }
  }

  async healthCheck(): Promise<StorageHealthResult> {
    const start = performance.now();
    try {
      const db = this.getDb();
      db.prepare('SELECT 1 AS ok').get();
      return {
        ok: true,
        engine: 'sqlite',
        latencyMs: Math.round((performance.now() - start) * 100) / 100,
        dbSizeBytes: this.getDatabaseFileSizeBytes(),
        lastBackupAt: this.lastBackupAt,
        lastBackupFile: this.lastBackupFile,
      };
    } catch {
      return {
        ok: false,
        engine: 'sqlite',
        latencyMs: Math.round((performance.now() - start) * 100) / 100,
        dbSizeBytes: this.getDatabaseFileSizeBytes(),
        lastBackupAt: this.lastBackupAt,
        lastBackupFile: this.lastBackupFile,
      };
    }
  }

  async createHotBackup(customDir?: string): Promise<HotBackupResult> {
    const db = this.getDb();
    const now = new Date();
    const dateStamp = now.toISOString().slice(0, 10);
    const createdAt = now.toISOString();

    const baseDir =
      customDir ??
      (this.sqlitePath === ':memory:'
        ? path.resolve(process.cwd(), 'data', 'backups')
        : path.join(path.dirname(this.sqlitePath), 'backups'));

    fs.mkdirSync(baseDir, { recursive: true });
    const targetFile = path.join(baseDir, `meridian-${dateStamp}.db`);
    const tmpFile = `${targetFile}.${process.pid}.${Date.now()}.tmp`;

    try {
      const escapedTmp = tmpFile.replace(/'/g, "''");
      db.exec(`VACUUM INTO '${escapedTmp}'`);

      const fd = fs.openSync(tmpFile, 'r+');
      try {
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }

      fs.renameSync(tmpFile, targetFile);
    } catch (err) {
      if (fs.existsSync(tmpFile)) {
        try {
          fs.unlinkSync(tmpFile);
        } catch {
          // Ignore temp cleanup failure
        }
      }
      throw err;
    }

    try {
      const files = fs
        .readdirSync(baseDir)
        .filter((f) => /^meridian-\d{4}-\d{2}-\d{2}\.db$/.test(f))
        .sort()
        .reverse();
      for (const oldFile of files.slice(7)) {
        try {
          fs.unlinkSync(path.join(baseDir, oldFile));
        } catch {
          // Ignore individual unlink failure
        }
      }
    } catch {
      // Ignore directory cleanup error
    }

    let sizeBytes = 0;
    try {
      sizeBytes = fs.statSync(targetFile).size;
    } catch {
      sizeBytes = 0;
    }

    this.lastBackupAt = createdAt;
    this.lastBackupFile = targetFile;

    return {
      filePath: targetFile,
      sizeBytes,
      createdAt,
    };
  }

  async runNightlyMaintenance(
    pruneActivityLogsSync: (txDb: DatabaseSync) => number,
  ): Promise<NightlyMaintenanceResult> {
    const db = this.getDb();
    const nowMs = Date.now();
    const cutoff14d = new Date(nowMs - 14 * 86_400_000).toISOString();
    const cutoff30d = new Date(nowMs - 30 * 86_400_000).toISOString();
    const cutoff60d = new Date(nowMs - 60 * 86_400_000).toISOString();
    const cutoff90d = new Date(nowMs - 90 * 86_400_000).toISOString();
    const cutoff365d = new Date(nowMs - 365 * 86_400_000).toISOString();

    const counts = this.withTransaction((txDb) => {
      const resArticles = txDb
        .prepare(`
          DELETE FROM news_articles
          WHERE published_at < ?
            AND NOT EXISTS (
              SELECT 1 FROM news_triage_log
              WHERE news_triage_log.article_id = news_articles.id
                AND news_triage_log.severity = 'CRITICAL'
                AND news_triage_log.created_at >= ?
            )
        `)
        .run(cutoff60d, cutoff365d);

      const resAlerts = txDb
        .prepare('DELETE FROM alert_events WHERE triggered_at < ?')
        .run(cutoff90d);

      const resNoise = txDb
        .prepare(
          "DELETE FROM news_triage_log WHERE severity IN ('NOISE', 'LOW') AND created_at < ?",
        )
        .run(cutoff14d);

      const resFx = txDb
        .prepare('DELETE FROM fx_rates WHERE updated_at < ?')
        .run(cutoff365d);

      const resQuota = txDb
        .prepare('DELETE FROM gemini_quota_usage WHERE created_at < ?')
        .run(cutoff30d);

      txDb
        .prepare('DELETE FROM user_sessions WHERE expires_at <= ?')
        .run(new Date(nowMs).toISOString());

      const prunedActivityLogs = pruneActivityLogsSync(txDb);

      return {
        prunedArticles: Number(resArticles.changes ?? 0),
        prunedAlerts: Number(resAlerts.changes ?? 0),
        prunedTriageNoise: Number(resNoise.changes ?? 0),
        prunedFxRates: Number(resFx.changes ?? 0),
        prunedQuotaRows: Number(resQuota.changes ?? 0),
        prunedActivityLogs,
      };
    });

    try {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      db.exec('PRAGMA optimize;');
    } catch {
      // Ignore pragma errors on in-memory DB
    }

    let backupFile: string | null = null;
    if (this.sqlitePath !== ':memory:') {
      try {
        const backup = await this.createHotBackup();
        backupFile = backup.filePath;
      } catch {
        backupFile = null;
      }
    }

    return {
      ...counts,
      backupFile,
    };
  }
}

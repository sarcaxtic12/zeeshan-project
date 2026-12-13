import crypto from 'node:crypto';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import {
  normalizeUsername,
  type ActivityLogEntry,
  type AdminUserSummary,
  type UserAccount,
  type UserRole,
  type UserStatus,
} from '@meridian/shared';
import type {
  ListActivityLogsFilters,
  RecordActivityLogInput,
} from '../../types/container.js';
import {
  asNullableNumber,
  asNullableString,
  asNumber,
  asString,
  parseJson,
  type SqliteDbContext,
} from '../db.js';
import { seedUserDefaults } from '../migrations.js';

const SENSITIVE_META_KEY_REGEX =
  /secret|token|passphrase|password|authorization|cookie/i;
const MAX_ACTIVITY_META_BYTES = 1024;
const ACTIVITY_AUTO_PRUNE_INTERVAL = 25;

function stripSensitiveMetadata(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[depth_limit]';
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value
      .slice(0, 20)
      .map((item) => stripSensitiveMetadata(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_META_KEY_REGEX.test(k)) {
        continue;
      }
      out[k] = stripSensitiveMetadata(v, depth + 1);
    }
    return out;
  }
  if (typeof value === 'string' && value.length > 300) {
    return `${value.slice(0, 297)}...`;
  }
  return value;
}

function serializeActivityMetadata(
  metadata?: Record<string, unknown>,
): string {
  if (!metadata || typeof metadata !== 'object') {
    return '{}';
  }
  try {
    const sanitized = stripSensitiveMetadata(metadata) as Record<
      string,
      unknown
    >;
    const raw = JSON.stringify(sanitized);
    if (Buffer.byteLength(raw, 'utf8') <= MAX_ACTIVITY_META_BYTES) {
      return raw;
    }
    let preview = raw.slice(0, 800);
    let wrapped = JSON.stringify({ _truncated: true, preview });
    while (
      Buffer.byteLength(wrapped, 'utf8') > MAX_ACTIVITY_META_BYTES &&
      preview.length > 0
    ) {
      preview = preview.slice(0, Math.max(0, preview.length - 64));
      wrapped = JSON.stringify({ _truncated: true, preview });
    }
    return wrapped;
  } catch {
    return '{}';
  }
}

export class UserAccountRepo {
  private activityLogWritesSincePrune = 0;

  constructor(private readonly ctx: SqliteDbContext) {}

  private mapUserRow(r: Record<string, unknown>): UserAccount {
    const rawRole = asString(r.role, 'user');
    const role: UserRole = rawRole === 'admin' ? 'admin' : 'user';
    const rawStatus = asString(r.status, 'approved');
    const status: UserStatus =
      rawStatus === 'pending' || rawStatus === 'suspended'
        ? rawStatus
        : 'approved';
    return {
      id: asString(r.id),
      username: asString(r.username),
      role,
      status,
      createdAt: asString(r.created_at),
      lastLoginAt: asString(r.last_login_at),
    };
  }

  async createUser(
    username: string,
    opts?: { role?: UserRole; status?: UserStatus },
  ): Promise<UserAccount> {
    const cleanUsername = normalizeUsername(username);
    const role: UserRole = opts?.role ?? 'user';
    const status: UserStatus = opts?.status ?? 'pending';
    const id = `usr_${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();

    this.ctx.withTransaction((db) => {
      db.prepare(
        `INSERT INTO users (id, username, role, status, created_at, last_login_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(id, cleanUsername, role, status, now, now);

      seedUserDefaults(db, id, now);
    });

    return {
      id,
      username: cleanUsername,
      role,
      status,
      createdAt: now,
      lastLoginAt: now,
    };
  }

  async upsertAdminUser(username: string): Promise<UserAccount> {
    const cleanUsername = normalizeUsername(username);
    const now = new Date().toISOString();

    return this.ctx.withTransaction((db) => {
      const existing = db
        .prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE')
        .get(cleanUsername);

      if (existing) {
        const id = asString(existing.id);
        db.prepare(
          `UPDATE users
           SET role = 'admin', status = 'approved', last_login_at = ?
           WHERE id = ?`,
        ).run(now, id);
        const updated = db
          .prepare('SELECT * FROM users WHERE id = ?')
          .get(id);
        return this.mapUserRow(updated ?? { ...existing, role: 'admin', status: 'approved', last_login_at: now });
      }

      const id = `usr_${crypto.randomUUID().slice(0, 12)}`;
      db.prepare(
        `INSERT INTO users (id, username, role, status, created_at, last_login_at)
         VALUES (?, ?, 'admin', 'approved', ?, ?)`,
      ).run(id, cleanUsername, now, now);
      seedUserDefaults(db, id, now);

      return {
        id,
        username: cleanUsername,
        role: 'admin',
        status: 'approved',
        createdAt: now,
        lastLoginAt: now,
      };
    });
  }

  async syncConfiguredAdmin(
    adminUsername: string,
  ): Promise<UserAccount | null> {
    const clean = normalizeUsername(adminUsername);
    if (!clean) return null;
    const db = this.ctx.getDb();
    const existing = db
      .prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE')
      .get(clean);
    if (!existing) return null;

    const id = asString(existing.id);
    db.prepare(
      `UPDATE users SET role = 'admin', status = 'approved' WHERE id = ?`,
    ).run(id);
    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    return updated ? this.mapUserRow(updated) : null;
  }

  async getUserByUsername(username: string): Promise<UserAccount | null> {
    const db = this.ctx.getDb();
    const cleanUsername = normalizeUsername(username);
    const row = db
      .prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE')
      .get(cleanUsername);
    return row ? this.mapUserRow(row) : null;
  }

  async getUserById(userId: string): Promise<UserAccount | null> {
    const db = this.ctx.getDb();
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    return row ? this.mapUserRow(row) : null;
  }

  async countPendingUsers(): Promise<number> {
    const db = this.ctx.getDb();
    const row = db
      .prepare("SELECT COUNT(*) AS cnt FROM users WHERE status = 'pending'")
      .get();
    return asNumber(row?.cnt, 0);
  }

  async listUsersWithSessionCounts(): Promise<AdminUserSummary[]> {
    const db = this.ctx.getDb();
    const now = new Date().toISOString();
    const rows = db
      .prepare(
        `SELECT u.id, u.username, u.role, u.status, u.created_at, u.last_login_at,
                COUNT(s.token_hash) AS active_session_count
         FROM users u
         LEFT JOIN user_sessions s
           ON s.user_id = u.id AND s.expires_at > ?
         GROUP BY u.id
         ORDER BY
           CASE u.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END ASC,
           u.created_at DESC`,
      )
      .all(now);
    return rows.map((r) => ({
      ...this.mapUserRow(r),
      activeSessionCount: asNumber(r.active_session_count, 0),
    }));
  }

  async updateUserStatus(
    userId: string,
    status: UserStatus,
  ): Promise<UserAccount | null> {
    const db = this.ctx.getDb();
    const res = db
      .prepare('UPDATE users SET status = ? WHERE id = ?')
      .run(status, userId);
    if (Number(res.changes ?? 0) === 0) {
      return null;
    }
    return this.getUserById(userId);
  }

  async deleteUserSessions(userId: string): Promise<number> {
    const db = this.ctx.getDb();
    const res = db
      .prepare('DELETE FROM user_sessions WHERE user_id = ?')
      .run(userId);
    return Number(res.changes ?? 0);
  }

  async deleteUserAndData(userId: string): Promise<boolean> {
    return this.ctx.withTransaction((db) => {
      db.prepare('DELETE FROM user_sessions WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM app_settings WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM watchlist WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM portfolio_positions WHERE user_id = ?').run(
        userId,
      );
      db.prepare('DELETE FROM custom_watch_topics WHERE user_id = ?').run(
        userId,
      );
      db.prepare('DELETE FROM alert_rules WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM alert_events WHERE user_id = ?').run(userId);
      const res = db.prepare('DELETE FROM users WHERE id = ?').run(userId);
      return Number(res.changes ?? 0) > 0;
    });
  }

  async touchUserLastLogin(userId: string): Promise<void> {
    const db = this.ctx.getDb();
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      userId,
    );
  }

  async createSession(input: {
    tokenHash: string;
    userId: string;
    expiresAt: string;
  }): Promise<void> {
    const db = this.ctx.getDb();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO user_sessions (token_hash, user_id, created_at, expires_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(token_hash) DO UPDATE SET
         user_id = excluded.user_id,
         expires_at = excluded.expires_at,
         last_seen_at = excluded.last_seen_at`,
    ).run(input.tokenHash, input.userId, now, input.expiresAt, now);
  }

  async getSessionUser(tokenHash: string): Promise<UserAccount | null> {
    const db = this.ctx.getDb();
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const row = db
      .prepare(
        `SELECT u.id, u.username, u.role, u.status, u.created_at, u.last_login_at,
                s.last_seen_at AS session_last_seen_at
         FROM user_sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ?`,
      )
      .get(tokenHash, now);
    if (!row) {
      return null;
    }
    const lastSeenRaw = asNullableString(row.session_last_seen_at);
    const lastSeenMs = lastSeenRaw ? Date.parse(lastSeenRaw) : Number.NaN;
    if (!Number.isFinite(lastSeenMs) || nowMs - lastSeenMs >= 5 * 60_000) {
      db.prepare(
        'UPDATE user_sessions SET last_seen_at = ? WHERE token_hash = ?',
      ).run(now, tokenHash);
    }
    return this.mapUserRow(row);
  }

  async deleteSession(tokenHash: string): Promise<void> {
    const db = this.ctx.getDb();
    db.prepare('DELETE FROM user_sessions WHERE token_hash = ?').run(tokenHash);
  }

  async deleteExpiredSessions(): Promise<number> {
    const db = this.ctx.getDb();
    const res = db
      .prepare('DELETE FROM user_sessions WHERE expires_at <= ?')
      .run(new Date().toISOString());
    return Number(res.changes ?? 0);
  }

  pruneActivityLogsSync(
    db: DatabaseSync,
    maxRows: number,
    retentionDays: number,
  ): number {
    const safeMaxRows = Math.max(1, Math.round(maxRows));
    const safeRetentionDays = Math.max(1, Math.round(retentionDays));
    const cutoffIso = new Date(
      Date.now() - safeRetentionDays * 86_400_000,
    ).toISOString();

    let deleted = 0;

    // 1. Age-based retention cutoff in bounded chunks
    while (true) {
      const resAge = db
        .prepare(
          `DELETE FROM activity_logs
           WHERE id IN (
             SELECT id FROM activity_logs WHERE created_at < ? LIMIT 1000
           )`,
        )
        .run(cutoffIso);
      const changes = Number(resAge.changes ?? 0);
      deleted += changes;
      if (changes < 1000) break;
    }

    // 2. O(log N) row-count cap via DESC id offset cutoff
    const cutoffRow = db
      .prepare('SELECT id FROM activity_logs ORDER BY id DESC LIMIT 1 OFFSET ?')
      .get(safeMaxRows - 1);
    if (cutoffRow && cutoffRow.id != null) {
      const cutoffId = asNumber(cutoffRow.id, 0);
      if (cutoffId > 0) {
        while (true) {
          const resCap = db
            .prepare(
              `DELETE FROM activity_logs
               WHERE id IN (
                 SELECT id FROM activity_logs WHERE id < ? LIMIT 1000
               )`,
            )
            .run(cutoffId);
          const changes = Number(resCap.changes ?? 0);
          deleted += changes;
          if (changes < 1000) break;
        }
      }
    }

    return deleted;
  }

  async recordActivityLog(entry: RecordActivityLogInput): Promise<void> {
    const db = this.ctx.getDb();
    const createdAt = entry.createdAt ?? new Date().toISOString();
    const metadataJson = serializeActivityMetadata(entry.metadata);

    db.prepare(
      `INSERT INTO activity_logs (
         created_at, event_type, user_id, username, ip, route, status_code, metadata_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      createdAt,
      entry.eventType,
      entry.userId ?? null,
      entry.username ?? null,
      entry.ip ?? null,
      entry.route ?? null,
      entry.statusCode ?? null,
      metadataJson,
    );

    this.activityLogWritesSincePrune += 1;
    if (this.activityLogWritesSincePrune >= ACTIVITY_AUTO_PRUNE_INTERVAL) {
      this.activityLogWritesSincePrune = 0;
      try {
        this.ctx.withTransaction((txDb) => {
          this.pruneActivityLogsSync(
            txDb,
            this.ctx.activityLogMaxRows,
            this.ctx.activityLogRetentionDays,
          );
        });
      } catch {
        // Non-fatal: nightly maintenance will also prune
      }
    }
  }

  async pruneActivityLogs(
    maxRows = this.ctx.activityLogMaxRows,
    retentionDays = this.ctx.activityLogRetentionDays,
  ): Promise<number> {
    return this.ctx.withTransaction((db) =>
      this.pruneActivityLogsSync(db, maxRows, retentionDays),
    );
  }

  async listActivityLogs(filters?: ListActivityLogsFilters): Promise<{
    logs: ActivityLogEntry[];
    total: number;
  }> {
    const db = this.ctx.getDb();
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];

    if (filters?.eventType && filters.eventType.trim().length > 0) {
      clauses.push('event_type = ?');
      params.push(filters.eventType.trim());
    }
    if (filters?.username && filters.username.trim().length > 0) {
      clauses.push('LOWER(COALESCE(username, \'\')) LIKE ?');
      params.push(`%${filters.username.trim().toLowerCase()}%`);
    }

    const whereClause =
      clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.max(1, Math.min(Math.round(filters?.limit ?? 50), 200));
    const offset = Math.max(0, Math.round(filters?.offset ?? 0));

    const countRow = db
      .prepare(`SELECT COUNT(*) AS total FROM activity_logs ${whereClause}`)
      .get(...params);
    const total = asNumber(countRow?.total, 0);

    const rows = db
      .prepare(
        `SELECT * FROM activity_logs ${whereClause}
         ORDER BY id DESC
         LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset);

    const logs: ActivityLogEntry[] = rows.map((r) => ({
      id: asNumber(r.id),
      createdAt: asString(r.created_at),
      eventType: asString(r.event_type),
      userId: asNullableString(r.user_id),
      username: asNullableString(r.username),
      ip: asNullableString(r.ip),
      route: asNullableString(r.route),
      statusCode: asNullableNumber(r.status_code),
      metadata: parseJson<Record<string, unknown>>(r.metadata_json, {}),
    }));

    return { logs, total };
  }

}

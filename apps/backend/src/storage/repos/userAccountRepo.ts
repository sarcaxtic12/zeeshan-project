import crypto from 'node:crypto';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import {
  normalizeUsername,
  type ActivityLogEntry,
  type AdminUserSummary,
  type SessionInfo,
  type UserAccount,
  type UserRole,
  type UserStatus,
} from '@meridian/shared';
import {
  canonicalizeUsername,
  isReservedUsername,
} from '../../utils/precis.js';
import type {
  ListActivityLogsFilters,
  RecordActivityLogInput,
} from '../../types/container.js';
import {
  DEFAULT_USER_ID,
  asNullableNumber,
  asNullableString,
  asNumber,
  asString,
  parseJson,
  type SqliteDbContext,
} from '../db.js';
import { seedUserDefaults } from '../migrations.js';

export interface CreateSessionInput {
  tokenHash: string;
  userId: string;
  expiresAt: string;
  deviceLabel?: string;
  browserLabel?: string;
  ipPrefix?: string | null;
}

export interface SessionMetaRecord {
  publicId: string;
  userId: string;
  lastReauthAt: string;
  lastActiveAt: string;
  expiresAt: string;
}

export interface AccountAuditEntry {
  id: number;
  userId: string;
  action: string;
  oldValue: string | null;
  newValue: string | null;
  ipPrefix: string | null;
  createdAt: string;
}

export type ChangeUsernameResult =
  | { ok: true; user: UserAccount; previousUsername: string }
  | {
      ok: false;
      code:
        | 'USER_NOT_FOUND'
        | 'USERNAME_TAKEN'
        | 'RESERVED_USERNAME'
        | 'RENAME_COOLDOWN';
      message: string;
      nextAllowedAt?: string;
    };

const RENAME_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000;
const QUARANTINE_TTL_MS = 90 * 24 * 60 * 60 * 1000;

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
    const cleanUsername = normalizeUsername(username).normalize('NFKC');
    const canonical =
      canonicalizeUsername(cleanUsername) ?? cleanUsername.toLowerCase();
    const role: UserRole = opts?.role ?? 'user';
    const status: UserStatus = opts?.status ?? 'pending';
    const id = `usr_${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();

    this.ctx.withTransaction((db) => {
      db.prepare(
        `INSERT INTO users (id, username, username_canonical, role, status, created_at, last_login_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, cleanUsername, canonical, role, status, now, now);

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
    const cleanUsername = normalizeUsername(username).normalize('NFKC');
    const canonical =
      canonicalizeUsername(cleanUsername) ?? cleanUsername.toLowerCase();
    const now = new Date().toISOString();

    return this.ctx.withTransaction((db) => {
      const existing = db
        .prepare(
          'SELECT * FROM users WHERE username_canonical = ? AND id != ?',
        )
        .get(canonical, DEFAULT_USER_ID);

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
        return this.mapUserRow(
          updated ?? {
            ...existing,
            role: 'admin',
            status: 'approved',
            last_login_at: now,
          },
        );
      }

      const id = `usr_${crypto.randomUUID().slice(0, 12)}`;
      db.prepare(
        `INSERT INTO users (id, username, username_canonical, role, status, created_at, last_login_at)
         VALUES (?, ?, ?, 'admin', 'approved', ?, ?)`,
      ).run(id, cleanUsername, canonical, now, now);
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
    const clean = normalizeUsername(adminUsername).normalize('NFKC');
    if (!clean) return null;
    const canonical = canonicalizeUsername(clean) ?? clean.toLowerCase();
    const db = this.ctx.getDb();
    const existing = db
      .prepare('SELECT * FROM users WHERE username_canonical = ? AND id != ?')
      .get(canonical, DEFAULT_USER_ID);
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
    const cleanUsername = normalizeUsername(username).normalize('NFKC');
    const canonical =
      canonicalizeUsername(cleanUsername) ?? cleanUsername.toLowerCase();
    const row = db
      .prepare('SELECT * FROM users WHERE username_canonical = ? AND id != ?')
      .get(canonical, DEFAULT_USER_ID);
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
      .prepare(
        "SELECT COUNT(*) AS cnt FROM users WHERE status = 'pending' AND id != ?",
      )
      .get(DEFAULT_USER_ID);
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
         WHERE u.id != ?
         GROUP BY u.id
         ORDER BY
           CASE u.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END ASC,
           u.created_at DESC`,
      )
      .all(now, DEFAULT_USER_ID);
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

  async createSession(input: CreateSessionInput): Promise<void> {
    const db = this.ctx.getDb();
    const now = new Date().toISOString();
    const publicId = crypto.randomBytes(12).toString('hex');
    const deviceLabel = (input.deviceLabel ?? 'Unknown device').slice(0, 80);
    const browserLabel = (input.browserLabel ?? 'Unknown browser').slice(0, 80);
    const ipPrefix = input.ipPrefix ?? null;

    db.prepare(
      `INSERT INTO user_sessions (
         token_hash, public_id, user_id, device_label, browser_label, ip_prefix,
         created_at, last_active_at, last_reauth_at, expires_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(token_hash) DO UPDATE SET
         user_id = excluded.user_id,
         device_label = excluded.device_label,
         browser_label = excluded.browser_label,
         ip_prefix = excluded.ip_prefix,
         expires_at = excluded.expires_at,
         last_active_at = excluded.last_active_at,
         last_reauth_at = excluded.last_reauth_at`,
    ).run(
      input.tokenHash,
      publicId,
      input.userId,
      deviceLabel,
      browserLabel,
      ipPrefix,
      now,
      now,
      now,
      input.expiresAt,
    );
  }

  async getSessionUser(tokenHash: string): Promise<UserAccount | null> {
    const db = this.ctx.getDb();
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const row = db
      .prepare(
        `SELECT u.id, u.username, u.role, u.status, u.created_at, u.last_login_at,
                s.last_active_at AS session_last_active_at
         FROM user_sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ?`,
      )
      .get(tokenHash, now);
    if (!row) {
      return null;
    }
    const lastActiveRaw = asNullableString(row.session_last_active_at);
    const lastActiveMs = lastActiveRaw ? Date.parse(lastActiveRaw) : Number.NaN;
    if (!Number.isFinite(lastActiveMs) || nowMs - lastActiveMs >= 5 * 60_000) {
      db.prepare(
        'UPDATE user_sessions SET last_active_at = ? WHERE token_hash = ?',
      ).run(now, tokenHash);
    }
    return this.mapUserRow(row);
  }

  async getSessionMeta(tokenHash: string): Promise<SessionMetaRecord | null> {
    const db = this.ctx.getDb();
    const now = new Date().toISOString();
    const row = db
      .prepare(
        `SELECT public_id, user_id, last_reauth_at, last_active_at, expires_at
         FROM user_sessions
         WHERE token_hash = ? AND expires_at > ?`,
      )
      .get(tokenHash, now);
    if (!row) return null;
    return {
      publicId: asString(row.public_id),
      userId: asString(row.user_id),
      lastReauthAt: asString(row.last_reauth_at),
      lastActiveAt: asString(row.last_active_at),
      expiresAt: asString(row.expires_at),
    };
  }

  async touchSessionReauth(tokenHash: string): Promise<string | null> {
    const db = this.ctx.getDb();
    const now = new Date().toISOString();
    const res = db
      .prepare(
        'UPDATE user_sessions SET last_reauth_at = ? WHERE token_hash = ? AND expires_at > ?',
      )
      .run(now, tokenHash, now);
    return Number(res.changes ?? 0) > 0 ? now : null;
  }

  async listUserSessions(
    userId: string,
    currentTokenHash: string | null,
  ): Promise<SessionInfo[]> {
    const db = this.ctx.getDb();
    const now = new Date().toISOString();
    const rows = db
      .prepare(
        `SELECT token_hash, public_id, device_label, browser_label, ip_prefix,
                created_at, last_active_at, expires_at
         FROM user_sessions
         WHERE user_id = ? AND expires_at > ?
         ORDER BY last_active_at DESC, created_at DESC`,
      )
      .all(userId, now);
    return rows.map((r) => ({
      publicId: asString(r.public_id),
      isCurrent:
        currentTokenHash !== null && asString(r.token_hash) === currentTokenHash,
      deviceLabel: asString(r.device_label, 'Unknown device'),
      browserLabel: asString(r.browser_label, 'Unknown browser'),
      ipPrefix: asNullableString(r.ip_prefix),
      createdAt: asString(r.created_at),
      lastActiveAt: asString(r.last_active_at),
      expiresAt: asString(r.expires_at),
    }));
  }

  async revokeSessionByPublicId(
    userId: string,
    publicId: string,
  ): Promise<{ revoked: boolean; tokenHash: string | null }> {
    return this.ctx.withTransaction((db) => {
      const row = db
        .prepare(
          'SELECT token_hash FROM user_sessions WHERE user_id = ? AND public_id = ?',
        )
        .get(userId, publicId);
      if (!row) {
        return { revoked: false, tokenHash: null };
      }
      const tokenHash = asString(row.token_hash);
      db.prepare(
        'DELETE FROM user_sessions WHERE user_id = ? AND public_id = ?',
      ).run(userId, publicId);
      return { revoked: true, tokenHash };
    });
  }

  async revokeOtherSessions(
    userId: string,
    keepTokenHash: string,
  ): Promise<{ count: number; revokedTokenHashes: string[] }> {
    return this.ctx.withTransaction((db) => {
      const rows = db
        .prepare(
          'SELECT token_hash FROM user_sessions WHERE user_id = ? AND token_hash != ?',
        )
        .all(userId, keepTokenHash);
      const revokedTokenHashes = rows.map((r) => asString(r.token_hash));
      if (revokedTokenHashes.length === 0) {
        return { count: 0, revokedTokenHashes: [] };
      }
      db.prepare(
        'DELETE FROM user_sessions WHERE user_id = ? AND token_hash != ?',
      ).run(userId, keepTokenHash);
      return { count: revokedTokenHashes.length, revokedTokenHashes };
    });
  }

  async isUsernameReservedOrQuarantined(
    canonical: string,
    nowIso = new Date().toISOString(),
  ): Promise<{ blocked: boolean; reason?: string }> {
    if (isReservedUsername(canonical)) {
      return { blocked: true, reason: 'system_reserved' };
    }
    const db = this.ctx.getDb();
    const row = db
      .prepare(
        `SELECT reason, expires_at FROM reserved_usernames WHERE username_canonical = ?`,
      )
      .get(canonical);
    if (!row) {
      return { blocked: false };
    }
    const expiresAt = asNullableString(row.expires_at);
    if (expiresAt && expiresAt <= nowIso) {
      return { blocked: false };
    }
    return { blocked: true, reason: asString(row.reason, 'system_reserved') };
  }

  async changeUsername(input: {
    userId: string;
    newDisplay: string;
    newCanonical: string;
    ipPrefix: string | null;
    now?: Date;
  }): Promise<ChangeUsernameResult> {
    const nowDate = input.now ?? new Date();
    const nowIso = nowDate.toISOString();

    return this.ctx.withTransaction((db) => {
      const existing = db
        .prepare('SELECT * FROM users WHERE id = ? AND id != ?')
        .get(input.userId, DEFAULT_USER_ID);
      if (!existing) {
        return {
          ok: false,
          code: 'USER_NOT_FOUND',
          message: 'Account not found.',
        };
      }

      const oldUsername = asString(existing.username);
      const oldCanonical = asString(existing.username_canonical);

      // 30-day rename cooldown (unless only changing display casing of the same canonical handle)
      const lastChangedRaw = asNullableString(existing.username_changed_at);
      if (lastChangedRaw && oldCanonical !== input.newCanonical) {
        const lastChangedMs = Date.parse(lastChangedRaw);
        if (
          Number.isFinite(lastChangedMs) &&
          nowDate.getTime() - lastChangedMs < RENAME_COOLDOWN_MS
        ) {
          const nextAllowedAt = new Date(
            lastChangedMs + RENAME_COOLDOWN_MS,
          ).toISOString();
          return {
            ok: false,
            code: 'RENAME_COOLDOWN',
            message: 'Usernames can only be changed once every 30 days.',
            nextAllowedAt,
          };
        }
      }

      if (oldCanonical !== input.newCanonical) {
        if (isReservedUsername(input.newCanonical)) {
          return {
            ok: false,
            code: 'RESERVED_USERNAME',
            message: 'That username is reserved and cannot be used.',
          };
        }

        const reservedRow = db
          .prepare(
            'SELECT reason, expires_at FROM reserved_usernames WHERE username_canonical = ?',
          )
          .get(input.newCanonical);
        if (reservedRow) {
          const expiresAt = asNullableString(reservedRow.expires_at);
          if (!expiresAt || expiresAt > nowIso) {
            return {
              ok: false,
              code: 'RESERVED_USERNAME',
              message:
                'That username is reserved or currently quarantined and cannot be claimed.',
            };
          }
        }

        const collision = db
          .prepare(
            'SELECT id FROM users WHERE username_canonical = ? AND id != ?',
          )
          .get(input.newCanonical, input.userId);
        if (collision) {
          return {
            ok: false,
            code: 'USERNAME_TAKEN',
            message: 'That username is already taken.',
          };
        }

        // Quarantine prior handle for 90 days
        const quarantineExpires = new Date(
          nowDate.getTime() + QUARANTINE_TTL_MS,
        ).toISOString();
        db.prepare(
          `INSERT INTO reserved_usernames (
             username_canonical, reason, previous_user_id, expires_at, created_at
           ) VALUES (?, 'prior_username_quarantine', ?, ?, ?)
           ON CONFLICT(username_canonical) DO UPDATE SET
             reason = 'prior_username_quarantine',
             previous_user_id = excluded.previous_user_id,
             expires_at = excluded.expires_at,
             created_at = excluded.created_at`,
        ).run(oldCanonical, input.userId, quarantineExpires, nowIso);
      }

      db.prepare(
        `UPDATE users
         SET username = ?, username_canonical = ?, username_changed_at = ?
         WHERE id = ?`,
      ).run(input.newDisplay, input.newCanonical, nowIso, input.userId);

      db.prepare(
        `INSERT INTO account_audit_log (
           user_id, action, old_value, new_value, ip_prefix, created_at
         ) VALUES (?, 'username_changed', ?, ?, ?, ?)`,
      ).run(input.userId, oldUsername, input.newDisplay, input.ipPrefix, nowIso);

      const updated = db
        .prepare('SELECT * FROM users WHERE id = ?')
        .get(input.userId);
      return {
        ok: true,
        user: this.mapUserRow(updated ?? existing),
        previousUsername: oldUsername,
      };
    });
  }

  async deleteUserSelfService(
    userId: string,
    ipPrefix: string | null,
  ): Promise<{ deleted: boolean; username: string | null }> {
    if (userId === DEFAULT_USER_ID) {
      return { deleted: false, username: null };
    }
    const result = this.ctx.withTransaction((db) => {
      const existing = db
        .prepare('SELECT username FROM users WHERE id = ?')
        .get(userId);
      if (!existing) {
        return { deleted: false, username: null };
      }
      const username = asString(existing.username);
      const nowIso = new Date().toISOString();

      db.prepare(
        `INSERT INTO account_audit_log (
           user_id, action, old_value, new_value, ip_prefix, created_at
         ) VALUES (?, 'account_deleted', ?, NULL, ?, ?)`,
      ).run(userId, username, ipPrefix, nowIso);

      // Relies on ON DELETE CASCADE across user_sessions, app_settings, watchlist,
      // portfolio_positions, custom_watch_topics, alert_rules, alert_events
      const res = db.prepare('DELETE FROM users WHERE id = ?').run(userId);
      return { deleted: Number(res.changes ?? 0) > 0, username };
    });

    if (result.deleted) {
      const db = this.ctx.getDb();
      const fkViolations = db.prepare('PRAGMA foreign_key_check').all();
      if (fkViolations.length > 0) {
        throw new Error(
          `FATAL: foreign_key_check failed after account delete (${fkViolations.length} violations)`,
        );
      }
    }
    return result;
  }

  async listAccountAuditLogs(userId: string): Promise<AccountAuditEntry[]> {
    const db = this.ctx.getDb();
    const rows = db
      .prepare(
        `SELECT id, user_id, action, old_value, new_value, ip_prefix, created_at
         FROM account_audit_log
         WHERE user_id = ?
         ORDER BY id DESC
         LIMIT 100`,
      )
      .all(userId);
    return rows.map((r) => ({
      id: asNumber(r.id),
      userId: asString(r.user_id),
      action: asString(r.action),
      oldValue: asNullableString(r.old_value),
      newValue: asNullableString(r.new_value),
      ipPrefix: asNullableString(r.ip_prefix),
      createdAt: asString(r.created_at),
    }));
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

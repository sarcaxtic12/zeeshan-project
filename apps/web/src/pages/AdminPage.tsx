import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Activity,
  Ban,
  CheckCircle2,
  LogOut,
  RefreshCw,
  Search,
  Server,
  Shield,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  ActivityEventType,
  ActivityLogEntry,
  AdminUserSummary,
  UserStatus,
} from '@meridian/shared';
import {
  GlassBadge,
  GlassButton,
  GlassSegmentedPill,
  GlassVessel,
  type GlassBadgeTone,
} from '../components/glass';
import { useAuth } from '../hooks/useAuth';
import { EmptyState } from '../design-system';
import { AdminServerHealthTab } from '../components/admin/AdminServerHealthTab';
import {
  approveAdminUser,
  deleteAdminUser,
  forceLogoutAdminUser,
  getAdminActivityLogs,
  getAdminUsers,
  suspendAdminUser,
} from '../lib/api';
import {
  formatDateShort,
  formatLocalTimeShort,
  formatRelativeSeconds,
} from '../lib/format';

type AdminTab = 'users' | 'server' | 'logs';
type UserFilter = 'all' | UserStatus;

const EVENT_TYPE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'ALL', label: 'All Events' },
  { value: 'register', label: 'Register' },
  { value: 'register_rejected', label: 'Register Rejected' },
  { value: 'login', label: 'Login' },
  { value: 'login_rejected', label: 'Login Rejected' },
  { value: 'logout', label: 'Logout' },
  { value: 'account_deleted', label: 'Account Deleted' },
  { value: 'unlock_success', label: 'Unlock Success' },
  { value: 'unlock_rejected', label: 'Unlock Rejected' },
  { value: 'access_blocked', label: 'Access Blocked' },
  { value: 'admin_approve', label: 'Admin Approve' },
  { value: 'admin_suspend', label: 'Admin Suspend' },
  { value: 'admin_force_logout', label: 'Admin Force Logout' },
  { value: 'admin_delete_user', label: 'Admin Delete User' },
  { value: 'admin_fan_speed', label: 'Admin Fan Speed' },
  { value: 'admin_service_restart', label: 'Admin Service Restart' },
  { value: 'admin_system_reboot', label: 'Admin System Reboot' },
  { value: 'admin_system_shutdown', label: 'Admin System Shutdown' },
  { value: 'admin_backup', label: 'Admin Backup' },
  { value: 'portfolio_mutation', label: 'Portfolio Mutation' },
  { value: 'watchlist_mutation', label: 'Watchlist Mutation' },
  { value: 'settings_mutation', label: 'Settings Mutation' },
  { value: 'alert_mutation', label: 'Alert Mutation' },
];

function toneForUserStatus(status: UserStatus): GlassBadgeTone {
  if (status === 'approved') return 'gain';
  if (status === 'pending') return 'warn';
  return 'loss';
}

function toneForEventType(eventType: ActivityEventType | string): GlassBadgeTone {
  if (
    eventType === 'admin_approve' ||
    eventType === 'login' ||
    eventType === 'unlock_success'
  ) {
    return 'gain';
  }
  if (
    eventType === 'login_rejected' ||
    eventType === 'unlock_rejected' ||
    eventType === 'register_rejected' ||
    eventType === 'access_blocked' ||
    eventType === 'admin_suspend' ||
    eventType === 'admin_delete_user' ||
    eventType === 'account_deleted'
  ) {
    return 'loss';
  }
  if (eventType === 'register' || eventType === 'admin_force_logout') {
    return 'warn';
  }
  if (eventType.endsWith('_mutation')) {
    return 'accent';
  }
  return 'neutral';
}

function formatMetadataSummary(metadata: Record<string, unknown>): string {
  const entries = Object.entries(metadata ?? {});
  if (entries.length === 0) return '';
  return entries
    .map(([key, value]) => {
      const rendered =
        typeof value === 'string'
          ? value
          : typeof value === 'number' || typeof value === 'boolean'
            ? String(value)
            : JSON.stringify(value);
      return `${key}: ${rendered}`;
    })
    .join(' · ');
}

function humanizeEventType(eventType: string): string {
  const match = EVENT_TYPE_OPTIONS.find((opt) => opt.value === eventType);
  if (match) return match.label;
  return eventType.replace(/_/g, ' ');
}

export interface AdminPageProps {
  embedded?: boolean;
}

export const AdminPage: React.FC<AdminPageProps> = ({ embedded = false }) => {
  const { user: currentUser } = useAuth();

  const [activeTab, setActiveTab] = useState<AdminTab>('users');
  const [statusFilter, setStatusFilter] = useState<UserFilter>('all');

  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [maxPendingUsers, setMaxPendingUsers] = useState(25);
  const [usersLoading, setUsersLoading] = useState(false);

  const [logs, setLogs] = useState<ActivityLogEntry[]>([]);
  const [logsTotal, setLogsTotal] = useState(0);
  const [retentionDays, setRetentionDays] = useState(30);
  const [maxRows, setMaxRows] = useState(5000);
  const [logsLoading, setLogsLoading] = useState(false);
  const [eventFilter, setEventFilter] = useState<string>('ALL');
  const [usernameInput, setUsernameInput] = useState('');
  const [appliedUsername, setAppliedUsername] = useState('');

  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const logsScrollRef = useRef<HTMLDivElement>(null);

  const shouldVirtualizeLogs = logs.length > 30;
  const logVirtualizer = useVirtualizer({
    count: shouldVirtualizeLogs ? logs.length : 0,
    getScrollElement: () => logsScrollRef.current,
    estimateSize: () => 84,
    overscan: 6,
    initialRect: { width: 800, height: 600 },
  });

  const loadUsers = useCallback(async () => {
    setUsersLoading(true);
    setErrorMessage(null);
    try {
      const res = await getAdminUsers();
      setUsers(Array.isArray(res?.users) ? res.users : []);
      setPendingCount(
        typeof res?.pendingCount === 'number' ? res.pendingCount : 0,
      );
      setMaxPendingUsers(
        typeof res?.maxPendingUsers === 'number' ? res.maxPendingUsers : 25,
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to load users',
      );
    } finally {
      setUsersLoading(false);
    }
  }, []);

  const loadLogs = useCallback(
    async (opts?: { eventType?: string; username?: string }) => {
      setLogsLoading(true);
      setErrorMessage(null);
      try {
        const res = await getAdminActivityLogs({
          eventType: opts?.eventType ?? eventFilter,
          username: opts?.username ?? appliedUsername,
          limit: 100,
        });
        setLogs(Array.isArray(res?.logs) ? res.logs : []);
        setLogsTotal(typeof res?.total === 'number' ? res.total : 0);
        if (typeof res?.retentionDays === 'number') {
          setRetentionDays(res.retentionDays);
        }
        if (typeof res?.maxRows === 'number') {
          setMaxRows(res.maxRows);
        }
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Failed to load activity logs',
        );
      } finally {
        setLogsLoading(false);
      }
    },
    [eventFilter, appliedUsername],
  );

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  useEffect(() => {
    if (activeTab === 'logs') {
      void loadLogs();
    }
  }, [activeTab, loadLogs]);

  const stats = useMemo(() => {
    const approved = users.filter((u) => u.status === 'approved').length;
    const suspended = users.filter((u) => u.status === 'suspended').length;
    const pending =
      pendingCount || users.filter((u) => u.status === 'pending').length;
    const activeSessions = users.reduce(
      (sum, u) => sum + (u.activeSessionCount || 0),
      0,
    );
    return {
      total: users.length,
      pending,
      approved,
      suspended,
      activeSessions,
    };
  }, [users, pendingCount]);

  const filteredUsers = useMemo(() => {
    if (statusFilter === 'all') return users;
    return users.filter((u) => u.status === statusFilter);
  }, [users, statusFilter]);

  const handleApprove = async (target: AdminUserSummary) => {
    setBusyUserId(target.id);
    setNotice(null);
    setErrorMessage(null);
    try {
      await approveAdminUser(target.id);
      setNotice(`Approved @${target.username}.`);
      await loadUsers();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to approve user',
      );
    } finally {
      setBusyUserId(null);
    }
  };

  const handleSuspend = async (target: AdminUserSummary) => {
    setBusyUserId(target.id);
    setNotice(null);
    setErrorMessage(null);
    try {
      const res = await suspendAdminUser(target.id);
      setNotice(
        `Suspended @${target.username} (${res.revokedSessions} session${res.revokedSessions === 1 ? '' : 's'} revoked).`,
      );
      await loadUsers();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to suspend user',
      );
    } finally {
      setBusyUserId(null);
    }
  };

  const handleForceLogout = async (target: AdminUserSummary) => {
    setBusyUserId(target.id);
    setNotice(null);
    setErrorMessage(null);
    try {
      const res = await forceLogoutAdminUser(target.id);
      setNotice(
        `Forced logout for @${target.username} (${res.revokedSessions} session${res.revokedSessions === 1 ? '' : 's'} revoked).`,
      );
      await loadUsers();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to revoke user sessions',
      );
    } finally {
      setBusyUserId(null);
    }
  };

  const handleDelete = async (target: AdminUserSummary) => {
    setBusyUserId(target.id);
    setNotice(null);
    setErrorMessage(null);
    try {
      await deleteAdminUser(target.id);
      setConfirmDeleteId(null);
      setNotice(`Deleted @${target.username} and all user-scoped data.`);
      await loadUsers();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to delete user',
      );
    } finally {
      setBusyUserId(null);
    }
  };

  const handleLogFilterSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (usernameInput === appliedUsername) {
      void loadLogs({ eventType: eventFilter, username: appliedUsername });
    } else {
      setAppliedUsername(usernameInput);
    }
  };

  const renderLogRow = (entry: ActivityLogEntry) => {
    const metaText = formatMetadataSummary(entry.metadata);
    return (
      <div
        key={entry.id}
        data-testid={`activity-log-row-${entry.id}`}
        className="flex flex-col gap-1.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3.5 py-2.5 text-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <GlassBadge size="xs" tone={toneForEventType(entry.eventType)}>
              {humanizeEventType(entry.eventType)}
            </GlassBadge>
            {entry.username && (
              <span className="font-semibold text-[var(--text-primary)]">
                @{entry.username}
              </span>
            )}
            {entry.route && (
              <span className="font-mono text-xs text-[var(--text-secondary)]">
                {entry.route}
              </span>
            )}
            {entry.statusCode !== null && (
              <GlassBadge
                size="xs"
                tone={
                  entry.statusCode >= 400
                    ? 'loss'
                    : entry.statusCode >= 300
                      ? 'warn'
                      : 'neutral'
                }
              >
                {entry.statusCode}
              </GlassBadge>
            )}
          </div>

          <div className="flex items-center gap-2 font-mono text-xs text-[var(--text-muted)]">
            {entry.ip && <span>{entry.ip}</span>}
            <span>
              {formatDateShort(entry.createdAt)}{' '}
              {formatLocalTimeShort(entry.createdAt)}
            </span>
          </div>
        </div>

        {metaText && (
          <div className="truncate font-mono text-xs text-[var(--text-secondary)]">
            {metaText}
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      data-testid="admin-page"
      className={embedded ? 'space-y-6' : 'mx-auto max-w-5xl space-y-6'}
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Shield
              className="h-5 w-5 text-[var(--accent)]"
              aria-hidden="true"
            />
            {embedded ? (
              <h2 className="text-xl font-semibold tracking-tight text-[var(--text-primary)] sm:text-2xl">
                Admin Console
              </h2>
            ) : (
              <h1 className="text-xl font-semibold tracking-tight text-[var(--text-primary)] sm:text-2xl">
                Admin Console
              </h1>
            )}
          </div>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            Approve accounts, manage active sessions, and review recent sign-in
            activity
          </p>
        </div>

        <GlassButton
          size="sm"
          variant="subtle"
          leftIcon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
          onClick={() => {
            if (activeTab === 'users') {
              void loadUsers();
            } else {
              void loadLogs();
            }
          }}
        >
          Refresh
        </GlassButton>
      </div>

      {/* Summary Stat Pills */}
      <div
        data-testid="admin-stat-pills"
        className="grid grid-cols-2 gap-3 sm:grid-cols-4"
      >
        <div className="flex items-center justify-between rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5">
          <span className="text-xs font-medium text-[var(--text-secondary)]">
            Total Users
          </span>
          <span
            data-testid="stat-total-users"
            className="tabular-nums font-mono text-sm font-bold text-[var(--text-primary)]"
          >
            {stats.total}
          </span>
        </div>

        <div className="flex items-center justify-between rounded-full border border-[var(--warn-border)] bg-[var(--warn-soft)] px-4 py-2.5">
          <span className="text-xs font-medium text-[var(--warn-text)]">
            Pending
          </span>
          <span
            data-testid="stat-pending-users"
            className="tabular-nums font-mono text-sm font-bold text-[var(--warn-text)]"
          >
            {stats.pending} / {maxPendingUsers}
          </span>
        </div>

        <div className="flex items-center justify-between rounded-full border border-[var(--gain-border)] bg-[var(--gain-soft)] px-4 py-2.5">
          <span className="text-xs font-medium text-[var(--gain-text)]">
            Approved
          </span>
          <span
            data-testid="stat-approved-users"
            className="tabular-nums font-mono text-sm font-bold text-[var(--gain-text)]"
          >
            {stats.approved}
          </span>
        </div>

        <div className="flex items-center justify-between rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5">
          <span className="text-xs font-medium text-[var(--text-secondary)]">
            Active Sessions
          </span>
          <span
            data-testid="stat-active-sessions"
            className="tabular-nums font-mono text-sm font-bold text-[var(--accent)]"
          >
            {stats.activeSessions}
          </span>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <GlassSegmentedPill<AdminTab>
          ariaLabel="Admin console sections"
          value={activeTab}
          onChange={setActiveTab}
          options={[
            {
              value: 'users',
              label: 'Users',
              icon: <Users className="h-3.5 w-3.5" aria-hidden="true" />,
              count: stats.total,
            },
            {
              value: 'server',
              label: 'Server Health',
              icon: <Server className="h-3.5 w-3.5" aria-hidden="true" />,
            },
            {
              value: 'logs',
              label: 'Activity Logs',
              icon: <Activity className="h-3.5 w-3.5" aria-hidden="true" />,
              count: logsTotal || undefined,
            },
          ]}
        />

        {activeTab === 'logs' && (
          <GlassBadge size="sm" tone="neutral" data-testid="retention-badge">
            Max {maxRows.toLocaleString()} rows · {retentionDays}d
          </GlassBadge>
        )}
      </div>

      {notice && (
        <div
          role="status"
          className="rounded-2xl border border-[var(--gain-border)] bg-[var(--gain-soft)] px-4 py-2.5 text-xs font-medium text-[var(--gain-text)]"
        >
          {notice}
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="rounded-2xl border border-[var(--loss-border)] bg-[var(--loss-soft)] px-4 py-2.5 text-xs font-medium text-[var(--loss-text)]"
        >
          {errorMessage}
        </div>
      )}

      {/* Server Health Tab */}
      {activeTab === 'server' && <AdminServerHealthTab />}

      {/* Users Tab */}
      {activeTab === 'users' && (
        <GlassVessel
          padding="md"
          header={
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Users
                  className="h-4 w-4 text-[var(--accent)]"
                  aria-hidden="true"
                />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                  Accounts &amp; Waitlist
                </h2>
              </div>

              <GlassSegmentedPill<UserFilter>
                size="sm"
                ariaLabel="Filter users by status"
                value={statusFilter}
                onChange={setStatusFilter}
                options={[
                  { value: 'all', label: 'All', count: stats.total },
                  { value: 'pending', label: 'Pending', count: stats.pending },
                  {
                    value: 'approved',
                    label: 'Approved',
                    count: stats.approved,
                  },
                  {
                    value: 'suspended',
                    label: 'Suspended',
                    count: stats.suspended,
                  },
                ]}
              />
            </div>
          }
        >
          {usersLoading && users.length === 0 ? (
            <p className="py-6 text-center text-xs text-[var(--text-secondary)]">
              Loading users…
            </p>
          ) : filteredUsers.length === 0 ? (
            <p className="py-6 text-center text-xs text-[var(--text-secondary)]">
              No users match the selected filter.
            </p>
          ) : (
            <div className="space-y-2.5">
              {filteredUsers.map((entry) => {
                const isSelf = currentUser?.id === entry.id;
                const isBusy = busyUserId === entry.id;
                const confirmingDelete = confirmDeleteId === entry.id;

                return (
                  <div
                    key={entry.id}
                    data-testid={`admin-user-row-${entry.username}`}
                    className="flex flex-col gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
                          @{entry.username}
                        </span>
                        <GlassBadge
                          size="xs"
                          tone={entry.role === 'admin' ? 'accent' : 'neutral'}
                        >
                          {entry.role}
                        </GlassBadge>
                        <GlassBadge
                          size="xs"
                          tone={toneForUserStatus(entry.status)}
                          dot
                        >
                          {entry.status}
                        </GlassBadge>
                        {isSelf && (
                          <GlassBadge size="xs" tone="neutral">
                            You
                          </GlassBadge>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-[var(--text-secondary)]">
                        <span>Created {formatDateShort(entry.createdAt)}</span>
                        <span>
                          Last login {formatRelativeSeconds(entry.lastLoginAt)}
                        </span>
                        <span className="tabular-nums">
                          {entry.activeSessionCount} active session
                          {entry.activeSessionCount === 1 ? '' : 's'}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {entry.status !== 'approved' && (
                        <GlassButton
                          size="xs"
                          variant="gain"
                          disabled={isBusy}
                          leftIcon={
                            <CheckCircle2
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                          }
                          onClick={() => void handleApprove(entry)}
                        >
                          Approve
                        </GlassButton>
                      )}

                      {entry.status !== 'suspended' && (
                        <GlassButton
                          size="xs"
                          variant="warn"
                          disabled={isSelf || isBusy}
                          title={
                            isSelf
                              ? 'You cannot suspend your own admin account'
                              : `Suspend @${entry.username}`
                          }
                          leftIcon={
                            <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                          }
                          onClick={() => void handleSuspend(entry)}
                        >
                          Suspend
                        </GlassButton>
                      )}

                      <GlassButton
                        size="xs"
                        variant="subtle"
                        disabled={isSelf || entry.activeSessionCount === 0 || isBusy}
                        title={
                          isSelf
                            ? 'Use Log Out in the header to sign out your own session'
                            : entry.activeSessionCount === 0
                              ? `No active sessions for @${entry.username}`
                              : `Revoke active sessions for @${entry.username}`
                        }
                        leftIcon={
                          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                        }
                        onClick={() => void handleForceLogout(entry)}
                      >
                        Force Logout
                      </GlassButton>

                      {confirmingDelete ? (
                        <div className="inline-flex items-center gap-1.5">
                          <GlassButton
                            size="xs"
                            variant="loss"
                            disabled={isSelf || isBusy}
                            onClick={() => void handleDelete(entry)}
                          >
                            Confirm Delete
                          </GlassButton>
                          <GlassButton
                            size="xs"
                            variant="ghost"
                            disabled={isBusy}
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            Cancel
                          </GlassButton>
                        </div>
                      ) : (
                        <GlassButton
                          size="xs"
                          variant="loss"
                          disabled={isSelf || isBusy}
                          title={
                            isSelf
                              ? 'You cannot delete your own admin account'
                              : `Delete @${entry.username}`
                          }
                          leftIcon={
                            <Trash2
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                          }
                          onClick={() => setConfirmDeleteId(entry.id)}
                        >
                          Delete
                        </GlassButton>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </GlassVessel>
      )}

      {/* Activity Logs Tab */}
      {activeTab === 'logs' && (
        <GlassVessel
          padding="md"
          header={
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Activity
                  className="h-4 w-4 text-[var(--accent)]"
                  aria-hidden="true"
                />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                  Activity Log Stream ({logsTotal})
                </h2>
              </div>

              <form
                onSubmit={handleLogFilterSubmit}
                className="flex flex-wrap items-center gap-2"
              >
                <select
                  aria-label="Filter by event type"
                  value={eventFilter}
                  onChange={(e) => setEventFilter(e.target.value)}
                  className="meridian-select h-10 rounded-full border border-[var(--border-outline)] bg-[var(--surface-input)] px-3 text-base md:text-xs"
                >
                  {EVENT_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>

                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    aria-label="Filter logs by username"
                    placeholder="Filter @username"
                    value={usernameInput}
                    onChange={(e) => setUsernameInput(e.target.value)}
                    className="h-10 w-44 rounded-full border border-[var(--border-outline)] bg-[var(--surface-input)] pl-8 pr-3 text-base md:text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>

                <GlassButton type="submit" size="xs" variant="primary">
                  Apply
                </GlassButton>
              </form>
            </div>
          }
        >
          {logsLoading && logs.length === 0 ? (
            <p className="py-6 text-center text-xs text-[var(--text-secondary)]">
              Loading activity logs…
            </p>
          ) : logs.length === 0 ? (
            <EmptyState
              title="No matching activity logs"
              description="Try clearing the event or username filter."
              actionLabel="Clear Filters"
              onAction={() => {
                setUsernameInput('');
                if (eventFilter === 'ALL' && appliedUsername === '') {
                  void loadLogs({ eventType: 'ALL', username: '' });
                } else {
                  setEventFilter('ALL');
                  setAppliedUsername('');
                }
              }}
            />
          ) : shouldVirtualizeLogs ? (
            <div
              ref={logsScrollRef}
              className="max-h-[600px] overflow-y-auto pr-1"
            >
              <div
                className="relative w-full"
                style={{ height: `${logVirtualizer.getTotalSize()}px` }}
              >
                {logVirtualizer.getVirtualItems().map((virtualRow) => {
                  const entry = logs[virtualRow.index];
                  if (!entry) return null;
                  return (
                    <div
                      key={entry.id}
                      data-index={virtualRow.index}
                      ref={logVirtualizer.measureElement}
                      className="pb-2"
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        width: '100%',
                        transform: `translateY(${virtualRow.start}px)`,
                      }}
                    >
                      {renderLogRow(entry)}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="space-y-2">{logs.map(renderLogRow)}</div>
          )}
        </GlassVessel>
      )}
    </div>
  );
};

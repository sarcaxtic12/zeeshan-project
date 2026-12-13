import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  KeyRound,
  Laptop,
  LogOut,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Upload,
  User,
} from 'lucide-react';
import {
  isValidUsername,
  normalizeUsername,
  type AccountExportV1,
  type AccountImportSummary,
  type SessionInfo,
} from '@meridian/shared';
import {
  AppPillButton,
  AppStatusBadge,
  FlatDataCard,
  InlineError,
  SurfaceTile,
  cn,
  showSnackbar,
  uxDensityStack,
  uxFocusRing,
  uxRadius,
} from '../../design-system';
import { useAuth } from '../../hooks/useAuth';
import {
  ApiError,
  changeUsername,
  exportAccountCsv,
  exportAccountJson,
  getSessions,
  importAccountData,
  reauthSession,
  revokeOtherSessions,
  revokeSession,
} from '../../lib/api';

export interface SettingsAccountSectionProps {
  versionBadge?: React.ReactNode;
}

type PendingSessionAction =
  | { kind: 'single'; publicId: string }
  | { kind: 'others' };

function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatDateOnly(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function triggerFileDownload(
  filename: string,
  content: string,
  mimeType: string,
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export const SettingsAccountSection: React.FC<SettingsAccountSectionProps> = ({
  versionBadge,
}) => {
  const {
    user,
    isSubmitting: authSubmitting,
    error: authError,
    logout,
    deleteAccount,
    setAuthenticatedUser,
  } = useAuth();

  // --- Profile & Username Change (AC-03) ---
  const [nextUsername, setNextUsername] = useState(user?.username ?? '');
  const [renaming, setRenaming] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [renameCooldownUntil, setRenameCooldownUntil] = useState<string | null>(
    null,
  );

  useEffect(() => {
    if (user?.username) {
      setNextUsername(user.username);
    }
  }, [user?.username]);

  // --- Active Sessions (AC-05) ---
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [revokingOthers, setRevokingOthers] = useState(false);
  const [pendingSessionAction, setPendingSessionAction] =
    useState<PendingSessionAction | null>(null);
  const [stepUpAdminSecret, setStepUpAdminSecret] = useState('');
  const [stepUpSubmitting, setStepUpSubmitting] = useState(false);
  const [stepUpError, setStepUpError] = useState<string | null>(null);

  // --- Export & Import Data (AC-09) ---
  const [exportingJson, setExportingJson] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [importPayload, setImportPayload] = useState<AccountExportV1 | null>(
    null,
  );
  const [importFileName, setImportFileName] = useState<string | null>(null);
  const [importPreview, setImportPreview] =
    useState<AccountImportSummary | null>(null);
  const [importLoading, setImportLoading] = useState(false);
  const [importConfirming, setImportConfirming] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // --- Self-Service Delete Account (AC-08) ---
  const [deleteExpanded, setDeleteExpanded] = useState(false);
  const [deleteReauthed, setDeleteReauthed] = useState(false);
  const [deleteReauthLoading, setDeleteReauthLoading] = useState(false);
  const [deleteReauthError, setDeleteReauthError] = useState<string | null>(
    null,
  );
  const [confirmDeleteInput, setConfirmDeleteInput] = useState('');

  const loadSessions = useCallback(async () => {
    if (!user) return;
    setSessionsLoading(true);
    setSessionsError(null);
    try {
      const res = await getSessions();
      setSessions(Array.isArray(res.sessions) ? res.sessions : []);
    } catch (err) {
      setSessionsError(
        err instanceof Error ? err.message : 'Unable to load active sessions.',
      );
    } finally {
      setSessionsLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || renaming) return;
    const normalized = normalizeUsername(nextUsername);
    if (!isValidUsername(normalized)) {
      setRenameError(
        'Username must be 2–32 characters (letters, numbers, ".", "_", or "-").',
      );
      return;
    }
    if (normalized === user.username) {
      setRenameError('Enter a different username to update your handle.');
      return;
    }

    setRenaming(true);
    setRenameError(null);
    setRenameCooldownUntil(null);
    try {
      const res = await changeUsername(normalized);
      setAuthenticatedUser(res.user);
      setNextUsername(res.user.username);
      showSnackbar({
        tone: 'gain',
        message: `Username updated — you are now signed in as @${res.user.username}.`,
      });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'RENAME_COOLDOWN') {
        const details = err.details as
          | { nextAllowedAt?: string }
          | undefined;
        const formatted = formatDateOnly(details?.nextAllowedAt);
        setRenameCooldownUntil(formatted);
        setRenameError(
          formatted
            ? `Usernames can be changed once every 30 days. Next change available on ${formatted}.`
            : err.message,
        );
      } else {
        setRenameError(
          err instanceof Error ? err.message : 'Unable to update username.',
        );
      }
    } finally {
      setRenaming(false);
    }
  };

  const executeRevokeSingle = useCallback(
    async (publicId: string) => {
      setRevokingId(publicId);
      setSessionsError(null);
      try {
        await revokeSession(publicId);
        setSessions((prev) => prev.filter((s) => s.publicId !== publicId));
        setPendingSessionAction(null);
        showSnackbar({
          tone: 'gain',
          message: 'Session revoked — that device has been signed out.',
        });
      } catch (err) {
        if (
          err instanceof ApiError &&
          err.status === 403 &&
          err.code === 'STEP_UP_REQUIRED'
        ) {
          setPendingSessionAction({ kind: 'single', publicId });
          setStepUpError(null);
        } else {
          setSessionsError(
            err instanceof Error ? err.message : 'Unable to revoke session.',
          );
        }
      } finally {
        setRevokingId(null);
      }
    },
    [],
  );

  const executeRevokeOthers = useCallback(async () => {
    setRevokingOthers(true);
    setSessionsError(null);
    try {
      const res = await revokeOtherSessions();
      setSessions((prev) => prev.filter((s) => s.isCurrent));
      setPendingSessionAction(null);
      showSnackbar({
        tone: 'gain',
        message:
          res.revokedCount === 1
            ? '1 other session was signed out.'
            : `${res.revokedCount} other sessions were signed out.`,
      });
    } catch (err) {
      if (
        err instanceof ApiError &&
        err.status === 403 &&
        err.code === 'STEP_UP_REQUIRED'
      ) {
        setPendingSessionAction({ kind: 'others' });
        setStepUpError(null);
      } else {
        setSessionsError(
          err instanceof Error
            ? err.message
            : 'Unable to sign out other devices.',
        );
      }
    } finally {
      setRevokingOthers(false);
    }
  }, []);

  const handleStepUpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !pendingSessionAction || stepUpSubmitting) return;
    setStepUpSubmitting(true);
    setStepUpError(null);
    try {
      await reauthSession(
        user.username,
        user.role === 'admin' ? stepUpAdminSecret : undefined,
      );
      setStepUpAdminSecret('');
      const action = pendingSessionAction;
      setPendingSessionAction(null);
      if (action.kind === 'single') {
        await executeRevokeSingle(action.publicId);
      } else {
        await executeRevokeOthers();
      }
    } catch (err) {
      setStepUpError(
        err instanceof Error
          ? err.message
          : 'Re-authentication failed. Please try again.',
      );
    } finally {
      setStepUpSubmitting(false);
    }
  };

  const handleExportJson = async () => {
    if (exportingJson) return;
    setExportingJson(true);
    setExportError(null);
    try {
      const data = await exportAccountJson();
      triggerFileDownload(
        'meridian-account-export-v1.json',
        JSON.stringify(data, null, 2),
        'application/json',
      );
      showSnackbar({
        tone: 'gain',
        message: 'Downloaded meridian-account-export-v1.json.',
      });
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'Unable to export JSON data.',
      );
    } finally {
      setExportingJson(false);
    }
  };

  const handleExportCsv = async () => {
    if (exportingCsv) return;
    setExportingCsv(true);
    setExportError(null);
    try {
      const csv = await exportAccountCsv();
      triggerFileDownload(
        'meridian-account-export.csv',
        csv,
        'text/csv;charset=utf-8',
      );
      showSnackbar({
        tone: 'gain',
        message: 'Downloaded meridian-account-export.csv.',
      });
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'Unable to export CSV data.',
      );
    } finally {
      setExportingCsv(false);
    }
  };

  const handleImportFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setImportLoading(true);
    setImportError(null);
    setImportPreview(null);
    setImportPayload(null);
    setImportFileName(file.name);

    try {
      const rawText = await file.text();
      const parsed = JSON.parse(rawText) as AccountExportV1;
      const res = await importAccountData(parsed, true);
      setImportPayload(parsed);
      setImportPreview(res.summary);
    } catch (err) {
      setImportError(
        err instanceof Error
          ? err.message
          : 'Invalid export file. Please choose a valid Meridian JSON export.',
      );
      setImportFileName(null);
    } finally {
      setImportLoading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleConfirmImport = async () => {
    if (!importPayload || importConfirming) return;
    setImportConfirming(true);
    setImportError(null);
    try {
      const res = await importAccountData(importPayload, false);
      setImportPayload(null);
      setImportPreview(null);
      setImportFileName(null);
      showSnackbar({
        tone: 'gain',
        message: `Import complete: ${res.summary.addedWatchlist + res.summary.updatedWatchlist} watchlist items and ${res.summary.addedPositions + res.summary.updatedPositions} portfolio positions.`,
      });
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'Unable to complete import.',
      );
    } finally {
      setImportConfirming(false);
    }
  };

  const handleDeleteReauth = async () => {
    if (!user || deleteReauthLoading) return;
    setDeleteReauthLoading(true);
    setDeleteReauthError(null);
    try {
      await reauthSession(user.username);
      setDeleteReauthed(true);
      showSnackbar({
        tone: 'neutral',
        message: 'Identity verified — you can now confirm permanent account deletion.',
      });
    } catch (err) {
      setDeleteReauthError(
        err instanceof Error
          ? err.message
          : 'Re-authentication failed. Please try again.',
      );
    } finally {
      setDeleteReauthLoading(false);
    }
  };

  const handleConfirmDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !deleteReauthed || authSubmitting) return;
    const ok = await deleteAccount(confirmDeleteInput.trim());
    if (ok) {
      setDeleteExpanded(false);
      setDeleteReauthed(false);
      setConfirmDeleteInput('');
    }
  };

  const otherSessionsCount = sessions.filter((s) => !s.isCurrent).length;
  const deleteInputMatches =
    user !== null &&
    normalizeUsername(confirmDeleteInput) === normalizeUsername(user.username);

  return (
    <div className={uxDensityStack()} data-testid="settings-account-section">
      {/* a) Profile & Username Change (AC-03) */}
      <FlatDataCard
        as="section"
        padding="md"
        header={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <User
                className="h-4 w-4 text-[var(--accent)]"
                aria-hidden="true"
              />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                Profile &amp; Username
              </h2>
            </div>
            {versionBadge}
          </div>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className="text-sm font-semibold text-[var(--text-primary)]"
                  data-testid="account-username-display"
                >
                  {user ? `@${user.username}` : 'Not signed in'}
                </span>
                {user && (
                  <>
                    <AppStatusBadge
                      tone={user.role === 'admin' ? 'accent' : 'neutral'}
                      size="xs"
                      shape="capsule"
                    >
                      {user.role === 'admin' ? 'Admin' : 'Member'}
                    </AppStatusBadge>
                    <AppStatusBadge
                      tone={
                        user.status === 'approved'
                          ? 'gain'
                          : user.status === 'pending'
                            ? 'warn'
                            : 'loss'
                      }
                      size="xs"
                      shape="capsule"
                    >
                      {user.status}
                    </AppStatusBadge>
                  </>
                )}
              </div>
              <p className="text-xs text-[var(--text-secondary)]">
                {user
                  ? 'Your watchlist, portfolio, alert rules, and display settings are synced to this account.'
                  : 'No active user session in this view.'}
              </p>
            </div>

            {user && (
              <AppPillButton
                size="sm"
                variant="subtle"
                disabled={authSubmitting}
                data-testid="settings-logout-btn"
                leftIcon={<LogOut className="h-3.5 w-3.5" />}
                onClick={() => void logout()}
              >
                Log Out
              </AppPillButton>
            )}
          </div>

          {user && (
            <SurfaceTile tier="nested" padding="sm" border="hairline">
              <form
                onSubmit={(e) => void handleRenameSubmit(e)}
                className="space-y-2.5"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <label
                    htmlFor="settings-change-username-input"
                    className="text-xs font-semibold text-[var(--text-primary)]"
                  >
                    Change Username
                  </label>
                  <span className="text-xs text-[var(--text-muted)]">
                    Allowed once every 30 days
                  </span>
                </div>

                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <input
                    id="settings-change-username-input"
                    type="text"
                    value={nextUsername}
                    onChange={(e) => {
                      setNextUsername(e.target.value);
                      if (renameError) setRenameError(null);
                    }}
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder="new-username"
                    data-testid="settings-username-input"
                    className={cn(
                      'min-h-[40px] flex-1 border border-[var(--border-subtle)] bg-[var(--surface-default)] px-3 py-2 text-base text-[var(--text-primary)] placeholder:text-[var(--text-muted)] md:text-sm',
                      uxRadius('nested'),
                      uxFocusRing(),
                    )}
                  />
                  <AppPillButton
                    type="submit"
                    size="sm"
                    variant="primary"
                    loading={renaming}
                    disabled={
                      renaming ||
                      normalizeUsername(nextUsername) === user.username ||
                      nextUsername.trim().length < 2
                    }
                    data-testid="settings-save-username-btn"
                  >
                    Save Username
                  </AppPillButton>
                </div>

                {renameError && (
                  <p
                    role="alert"
                    data-testid="settings-rename-error"
                    className="text-xs font-medium text-[var(--loss-text)]"
                  >
                    {renameError}
                    {renameCooldownUntil ? ` (${renameCooldownUntil})` : ''}
                  </p>
                )}
              </form>
            </SurfaceTile>
          )}

          {authError && (
            <InlineError title="Account action failed" message={authError} />
          )}
        </div>
      </FlatDataCard>

      {/* b) Active Sessions (AC-05) */}
      {user && (
        <FlatDataCard
          as="section"
          padding="md"
          data-testid="settings-sessions-card"
          header={
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Laptop
                  className="h-4 w-4 text-[var(--accent)]"
                  aria-hidden="true"
                />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                  Active Sessions
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <AppPillButton
                  size="xs"
                  variant="ghost"
                  loading={sessionsLoading}
                  leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                  onClick={() => void loadSessions()}
                >
                  Refresh
                </AppPillButton>
                {otherSessionsCount > 0 && (
                  <AppPillButton
                    size="xs"
                    variant="loss"
                    loading={revokingOthers}
                    data-testid="revoke-other-sessions-btn"
                    onClick={() => void executeRevokeOthers()}
                  >
                    Sign out other devices
                  </AppPillButton>
                )}
              </div>
            </div>
          }
        >
          <div className="space-y-3">
            {sessionsError && (
              <InlineError
                title="Could not update sessions"
                message={sessionsError}
                onRetry={() => void loadSessions()}
              />
            )}

            {pendingSessionAction && (
              <SurfaceTile
                tier="nested"
                padding="sm"
                tone="warn"
                border="subtle"
                data-testid="session-step-up-panel"
              >
                <form
                  onSubmit={(e) => void handleStepUpSubmit(e)}
                  className="space-y-2.5"
                >
                  <div className="flex items-start gap-2">
                    <KeyRound
                      className="mt-0.5 h-4 w-4 shrink-0 text-[var(--warn-text)]"
                      aria-hidden="true"
                    />
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-xs font-semibold text-[var(--warn-text)]">
                        Re-authentication required
                      </p>
                      <p className="text-xs text-[var(--text-secondary)]">
                        Confirm your session for @{user.username} before
                        revoking{' '}
                        {pendingSessionAction.kind === 'others'
                          ? 'other devices'
                          : 'this device'}
                        .
                      </p>
                    </div>
                  </div>

                  {user.role === 'admin' && (
                    <input
                      type="password"
                      value={stepUpAdminSecret}
                      onChange={(e) => setStepUpAdminSecret(e.target.value)}
                      placeholder="Admin secret"
                      autoComplete="current-password"
                      className={cn(
                        'min-h-[40px] w-full border border-[var(--border-subtle)] bg-[var(--surface-default)] px-3 py-2 text-base text-[var(--text-primary)] placeholder:text-[var(--text-muted)] md:text-sm',
                        uxRadius('nested'),
                        uxFocusRing(),
                      )}
                    />
                  )}

                  {stepUpError && (
                    <p
                      role="alert"
                      className="text-xs font-medium text-[var(--loss-text)]"
                    >
                      {stepUpError}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <AppPillButton
                      type="submit"
                      size="sm"
                      variant="primary"
                      loading={stepUpSubmitting}
                      data-testid="session-step-up-confirm-btn"
                    >
                      Verify &amp; Continue
                    </AppPillButton>
                    <AppPillButton
                      size="sm"
                      variant="ghost"
                      disabled={stepUpSubmitting}
                      onClick={() => {
                        setPendingSessionAction(null);
                        setStepUpError(null);
                      }}
                    >
                      Cancel
                    </AppPillButton>
                  </div>
                </form>
              </SurfaceTile>
            )}

            {sessionsLoading && sessions.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">
                Loading active sessions…
              </p>
            ) : sessions.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">
                No active sessions reported.
              </p>
            ) : (
              <ul className="space-y-2">
                {sessions.map((session) => (
                  <SurfaceTile
                    key={session.publicId}
                    as="li"
                    tier="nested"
                    padding="sm"
                    border="hairline"
                    data-testid={`session-row-${session.publicId}`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-semibold text-[var(--text-primary)]">
                            {session.deviceLabel} · {session.browserLabel}
                          </span>
                          {session.isCurrent && (
                            <AppStatusBadge
                              tone="accent"
                              size="xs"
                              shape="capsule"
                            >
                              Current
                            </AppStatusBadge>
                          )}
                        </div>
                        <p className="text-xs text-[var(--text-muted)]">
                          {session.ipPrefix ? `IP ${session.ipPrefix} · ` : ''}
                          Last active {formatTimestamp(session.lastActiveAt)}
                        </p>
                      </div>

                      {!session.isCurrent && (
                        <AppPillButton
                          size="xs"
                          variant="subtle"
                          loading={revokingId === session.publicId}
                          data-testid={`revoke-session-${session.publicId}`}
                          onClick={() =>
                            void executeRevokeSingle(session.publicId)
                          }
                        >
                          Revoke
                        </AppPillButton>
                      )}
                    </div>
                  </SurfaceTile>
                ))}
              </ul>
            )}
          </div>
        </FlatDataCard>
      )}

      {/* c) Export & Import Data (AC-09) */}
      {user && (
        <FlatDataCard
          as="section"
          id="import"
          padding="md"
          data-testid="settings-data-portability-card"
          header={
            <div className="flex items-center gap-2">
              <Download
                className="h-4 w-4 text-[var(--accent)]"
                aria-hidden="true"
              />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                Export &amp; Import Data
              </h2>
            </div>
          }
        >
          <div className="space-y-3">
            <p className="text-xs text-[var(--text-secondary)]">
              Download a full backup of your watchlist, portfolio positions,
              watch topics, alert rules, and display settings — or restore from
              a previous Meridian JSON export.
            </p>

            <div className="flex flex-wrap items-center gap-2">
              <AppPillButton
                size="sm"
                variant="subtle"
                loading={exportingJson}
                data-testid="export-json-btn"
                leftIcon={<Download className="h-3.5 w-3.5" />}
                onClick={() => void handleExportJson()}
              >
                Export JSON
              </AppPillButton>
              <AppPillButton
                size="sm"
                variant="subtle"
                loading={exportingCsv}
                data-testid="export-csv-btn"
                leftIcon={<Download className="h-3.5 w-3.5" />}
                onClick={() => void handleExportCsv()}
              >
                Export CSV
              </AppPillButton>
            </div>

            {exportError && (
              <InlineError title="Export failed" message={exportError} />
            )}

            <SurfaceTile tier="nested" padding="sm" border="hairline">
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                      Import JSON Backup
                    </h3>
                    <p className="text-xs text-[var(--text-muted)]">
                      Choose a Meridian JSON export to preview changes before
                      applying them.
                    </p>
                  </div>
                  <div>
                    <input
                      ref={fileInputRef}
                      id="settings-import-file-input"
                      type="file"
                      accept="application/json,.json"
                      className="sr-only"
                      data-testid="import-json-file-input"
                      onChange={(e) => void handleImportFileChange(e)}
                    />
                    <AppPillButton
                      size="sm"
                      variant="glass"
                      loading={importLoading}
                      leftIcon={<Upload className="h-3.5 w-3.5" />}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      Choose JSON File
                    </AppPillButton>
                  </div>
                </div>

                {importError && (
                  <p
                    role="alert"
                    data-testid="import-error-msg"
                    className="text-xs font-medium text-[var(--loss-text)]"
                  >
                    {importError}
                  </p>
                )}

                {importPreview && (
                  <div
                    data-testid="import-dry-run-preview"
                    className={cn(
                      'space-y-2.5 border border-[var(--border-subtle)] bg-[var(--surface-default)] p-3',
                      uxRadius('nested'),
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[var(--text-primary)]">
                        Dry-Run Preview
                        {importFileName ? ` · ${importFileName}` : ''}
                      </span>
                      <AppStatusBadge tone="accent" size="xs" shape="capsule">
                        No changes applied yet
                      </AppStatusBadge>
                    </div>

                    <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-[var(--text-muted)]">
                          Watchlist added
                        </dt>
                        <dd className="font-semibold tabular-nums text-[var(--text-primary)]">
                          {importPreview.addedWatchlist}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-[var(--text-muted)]">
                          Watchlist updated
                        </dt>
                        <dd className="font-semibold tabular-nums text-[var(--text-primary)]">
                          {importPreview.updatedWatchlist}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-[var(--text-muted)]">
                          Positions added
                        </dt>
                        <dd className="font-semibold tabular-nums text-[var(--text-primary)]">
                          {importPreview.addedPositions}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-[var(--text-muted)]">
                          Positions updated
                        </dt>
                        <dd className="font-semibold tabular-nums text-[var(--text-primary)]">
                          {importPreview.updatedPositions}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-[var(--text-muted)]">
                          Topics added
                        </dt>
                        <dd className="font-semibold tabular-nums text-[var(--text-primary)]">
                          {importPreview.addedTopics}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-[var(--text-muted)]">
                          Alert rules added
                        </dt>
                        <dd className="font-semibold tabular-nums text-[var(--text-primary)]">
                          {importPreview.addedAlertRules}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-[var(--text-muted)]">Settings</dt>
                        <dd className="font-semibold text-[var(--text-primary)]">
                          {importPreview.settingsUpdated
                            ? 'Will update'
                            : 'Unchanged'}
                        </dd>
                      </div>
                    </dl>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <AppPillButton
                        size="sm"
                        variant="primary"
                        loading={importConfirming}
                        data-testid="confirm-import-btn"
                        onClick={() => void handleConfirmImport()}
                      >
                        Confirm Import
                      </AppPillButton>
                      <AppPillButton
                        size="sm"
                        variant="ghost"
                        disabled={importConfirming}
                        onClick={() => {
                          setImportPayload(null);
                          setImportPreview(null);
                          setImportFileName(null);
                        }}
                      >
                        Cancel
                      </AppPillButton>
                    </div>
                  </div>
                )}
              </div>
            </SurfaceTile>
          </div>
        </FlatDataCard>
      )}

      {/* d) Self-Service Delete Account (AC-08) */}
      {user && user.role !== 'admin' && (
        <FlatDataCard
          as="section"
          padding="md"
          tone="loss"
          data-testid="settings-delete-account-card"
          header={
            <div className="flex items-center gap-2">
              <ShieldAlert
                className="h-4 w-4 text-[var(--loss-text)]"
                aria-hidden="true"
              />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--loss-text)]">
                Danger Zone
              </h2>
            </div>
          }
        >
          {!deleteExpanded ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[var(--text-primary)]">
                  Delete Account
                </p>
                <p className="text-xs text-[var(--text-secondary)]">
                  Permanently remove @{user.username} and all saved watchlist,
                  portfolio, alert, and preference data.
                </p>
              </div>
              <AppPillButton
                size="sm"
                variant="loss"
                disabled={authSubmitting}
                data-testid="settings-delete-account-btn"
                leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                onClick={() => {
                  setDeleteExpanded(true);
                  setDeleteReauthed(false);
                  setDeleteReauthError(null);
                  setConfirmDeleteInput('');
                }}
              >
                Delete Account
              </AppPillButton>
            </div>
          ) : (
            <form
              onSubmit={(e) => void handleConfirmDeleteAccount(e)}
              className="space-y-3"
              data-testid="settings-delete-account-panel"
            >
              <p className="text-xs font-medium text-[var(--loss-text)]">
                This action is permanent and cannot be undone. All data for @
                {user.username} will be erased immediately.
              </p>

              <SurfaceTile tier="nested" padding="sm" border="hairline">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[var(--text-primary)]">
                      Step 1 · Verify your session
                    </p>
                    <p className="text-xs text-[var(--text-muted)]">
                      Re-authenticate before permanent deletion.
                    </p>
                  </div>
                  {deleteReauthed ? (
                    <AppStatusBadge
                      tone="gain"
                      size="sm"
                      shape="capsule"
                      icon={<CheckCircle2 className="h-3.5 w-3.5" />}
                      data-testid="delete-reauth-verified-badge"
                    >
                      Verified
                    </AppStatusBadge>
                  ) : (
                    <AppPillButton
                      size="sm"
                      variant="subtle"
                      loading={deleteReauthLoading}
                      data-testid="delete-reauth-btn"
                      leftIcon={<KeyRound className="h-3.5 w-3.5" />}
                      onClick={() => void handleDeleteReauth()}
                    >
                      Verify Session
                    </AppPillButton>
                  )}
                </div>
                {deleteReauthError && (
                  <p
                    role="alert"
                    className="mt-2 text-xs font-medium text-[var(--loss-text)]"
                  >
                    {deleteReauthError}
                  </p>
                )}
              </SurfaceTile>

              <div className="space-y-1.5">
                <label
                  htmlFor="settings-delete-confirm-username"
                  className="block text-xs font-semibold text-[var(--text-primary)]"
                >
                  Step 2 · Type{' '}
                  <span className="font-mono text-[var(--loss-text)]">
                    {user.username}
                  </span>{' '}
                  to confirm
                </label>
                <input
                  id="settings-delete-confirm-username"
                  type="text"
                  value={confirmDeleteInput}
                  onChange={(e) => setConfirmDeleteInput(e.target.value)}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder={user.username}
                  data-testid="settings-delete-confirm-input"
                  className={cn(
                    'min-h-[40px] w-full border border-[var(--border-subtle)] bg-[var(--surface-default)] px-3 py-2 text-base text-[var(--text-primary)] placeholder:text-[var(--text-muted)] md:text-sm',
                    uxRadius('nested'),
                    uxFocusRing(),
                  )}
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <AppPillButton
                  type="submit"
                  size="sm"
                  variant="loss"
                  loading={authSubmitting}
                  disabled={!deleteReauthed || !deleteInputMatches}
                  data-testid="settings-confirm-delete-account-btn"
                  leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                >
                  Confirm Delete
                </AppPillButton>
                <AppPillButton
                  size="sm"
                  variant="ghost"
                  disabled={authSubmitting}
                  onClick={() => {
                    setDeleteExpanded(false);
                    setDeleteReauthed(false);
                    setConfirmDeleteInput('');
                  }}
                >
                  Cancel
                </AppPillButton>
              </div>
            </form>
          )}
        </FlatDataCard>
      )}
    </div>
  );
};

SettingsAccountSection.displayName = 'SettingsAccountSection';

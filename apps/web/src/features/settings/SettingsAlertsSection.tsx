import React, { useState } from 'react';
import { Bell, Plus, Send, ShieldAlert, Trash2 } from 'lucide-react';
import type {
  DiscordAlertProfile,
  DiscordCategoryToggles,
  NoiseBlocklistEntry,
  NoiseBlocklistKind,
} from '@meridian/shared';
import {
  GlassBadge,
  GlassButton,
  GlassSegmentedPill,
  GlassVessel,
} from '../../components/glass';
import { AppPillSwitch, EmptyState, showSnackbar } from '../../design-system';
import { useTheme } from '../../hooks/useTheme';
import { apiDelete, apiPost } from '../../lib/api';

const CATEGORY_LABELS: Array<{
  key: keyof DiscordCategoryToggles;
  label: string;
  desc: string;
}> = [
  {
    key: 'executive',
    label: 'Executive Conduct & Governance',
    desc: 'CEO/CFO departures, scandals, probes, key-man risk',
  },
  {
    key: 'sec_8k',
    label: 'SEC Form 8-K Material Filings',
    desc: 'Decoded Item 5.02, 4.02, 1.05, 2.02, 1.01 corporate events',
  },
  {
    key: 'anomaly',
    label: 'Intraday Price & Volume Anomalies',
    desc: 'Sudden 15m moves or relative volume spikes triggering AI sweep',
  },
  {
    key: 'supply_chain',
    label: 'Supply-Chain & Foundry Nodes',
    desc: 'TSMC, ASML, CoWoS, SK Hynix, Foxconn shocks',
  },
  {
    key: 'macro',
    label: 'Macro & Regulatory Shocks',
    desc: 'FOMC, CPI, DOJ/FTC antitrust, export bans, tariffs',
  },
  {
    key: 'insiders',
    label: 'Form 4 Insider Cluster Buys',
    desc: '>=2 insiders buying within 14 days or C-suite open-market buys',
  },
  {
    key: 'earnings',
    label: 'Earnings & Guidance Surprises',
    desc: 'Material beats, misses, or guidance cuts',
  },
];

export interface SettingsAlertsSectionProps {
  blocklist: NoiseBlocklistEntry[];
  setBlocklist: React.Dispatch<React.SetStateAction<NoiseBlocklistEntry[]>>;
}

export const SettingsAlertsSection: React.FC<SettingsAlertsSectionProps> = ({
  blocklist,
  setBlocklist,
}) => {
  const { settings, updateSettings } = useTheme();
  const [newBlockKind, setNewBlockKind] =
    useState<NoiseBlocklistKind>('domain');
  const [newBlockPattern, setNewBlockPattern] = useState('');
  const [newBlockReason, setNewBlockReason] = useState('');
  const [discordTestNotice, setDiscordTestNotice] = useState<string | null>(
    null,
  );

  const handleToggleDiscordCategory = (key: keyof DiscordCategoryToggles) => {
    const nextCategories: DiscordCategoryToggles = {
      ...settings.discordCategories,
      [key]: !settings.discordCategories[key],
    };
    updateSettings({
      discordAlertProfile: 'custom',
      discordCategories: nextCategories,
    });
  };

  const handleSendTestDiscord = async () => {
    setDiscordTestNotice('Dispatching sample embed to Discord #server-health…');
    try {
      const res = await apiPost<{ ok?: boolean; message?: string }>(
        '/api/triage/test-discord',
      );
      setDiscordTestNotice(
        res?.message ?? 'Test embed dispatched to Discord Sentinel.',
      );
    } catch (err) {
      setDiscordTestNotice(
        err instanceof Error
          ? `Discord test notice: ${err.message}`
          : 'Unable to send test alert — check that Discord alerts are set up on the server.',
      );
    }
  };

  const handleAddBlocklistPattern = async (e: React.FormEvent) => {
    e.preventDefault();
    const pattern = newBlockPattern.trim();
    if (!pattern) return;

    const reason = newBlockReason.trim() || 'User-defined filter';
    const optimistic: NoiseBlocklistEntry = {
      id: `nb-${Date.now()}`,
      kind: newBlockKind,
      pattern,
      reason,
      hitCount: 0,
      createdAt: new Date().toISOString(),
    };
    setBlocklist((prev) => [optimistic, ...prev]);
    setNewBlockPattern('');
    setNewBlockReason('');

    try {
      const created = await apiPost<
        NoiseBlocklistEntry | { entry: NoiseBlocklistEntry }
      >('/api/noise-blocklist', {
        kind: newBlockKind,
        pattern,
        reason,
      });
      const entry = created && 'entry' in created ? created.entry : created;
      if (entry && entry.id) {
        setBlocklist((prev) =>
          prev.map((b) => (b.id === optimistic.id ? entry : b)),
        );
      }
    } catch (err) {
      setBlocklist((prev) => prev.filter((b) => b.id !== optimistic.id));
      setNewBlockPattern(pattern);
      setNewBlockReason(newBlockReason.trim());
      showSnackbar({
        message:
          err instanceof Error
            ? err.message
            : 'Could not save blocklist rule on the server.',
        tone: 'loss',
      });
    }
  };

  const handleDeleteBlocklistEntry = async (id: string) => {
    const prevBlocklist = blocklist;
    const removed = prevBlocklist.find((b) => b.id === id);
    setBlocklist((prev) => prev.filter((b) => b.id !== id));
    try {
      await apiDelete(`/api/noise-blocklist/${encodeURIComponent(id)}`);
      if (removed) {
        showSnackbar({
          message: `Removed "${removed.pattern}" from blocklist.`,
          actionLabel: 'Undo',
          onAction: async () => {
            try {
              const recreated = await apiPost<
                NoiseBlocklistEntry | { entry: NoiseBlocklistEntry }
              >('/api/noise-blocklist', {
                kind: removed.kind,
                pattern: removed.pattern,
                reason: removed.reason,
              });
              const entry =
                recreated && 'entry' in recreated ? recreated.entry : recreated;
              setBlocklist((prev) => [entry?.id ? entry : removed, ...prev]);
            } catch (undoErr) {
              showSnackbar({
                message:
                  undoErr instanceof Error
                    ? undoErr.message
                    : 'Could not restore blocklist rule on the server.',
                tone: 'loss',
              });
            }
          },
        });
      }
    } catch (err) {
      setBlocklist(prevBlocklist);
      showSnackbar({
        message:
          err instanceof Error
            ? err.message
            : 'Could not remove blocklist rule on the server.',
        tone: 'loss',
      });
    }
  };

  return (
    <GlassVessel
      padding="md"
      header={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-accent" aria-hidden="true" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
              Discord Alerts &amp; Alert Sensitivity
            </h2>
          </div>

          <GlassButton
            size="xs"
            variant="primary"
            leftIcon={<Send className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={() => void handleSendTestDiscord()}
          >
            Send Test Discord Alert
          </GlassButton>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Alert Sensitivity Profile */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold text-primary">
              Discord Alert Sensitivity Profile
            </div>
            <div className="text-xs text-secondary">
              Controls which AI-analyzed severity levels &amp; categories ping
              your phone
            </div>
          </div>

          <GlassSegmentedPill
            size="sm"
            ariaLabel="Discord Alert Profile"
            options={
              [
                { value: 'critical_only', label: 'Urgent Only' },
                { value: 'high_signal', label: 'High-Signal (Default)' },
                { value: 'broad_pulse', label: 'Broad Pulse' },
                { value: 'custom', label: 'Custom' },
              ] satisfies Array<{
                value: DiscordAlertProfile;
                label: string;
              }>
            }
            value={settings.discordAlertProfile}
            onChange={(profile) => {
              updateSettings({ discordAlertProfile: profile });
            }}
          />
        </div>

        {discordTestNotice && (
          <p className="text-xs font-medium text-accent">{discordTestNotice}</p>
        )}

        {/* Category Toggles */}
        <div className="grid grid-cols-1 gap-2.5 pt-1 sm:grid-cols-2">
          {CATEGORY_LABELS.map(({ key, label, desc }) => (
            <AppPillSwitch
              key={key}
              checked={settings.discordCategories[key]}
              onChange={() => handleToggleDiscordCategory(key)}
              label={label}
              description={desc}
            />
          ))}
        </div>

        {/* Quiet Hours & Anomaly Thresholds */}
        <div className="grid grid-cols-1 gap-4 border-t border-[var(--border-subtle)] pt-4 sm:grid-cols-2">
          <div className="space-y-2.5">
            <AppPillSwitch
              checked={settings.quietHoursEnabled}
              onChange={(checked) => {
                updateSettings({ quietHoursEnabled: checked });
              }}
              label={`Enable Quiet Hours (${settings.quietHoursStartEt} – ${settings.quietHoursEndEt} ET)`}
            />

            <AppPillSwitch
              checked={settings.quietHoursAllowCritical}
              onChange={(checked) => {
                updateSettings({
                  quietHoursAllowCritical: checked,
                });
              }}
              label="Always allow CRITICAL alerts during Quiet Hours"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="anomaly-pct-input"
                className="mb-1 block text-xs font-medium text-secondary"
              >
                15m Price Move Trigger (%)
              </label>
              <input
                id="anomaly-pct-input"
                type="number"
                step="0.1"
                min="0.5"
                value={settings.anomalyPctThreshold}
                onChange={(e) => {
                  updateSettings({
                    anomalyPctThreshold:
                      Number.parseFloat(e.target.value) || 2.5,
                  });
                }}
                className="tabular-nums h-10 w-full rounded-full border border-[var(--border-outline)] bg-[var(--surface-input)] px-3 font-mono text-base md:text-xs text-primary"
              />
            </div>

            <div>
              <label
                htmlFor="anomaly-vol-input"
                className="mb-1 block text-xs font-medium text-secondary"
              >
                Relative Volume Trigger (x)
              </label>
              <input
                id="anomaly-vol-input"
                type="number"
                step="0.5"
                min="1.5"
                value={settings.anomalyRelVolThreshold}
                onChange={(e) => {
                  updateSettings({
                    anomalyRelVolThreshold:
                      Number.parseFloat(e.target.value) || 3.0,
                  });
                }}
                className="tabular-nums h-10 w-full rounded-full border border-[var(--border-outline)] bg-[var(--surface-input)] px-3 font-mono text-base md:text-xs text-primary"
              />
            </div>
          </div>
        </div>

        {/* Blocked Noise Sources Editor */}
        <div className="border-t border-[var(--border-subtle)] pt-4">
          <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-primary">
            <ShieldAlert
              className="h-4 w-4 text-warn-text"
              aria-hidden="true"
            />
            <span>Blocked Noise Sources ({blocklist.length})</span>
          </div>

          <form
            onSubmit={handleAddBlocklistPattern}
            className="mb-3 flex flex-wrap items-center gap-2"
          >
            <select
              value={newBlockKind}
              onChange={(e) =>
                setNewBlockKind(e.target.value as NoiseBlocklistKind)
              }
              aria-label="Noise blocklist rule kind"
              className="meridian-select h-10 rounded-full border border-[var(--border-outline)] bg-[var(--surface-input)] px-3 text-base md:text-xs"
            >
              <option value="domain">Domain</option>
              <option value="title_regex">Title Pattern</option>
              <option value="source">Outlet Name</option>
            </select>

            <input
              type="text"
              value={newBlockPattern}
              onChange={(e) => setNewBlockPattern(e.target.value)}
              placeholder="e.g. fool.com or /should you buy/i"
              aria-label="Noise blocklist pattern"
              className="h-10 min-w-[200px] flex-1 rounded-full border border-[var(--border-outline)] bg-[var(--surface-input)] px-3.5 font-mono text-base md:text-xs text-primary"
            />

            <GlassButton
              type="submit"
              size="sm"
              variant="subtle"
              leftIcon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
            >
              Add Block Rule
            </GlassButton>
          </form>

          {blocklist.length === 0 ? (
            <EmptyState
              icon={<ShieldAlert className="h-5 w-5" aria-hidden="true" />}
              title="No blocked sources yet"
              description="Add a domain, title pattern, or outlet above to filter out noisy headlines."
              className="py-6"
            />
          ) : (
            <div className="flex max-h-40 flex-wrap gap-2 overflow-y-auto">
              {blocklist.map((entry) => (
                <div
                  key={entry.id}
                  className="inline-flex items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-low)] px-3 py-1 text-xs"
                >
                  <GlassBadge size="xs" tone="neutral">
                    {entry.kind}
                  </GlassBadge>
                  <span className="font-mono text-primary">
                    {entry.pattern}
                  </span>
                  {entry.hitCount > 0 && (
                    <span className="font-mono text-xs text-muted">
                      ({entry.hitCount} blocked)
                    </span>
                  )}
                  <button
                    type="button"
                    aria-label={`Remove blocklist rule ${entry.pattern}`}
                    onClick={() => void handleDeleteBlocklistEntry(entry.id)}
                    className="coarse-hit-target inline-flex items-center justify-center rounded-full p-1 text-muted hover:text-loss-text"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </GlassVessel>
  );
};

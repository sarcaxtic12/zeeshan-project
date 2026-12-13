import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BatteryCharging,
  Cpu,
  Fan,
  HardDrive,
  Power,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  Thermometer,
} from 'lucide-react';
import type {
  AdminHostHealthResponse,
  FanSpeedLevel,
  HostServiceControlAction,
} from '@meridian/shared';
import {
  AppPillButton,
  AppPillSegmentedControl,
  AppSheet,
  AppStatusBadge,
  FlatDataCard,
  InlineError,
  SurfaceTile,
  showSnackbar,
} from '../../design-system';
import { GlassOrb } from '../glass';
import {
  controlAdminService,
  getAdminHostHealth,
  rebootHostServer,
  restartMeridianService,
  setAdminFanSpeed,
  shutdownHostServer,
  triggerAdminBackup,
} from '../../lib/api';
import { formatRelativeSeconds } from '../../lib/format';

type PollInterval = 'off' | '5s' | '15s' | 'custom';
type MetricWindow = 'live' | '24h';
type PowerModalKind = 'restart' | 'reboot' | 'shutdown' | null;

const FAN_MODE_LABELS: Record<FanSpeedLevel, string> = {
  auto: 'Auto',
  off: 'Off',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
};

const FAN_LEVELS: ReadonlyArray<{ value: FanSpeedLevel; label: string }> = [
  { value: 'auto', label: 'Auto (BIOS)' },
  { value: 'off', label: 'Off' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
];

function formatBytesGb(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return '—';
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function formatUptime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '—';
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

export const AdminServerHealthTab: React.FC = () => {
  const [data, setData] = useState<AdminHostHealthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pollInterval, setPollInterval] = useState<PollInterval>('15s');
  const [customRefreshSec, setCustomRefreshSec] = useState<string>('10');
  const [metricWindow, setMetricWindow] = useState<MetricWindow>('live');
  const [fanBusy, setFanBusy] = useState<FanSpeedLevel | null>(null);
  const [currentFanMode, setCurrentFanMode] = useState<FanSpeedLevel | null>(null);
  const [serviceSearch, setServiceSearch] = useState('');
  const [serviceBusyKey, setServiceBusyKey] = useState<string | null>(null);
  const [confirmServiceAction, setConfirmServiceAction] = useState<{
    unit: string;
    label: string;
    action: HostServiceControlAction;
  } | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [powerModal, setPowerModal] = useState<PowerModalKind>(null);
  const [confirmText, setConfirmText] = useState('');
  const [powerBusy, setPowerBusy] = useState(false);

  const inFlightRef = React.useRef(false);

  const loadHealth = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setError(null);
    try {
      const res = await getAdminHostHealth();
      setData(res);
      if (res.currentFanMode) {
        setCurrentFanMode(res.currentFanMode);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not load server health.',
      );
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHealth();
  }, [loadHealth]);

  useEffect(() => {
    if (pollInterval === 'off') return;
    let sec = pollInterval === '5s' ? 5 : 15;
    if (pollInterval === 'custom') {
      const parsed = Number.parseInt(customRefreshSec, 10);
      sec = Number.isFinite(parsed) ? Math.max(2, Math.min(300, parsed)) : 10;
    }

    let timer: number | null = null;
    const stopTimer = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };
    const startTimer = () => {
      if (timer !== null) return;
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'hidden'
      ) {
        return;
      }
      timer = window.setInterval(() => {
        if (
          typeof document !== 'undefined' &&
          document.visibilityState === 'hidden'
        ) {
          return;
        }
        void loadHealth();
      }, sec * 1000);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        stopTimer();
      } else {
        void loadHealth();
        startTimer();
      }
    };

    startTimer();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
    return () => {
      stopTimer();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [pollInterval, customRefreshSec, loadHealth]);

  const handleFanChange = async (level: FanSpeedLevel) => {
    setFanBusy(level);
    try {
      const res = await setAdminFanSpeed(level);
      if (res.ok) {
        setCurrentFanMode(res.currentFanMode ?? level);
      }
      showSnackbar({
        message: res.message,
        tone: res.ok ? 'gain' : 'loss',
      });
      void loadHealth();
    } catch (err) {
      showSnackbar({
        message:
          err instanceof Error ? err.message : 'Failed to change fan speed.',
        tone: 'loss',
      });
    } finally {
      setFanBusy(null);
    }
  };

  const handleServiceControl = async (
    unit: string,
    action: HostServiceControlAction,
  ) => {
    const key = `${unit}:${action}`;
    setServiceBusyKey(key);
    try {
      const res = await controlAdminService(unit, action);
      showSnackbar({
        message: res.message,
        tone: res.ok ? 'gain' : 'loss',
      });
      setConfirmServiceAction(null);
      void loadHealth();
    } catch (err) {
      showSnackbar({
        message:
          err instanceof Error ? err.message : `Failed to ${action} ${unit}.`,
        tone: 'loss',
      });
    } finally {
      setServiceBusyKey(null);
    }
  };

  const filteredServices = useMemo(() => {
    const list = data?.services ?? [];
    const q = serviceSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (s) =>
        s.label.toLowerCase().includes(q) || s.name.toLowerCase().includes(q),
    );
  }, [data?.services, serviceSearch]);

  const handleBackup = async () => {
    setBackupBusy(true);
    try {
      const res = await triggerAdminBackup();
      showSnackbar({
        message: `Backup saved (${res.filename}, ${(res.sizeBytes / 1024).toFixed(0)} KB).`,
        tone: 'gain',
      });
      void loadHealth();
    } catch (err) {
      showSnackbar({
        message: err instanceof Error ? err.message : 'Backup failed.',
        tone: 'loss',
      });
    } finally {
      setBackupBusy(false);
    }
  };

  const requiredConfirmWord =
    powerModal === 'reboot'
      ? 'REBOOT'
      : powerModal === 'shutdown'
        ? 'SHUTDOWN'
        : 'RESTART';

  const handleExecutePowerAction = async () => {
    if (!powerModal) return;
    setPowerBusy(true);
    try {
      const res =
        powerModal === 'restart'
          ? await restartMeridianService()
          : powerModal === 'reboot'
            ? await rebootHostServer()
            : await shutdownHostServer();
      showSnackbar({
        message: res.message,
        tone: res.ok ? 'warn' : 'loss',
      });
      setPowerModal(null);
      setConfirmText('');
    } catch (err) {
      showSnackbar({
        message: err instanceof Error ? err.message : 'Host action failed.',
        tone: 'loss',
      });
    } finally {
      setPowerBusy(false);
    }
  };

  const host = data?.host;
  const avg = data?.averages24h;
  const app = data?.app;
  const caps = data?.capabilities;

  const cpuDisplay =
    metricWindow === '24h' && avg?.cpuLoadPct !== null && avg?.cpuLoadPct !== undefined
      ? avg.cpuLoadPct
      : host?.cpuLoadPct ?? null;
  const ramDisplay =
    metricWindow === '24h' && avg?.ramUsedPct !== null && avg?.ramUsedPct !== undefined
      ? avg.ramUsedPct
      : host?.ramUsedPct ?? null;
  const pkgTempDisplay =
    metricWindow === '24h' && avg?.cpuPackageTempC !== null && avg?.cpuPackageTempC !== undefined
      ? avg.cpuPackageTempC
      : host?.cpuPackageTempC ?? null;
  const fanRpmDisplay =
    metricWindow === '24h' && avg?.fanRpm !== null && avg?.fanRpm !== undefined
      ? avg.fanRpm
      : host?.fanRpm ?? null;

  const appRamMb = app ? Math.round(app.memoryRssBytes / (1024 * 1024)) : null;
  const dbSizeMb = app ? Number((app.dbSizeBytes / (1024 * 1024)).toFixed(1)) : null;
  const quotaPct = app ? Math.round(app.quota.triageRemainingPct) : null;

  return (
    <div className="space-y-5" data-testid="admin-server-health-tab">
      {error && <InlineError message={error} onRetry={() => void loadHealth()} />}

      {/* Top Controls Bar */}
      <FlatDataCard padding="sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Server className="h-4 w-4 text-accent" aria-hidden="true" />
            <span className="text-sm font-semibold text-primary">
              {host?.hostname ?? 'Host Server'}
            </span>
            {host && (
              <AppStatusBadge size="xs" tone="neutral">
                {host.platform}
              </AppStatusBadge>
            )}
            {host && (
              <span className="tabular-nums font-mono text-xs text-secondary">
                Up {formatUptime(host.hostUptimeSec)}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <AppPillSegmentedControl<MetricWindow>
              size="sm"
              ariaLabel="Hardware metric window"
              value={metricWindow}
              onChange={setMetricWindow}
              options={[
                { value: 'live', label: 'Live' },
                { value: '24h', label: '24h Avg' },
              ]}
            />
            <AppPillSegmentedControl<PollInterval>
              size="sm"
              ariaLabel="Auto refresh interval"
              value={pollInterval}
              onChange={setPollInterval}
              options={[
                { value: 'off', label: 'Manual' },
                { value: '5s', label: '5s' },
                { value: '15s', label: '15s' },
                { value: 'custom', label: 'Custom' },
              ]}
            />
            {pollInterval === 'custom' && (
              <label className="inline-flex items-center gap-1.5 text-xs text-secondary">
                <input
                  type="number"
                  min={2}
                  max={300}
                  value={customRefreshSec}
                  onChange={(e) => setCustomRefreshSec(e.target.value)}
                  aria-label="Custom refresh interval in seconds"
                  className="tabular-nums h-8 w-16 rounded-full border border-[var(--border-outline)] bg-[var(--surface-input)] px-2.5 text-center font-mono text-base md:text-xs text-primary"
                />
                <span>sec</span>
              </label>
            )}
            <AppPillButton
              size="xs"
              variant="subtle"
              loading={loading}
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
              onClick={() => void loadHealth()}
            >
              Refresh
            </AppPillButton>
          </div>
        </div>
      </FlatDataCard>

      {/* Hardware Metrics Grid */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <FlatDataCard padding="sm">
          <div className="flex items-center gap-1.5 text-xs text-muted">
            <Cpu className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
            <span>CPU Load</span>
          </div>
          <div className="tabular-nums mt-1 font-mono text-lg font-bold text-primary">
            {cpuDisplay !== null ? `${cpuDisplay.toFixed(1)}%` : '—'}
          </div>
          <div className="text-xs text-secondary">
            {metricWindow === '24h' ? `${avg?.sampleCount ?? 0} samples` : 'Current'}
          </div>
        </FlatDataCard>

        <FlatDataCard padding="sm">
          <div className="flex items-center gap-1.5 text-xs text-muted">
            <Activity className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
            <span>RAM</span>
          </div>
          <div className="tabular-nums mt-1 font-mono text-lg font-bold text-primary">
            {ramDisplay !== null ? `${ramDisplay.toFixed(1)}%` : '—'}
          </div>
          <div className="tabular-nums font-mono text-xs text-secondary">
            {host
              ? `${formatBytesGb(host.ramUsedBytes)} / ${formatBytesGb(host.ramTotalBytes)}`
              : '—'}
          </div>
        </FlatDataCard>

        <FlatDataCard padding="sm">
          <div className="flex items-center gap-1.5 text-xs text-muted">
            <Thermometer className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
            <span>CPU Temp</span>
          </div>
          <div
            className={`tabular-nums mt-1 font-mono text-lg font-bold ${
              pkgTempDisplay !== null && pkgTempDisplay >= 85
                ? 'text-loss-text'
                : pkgTempDisplay !== null && pkgTempDisplay >= 70
                  ? 'text-warn-text'
                  : 'text-primary'
            }`}
          >
            {pkgTempDisplay !== null ? `${pkgTempDisplay.toFixed(1)}°C` : '—'}
          </div>
          <div className="tabular-nums font-mono text-xs text-secondary">
            {host?.cpuCoreAvgTempC !== null && host?.cpuCoreAvgTempC !== undefined
              ? `Cores ${host.cpuCoreAvgTempC.toFixed(1)}°C`
              : 'Sensor N/A'}
          </div>
        </FlatDataCard>

        <FlatDataCard padding="sm">
          <div className="flex items-center gap-1.5 text-xs text-muted">
            <Fan className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
            <span>Fan Speed</span>
          </div>
          <div className="tabular-nums mt-1 font-mono text-lg font-bold text-primary">
            {fanRpmDisplay !== null ? `${Math.round(fanRpmDisplay)} RPM` : '—'}
          </div>
          <div className="text-xs text-secondary">
            {currentFanMode
              ? `Mode: ${FAN_MODE_LABELS[currentFanMode]}`
              : caps?.fanControlSupported
                ? 'Control ready'
                : 'Read-only'}
          </div>
        </FlatDataCard>

        <FlatDataCard padding="sm">
          <div className="flex items-center gap-1.5 text-xs text-muted">
            <HardDrive className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
            <span>Disk (/)</span>
          </div>
          <div className="tabular-nums mt-1 font-mono text-lg font-bold text-primary">
            {host?.diskUsedPct !== null && host?.diskUsedPct !== undefined
              ? `${host.diskUsedPct.toFixed(1)}%`
              : '—'}
          </div>
          <div className="tabular-nums font-mono text-xs text-secondary">
            {host?.diskUsedBytes !== null && host?.diskUsedBytes !== undefined
              ? `${formatBytesGb(host.diskUsedBytes)} / ${formatBytesGb(host.diskTotalBytes)}`
              : '—'}
          </div>
        </FlatDataCard>

        <FlatDataCard padding="sm">
          <div className="flex items-center gap-1.5 text-xs text-muted">
            <BatteryCharging className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
            <span>Power / GPU</span>
          </div>
          <div className="tabular-nums mt-1 font-mono text-lg font-bold text-primary">
            {host?.batteryPct !== null && host?.batteryPct !== undefined
              ? `${host.batteryPct}%`
              : host?.gpuLoadPct !== null && host?.gpuLoadPct !== undefined
                ? `${host.gpuLoadPct.toFixed(0)}% GPU`
                : '—'}
          </div>
          <div className="text-xs text-secondary">
            {host?.acConnected === true
              ? 'AC Plugged In'
              : host?.acConnected === false
                ? 'On Battery'
                : host?.vramUsedPct !== null && host?.vramUsedPct !== undefined
                  ? `VRAM ${host.vramUsedPct.toFixed(0)}%`
                  : 'No battery'}
          </div>
        </FlatDataCard>
      </div>

      {/* Dell Fan Speed Control */}
      <FlatDataCard
        padding="md"
        header={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Fan className="h-4 w-4 text-accent" aria-hidden="true" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
                Dell Fan Speed Control
              </h2>
            </div>
            <AppStatusBadge
              size="xs"
              tone={caps?.hostControlAvailable ? 'gain' : 'warn'}
            >
              {caps?.hostControlAvailable ? 'Helper Connected' : 'Setup Needed'}
            </AppStatusBadge>
          </div>
        }
      >
        <AppPillSegmentedControl<FanSpeedLevel>
          ariaLabel="BIOS fan speed mode"
          size="sm"
          value={(currentFanMode ?? '') as FanSpeedLevel}
          onChange={(next) => {
            void handleFanChange(next);
          }}
          options={FAN_LEVELS.map((opt) => ({
            value: opt.value,
            label: fanBusy === opt.value ? `${opt.label}…` : opt.label,
            disabled: !caps?.hostControlAvailable || fanBusy !== null,
          }))}
        />
        {caps?.reason && (
          <p className="mt-2.5 text-xs text-secondary">{caps.reason}</p>
        )}
      </FlatDataCard>

      {/* Meridian App, Database Backup & Feeds */}
      <FlatDataCard
        padding="md"
        header={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-accent" aria-hidden="true" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
                Meridian App, Database &amp; AI Quota
              </h2>
            </div>
            <AppPillButton
              size="xs"
              variant="primary"
              loading={backupBusy}
              leftIcon={<HardDrive className="h-3.5 w-3.5" />}
              onClick={() => void handleBackup()}
            >
              Save Backup
            </AppPillButton>
          </div>
        }
      >
        <div className="grid grid-cols-1 gap-4 py-1 sm:grid-cols-3">
          <div className="flex flex-col items-center text-center">
            <GlassOrb
              size="lg"
              tone={quotaPct === null ? 'neutral' : quotaPct > 20 ? 'gain' : 'warn'}
              progress={quotaPct ?? 0}
              label={quotaPct !== null ? `${quotaPct}%` : '—'}
              sublabel="AI Left"
            />
            <div className="mt-2 text-xs font-semibold text-primary">
              Daily AI Usage
            </div>
            <div className="tabular-nums font-mono text-xs text-secondary">
              {app
                ? `${app.quota.triageUsedToday} / ${app.quota.triageCapDaily} calls`
                : '—'}
            </div>
          </div>

          {(() => {
            const capMb = Math.round(
              (app?.memoryCapBytes ?? 2 * 1024 * 1024 * 1024) / (1024 * 1024),
            );
            const warnMb = Math.round(capMb * 0.75);
            const pct =
              appRamMb !== null && capMb > 0
                ? Math.min(100, Math.round((appRamMb / capMb) * 100))
                : 0;
            return (
              <div className="flex flex-col items-center text-center">
                <GlassOrb
                  size="lg"
                  tone={
                    appRamMb === null
                      ? 'neutral'
                      : appRamMb <= warnMb
                        ? 'gain'
                        : 'warn'
                  }
                  progress={pct}
                  label={appRamMb !== null ? `${appRamMb}MB` : '—'}
                  sublabel={`/ ${capMb}MB Cap`}
                />
                <div className="mt-2 text-xs font-semibold text-primary">
                  Meridian Memory
                </div>
                <div className="tabular-nums font-mono text-xs text-secondary">
                  {app ? `Event loop ${app.eventLoopLagMs}ms` : '—'}
                </div>
              </div>
            );
          })()}

          {(() => {
            const circuits = app?.feedCircuits ?? [];
            const openCircuits = circuits.filter(
              (c) => c.circuitState === 'OPEN',
            );
            const feedSummary =
              circuits.length > 0
                ? openCircuits.length === 0
                  ? `${circuits.length}/${circuits.length} Feeds Healthy`
                  : `${openCircuits.length} Circuit${openCircuits.length === 1 ? '' : 's'} Open`
                : 'Local SQLite WAL Active';
            return (
              <div className="flex flex-col items-center text-center">
                <GlassOrb
                  size="lg"
                  tone={
                    !app
                      ? 'neutral'
                      : !app.dbOk
                        ? 'loss'
                        : openCircuits.length > 0
                          ? 'warn'
                          : 'gain'
                  }
                  progress={app ? 100 : 0}
                  label={dbSizeMb !== null ? `${dbSizeMb}MB` : '—'}
                  sublabel="SQLite DB"
                />
                <div className="mt-2 text-xs font-semibold text-primary">
                  Database &amp; Feed Health
                </div>
                <div className="font-mono text-xs text-secondary">
                  {feedSummary}
                </div>
              </div>
            );
          })()}
        </div>

        {app?.feedCircuits && app.feedCircuits.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-3">
            <span className="text-xs font-semibold text-secondary">
              Feed Circuits:
            </span>
            {app.feedCircuits.map((circuit) => (
              <AppStatusBadge
                key={circuit.id}
                size="xs"
                tone={
                  circuit.circuitState === 'CLOSED'
                    ? 'gain'
                    : circuit.circuitState === 'HALF_OPEN'
                      ? 'warn'
                      : 'loss'
                }
              >
                {circuit.name}: {circuit.circuitState}
              </AppStatusBadge>
            ))}
          </div>
        )}

        {app?.feeds && app.feeds.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-3">
            <span className="text-xs font-semibold text-secondary">
              Data Feeds:
            </span>
            {app.feeds.map((feed) => (
              <AppStatusBadge
                key={feed.name}
                size="xs"
                tone={
                  feed.status === 'healthy'
                    ? 'gain'
                    : feed.status === 'degraded'
                      ? 'warn'
                      : 'loss'
                }
              >
                {feed.name}:{' '}
                {feed.lastSuccessAt
                  ? formatRelativeSeconds(feed.lastSuccessAt)
                  : feed.status}
              </AppStatusBadge>
            ))}
          </div>
        )}
      </FlatDataCard>

      {/* Services & Running Programs */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <FlatDataCard
          padding="md"
          header={
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
                System Services
              </h2>
              {data?.runningServicesCount !== null &&
                data?.runningServicesCount !== undefined && (
                  <AppStatusBadge size="xs" tone="neutral">
                    {data.runningServicesCount} running
                  </AppStatusBadge>
                )}
            </div>
          }
        >
          {data?.services && data.services.length > 0 ? (
            <div className="space-y-2.5">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute start-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={serviceSearch}
                  onChange={(e) => setServiceSearch(e.target.value)}
                  placeholder="Filter services…"
                  aria-label="Filter running services"
                  className="h-9 w-full rounded-full border border-[var(--border-outline)] bg-[var(--surface-input)] ps-8 pe-3 text-base md:text-xs text-primary placeholder:text-muted"
                />
              </div>

              <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
                {filteredServices.map((svc) => (
                  <SurfaceTile
                    key={svc.name}
                    tier="nested"
                    padding="xs"
                    className="flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-semibold text-primary">
                        {svc.label}
                      </div>
                      <div className="truncate font-mono text-muted">
                        {svc.name}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <AppStatusBadge
                        size="xs"
                        tone={
                          svc.state === 'active'
                            ? 'gain'
                            : svc.state === 'failed'
                              ? 'loss'
                              : 'neutral'
                        }
                      >
                        {svc.state}
                      </AppStatusBadge>
                      {caps?.hostControlAvailable && (
                        <>
                          <AppPillButton
                            size="xs"
                            variant="subtle"
                            loading={serviceBusyKey === `${svc.name}:restart`}
                            disabled={serviceBusyKey !== null}
                            onClick={() =>
                              void handleServiceControl(svc.name, 'restart')
                            }
                          >
                            Restart
                          </AppPillButton>
                          <AppPillButton
                            size="xs"
                            variant="warn"
                            disabled={serviceBusyKey !== null}
                            onClick={() =>
                              setConfirmServiceAction({
                                unit: svc.name,
                                label: svc.label,
                                action: 'stop',
                              })
                            }
                          >
                            Stop
                          </AppPillButton>
                          <AppPillButton
                            size="xs"
                            variant="loss"
                            disabled={serviceBusyKey !== null}
                            onClick={() =>
                              setConfirmServiceAction({
                                unit: svc.name,
                                label: svc.label,
                                action: 'kill',
                              })
                            }
                          >
                            Kill
                          </AppPillButton>
                        </>
                      )}
                    </div>
                  </SurfaceTile>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-xs text-secondary">
              Systemd service status is available when running on Linux (labserver).
            </p>
          )}
        </FlatDataCard>

        <FlatDataCard
          padding="md"
          header={
            <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
              Top Running Programs
            </h2>
          }
        >
          {data?.topProcesses && data.topProcesses.length > 0 ? (
            <div className="max-h-72 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-muted">
                    <th className="py-1.5 font-medium">Program</th>
                    <th className="py-1.5 text-right font-medium">PID</th>
                    <th className="py-1.5 text-right font-medium">CPU</th>
                    <th className="py-1.5 text-right font-medium">RAM</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)] font-mono tabular-nums">
                  {data.topProcesses.map((proc) => (
                    <tr key={proc.pid}>
                      <td className="py-1.5 font-sans font-medium text-primary">
                        {proc.name}
                      </td>
                      <td className="py-1.5 text-right text-muted">{proc.pid}</td>
                      <td className="py-1.5 text-right text-primary">
                        {proc.cpuPct.toFixed(1)}%
                      </td>
                      <td className="py-1.5 text-right text-secondary">
                        {proc.ramMb.toFixed(0)} MB
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-xs text-secondary">
              Process list is available when running on Linux (labserver).
            </p>
          )}
        </FlatDataCard>
      </div>

      {/* Power & Service Controls */}
      <FlatDataCard
        padding="md"
        header={
          <div className="flex items-center gap-2">
            <Power className="h-4 w-4 text-loss-text" aria-hidden="true" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
              Server Power &amp; Service Controls
            </h2>
          </div>
        }
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <AppPillButton
            size="sm"
            variant="warn"
            disabled={!caps?.hostControlAvailable}
            leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
            onClick={() => {
              setConfirmText('');
              setPowerModal('restart');
            }}
          >
            Restart Meridian
          </AppPillButton>
          <AppPillButton
            size="sm"
            variant="loss"
            disabled={!caps?.hostControlAvailable}
            leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
            onClick={() => {
              setConfirmText('');
              setPowerModal('reboot');
            }}
          >
            Reboot Server
          </AppPillButton>
          <AppPillButton
            size="sm"
            variant="loss"
            disabled={!caps?.hostControlAvailable}
            leftIcon={<Power className="h-3.5 w-3.5" />}
            onClick={() => {
              setConfirmText('');
              setPowerModal('shutdown');
            }}
          >
            Power Off Server
          </AppPillButton>
        </div>
      </FlatDataCard>

      {/* Service Stop / Kill Confirmation Modal */}
      <AppSheet
        isOpen={confirmServiceAction !== null}
        onClose={() => setConfirmServiceAction(null)}
        title={
          confirmServiceAction?.action === 'kill'
            ? `Kill ${confirmServiceAction.label}`
            : `Stop ${confirmServiceAction?.label ?? 'Service'}`
        }
        subtitle={confirmServiceAction?.unit}
        placement="center"
        size="sm"
      >
        <div className="space-y-4">
          <p className="text-xs text-secondary">
            Are you sure you want to{' '}
            <strong className="text-primary">
              {confirmServiceAction?.action}
            </strong>{' '}
            <span className="font-mono text-primary">
              {confirmServiceAction?.unit}
            </span>
            ?
          </p>
          <div className="flex justify-end gap-2">
            <AppPillButton
              size="sm"
              variant="ghost"
              onClick={() => setConfirmServiceAction(null)}
            >
              Cancel
            </AppPillButton>
            <AppPillButton
              size="sm"
              variant="loss"
              loading={
                confirmServiceAction !== null &&
                serviceBusyKey ===
                  `${confirmServiceAction.unit}:${confirmServiceAction.action}`
              }
              onClick={() => {
                if (confirmServiceAction) {
                  void handleServiceControl(
                    confirmServiceAction.unit,
                    confirmServiceAction.action,
                  );
                }
              }}
            >
              Confirm {confirmServiceAction?.action === 'kill' ? 'Kill' : 'Stop'}
            </AppPillButton>
          </div>
        </div>
      </AppSheet>

      {/* Typed Confirmation Modal */}
      <AppSheet
        isOpen={powerModal !== null}
        onClose={() => {
          setPowerModal(null);
          setConfirmText('');
        }}
        title={
          powerModal === 'reboot'
            ? 'Reboot Host Server'
            : powerModal === 'shutdown'
              ? 'Power Off Host Server'
              : 'Restart Meridian Service'
        }
        subtitle="Type the confirmation word below to execute this host action."
        placement="center"
        size="sm"
      >
        <div className="space-y-4">
          <p className="text-xs text-secondary">
            Type <strong className="font-mono text-primary">{requiredConfirmWord}</strong>{' '}
            to confirm.
          </p>
          <input
            type="text"
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            placeholder={requiredConfirmWord}
            aria-label={`Type ${requiredConfirmWord} to confirm`}
            className="h-10 w-full rounded-full border border-[var(--border-outline)] bg-[var(--surface-input)] px-3.5 font-mono text-base md:text-sm text-primary"
          />
          <div className="flex justify-end gap-2">
            <AppPillButton
              size="sm"
              variant="ghost"
              onClick={() => {
                setPowerModal(null);
                setConfirmText('');
              }}
            >
              Cancel
            </AppPillButton>
            <AppPillButton
              size="sm"
              variant="loss"
              loading={powerBusy}
              disabled={confirmText.trim().toUpperCase() !== requiredConfirmWord}
              onClick={() => void handleExecutePowerAction()}
            >
              Confirm {requiredConfirmWord}
            </AppPillButton>
          </div>
        </div>
      </AppSheet>
    </div>
  );
};

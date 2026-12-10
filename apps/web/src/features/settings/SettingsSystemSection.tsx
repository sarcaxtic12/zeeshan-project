import React, { useState } from 'react';
import {
  Activity,
  Database,
  Download,
  Server,
  Smartphone,
} from 'lucide-react';
import { GlassBadge, GlassButton, GlassVessel } from '../../components/glass';
import { SurfaceTile } from '../../design-system';
import { usePwaInstall } from '../../hooks/usePwaInstall';
import {
  apiGet,
  clearApiCache,
  getApiBaseUrl,
  getApiBaseUrlOverride,
  getWsUrl,
  setApiBaseUrlOverride,
  validateApiBaseUrl,
} from '../../lib/api';

export const SettingsSystemSection: React.FC = () => {
  const { canInstall, isStandalone, installOutcome, promptInstall } =
    usePwaInstall();

  const [apiUrlInput, setApiUrlInput] = useState(
    () => getApiBaseUrlOverride() ?? '',
  );
  const [healthStatus, setHealthStatus] = useState<string | null>(null);
  const [cacheNotice, setCacheNotice] = useState<string | null>(null);

  const handleSaveApiUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const checked = validateApiBaseUrl(apiUrlInput);
    if (!checked.valid) {
      setHealthStatus(
        'Invalid backend URL. Enter an empty value or an http:// or https:// origin (for example, https://meridian.example.ts.net).',
      );
      return;
    }
    setApiBaseUrlOverride(checked.normalized || null);
    setApiUrlInput(checked.normalized);
    setHealthStatus(
      checked.normalized
        ? `Saved backend URL override (${checked.normalized}).`
        : 'Cleared backend URL override (using same-origin API).',
    );
  };

  const handleTestHealth = async () => {
    setHealthStatus('Testing backend connection…');
    try {
      const res = await apiGet<{ ok?: boolean; status?: string }>(
        '/api/health',
        { skipCache: true },
      );
      setHealthStatus(
        res?.ok !== false
          ? `Connected (${res?.status ?? 'healthy'})`
          : 'Backend reported unhealthy',
      );
    } catch (err) {
      setHealthStatus(
        err instanceof Error ? `Failed: ${err.message}` : 'Connection failed',
      );
    }
  };

  const handleClearCache = () => {
    const count = clearApiCache();
    setCacheNotice(
      `Cleared ${count} cached offline response${count === 1 ? '' : 's'}.`,
    );
  };

  return (
    <div className="space-y-4">
      {/* Install App (Home Screen PWA) */}
      <GlassVessel
        padding="md"
        header={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Smartphone
                className="h-4 w-4 text-accent"
                aria-hidden="true"
              />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
                Install App (Home Screen)
              </h2>
            </div>
            {isStandalone && (
              <GlassBadge size="xs" tone="gain">
                Installed
              </GlassBadge>
            )}
          </div>
        }
      >
        <p className="text-xs text-secondary">
          Add Meridian to your phone Home Screen for quick app-like access even
          when offline.
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-3">
          {canInstall ? (
            <button
              type="button"
              onClick={() => void promptInstall()}
              className="coarse-hit-target inline-flex min-h-[42px] items-center gap-2 rounded-full bg-accent px-4 text-xs font-semibold text-accent-fg hover:bg-accent-hover"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Install Meridian
            </button>
          ) : (
            <div className="grid w-full grid-cols-1 gap-2.5 text-xs sm:grid-cols-2">
              <SurfaceTile tier="nested" padding="none" className="p-3">
                <div className="font-semibold text-primary">
                  Chrome / Edge (Phone &amp; Desktop)
                </div>
                <p className="mt-1 text-xs text-secondary">
                  Open the browser menu and select{' '}
                  <strong className="text-primary">Add to Home screen</strong>{' '}
                  or <strong className="text-primary">Install app</strong>.
                </p>
              </SurfaceTile>
              <SurfaceTile tier="nested" padding="none" className="p-3">
                <div className="font-semibold text-primary">
                  Safari (iPhone / iPad)
                </div>
                <p className="mt-1 text-xs text-secondary">
                  Tap <strong className="text-primary">Share</strong> and choose{' '}
                  <strong className="text-primary">Add to Home Screen</strong>.
                </p>
              </SurfaceTile>
            </div>
          )}
          {installOutcome === 'accepted' && !isStandalone && (
            <span className="text-xs font-medium text-gain-text">
              Install accepted — launch Meridian from your Home Screen.
            </span>
          )}
        </div>
      </GlassVessel>

      {/* Backend Endpoint Override & Local Cache Storage */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <GlassVessel
          padding="md"
          header={
            <div className="flex items-center gap-2">
              <Server className="h-4 w-4 text-accent" aria-hidden="true" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
                Custom Server Address
              </h2>
            </div>
          }
        >
          <form onSubmit={handleSaveApiUrl} className="space-y-2.5">
            <input
              type="url"
              value={apiUrlInput}
              onChange={(e) => setApiUrlInput(e.target.value)}
              placeholder="http://127.0.0.1:4100"
              aria-label="Custom backend API base URL"
              className="h-10 w-full rounded-full border border-[var(--border-outline)] bg-[var(--surface-input)] px-3.5 font-mono text-base md:text-xs text-primary placeholder:text-muted focus:border-accent focus:outline-none"
            />
            <div className="flex flex-wrap gap-2">
              <GlassButton type="submit" size="sm" variant="primary">
                Save Override
              </GlassButton>
              <GlassButton
                type="button"
                size="sm"
                variant="subtle"
                onClick={() => void handleTestHealth()}
              >
                Test Connection
              </GlassButton>
              <GlassButton
                type="button"
                size="sm"
                variant="subtle"
                onClick={() => {
                  setApiUrlInput('');
                  setApiBaseUrlOverride(null);
                  setHealthStatus('Reset to default same-origin (:4100) URL.');
                }}
              >
                Reset
              </GlassButton>
            </div>
          </form>

          <div className="mt-3 space-y-1 font-mono text-xs text-muted">
            <div>API: {getApiBaseUrl() || '(same-origin :4100)'}</div>
            <div>WS: {getWsUrl()}</div>
            {healthStatus && <div className="text-accent">{healthStatus}</div>}
          </div>
        </GlassVessel>

        <GlassVessel
          padding="md"
          header={
            <div className="flex items-center gap-2">
              <Database className="h-4 w-4 text-accent" aria-hidden="true" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
                Offline Cache Storage
              </h2>
            </div>
          }
        >
          <p className="text-xs text-secondary">
            Meridian saves recent real market prices on your device so pages
            stay readable if your connection drops — it never invents fake
            prices.
          </p>
          <div className="mt-4">
            <GlassButton
              size="sm"
              variant="subtle"
              leftIcon={<Activity className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={handleClearCache}
            >
              Clear Offline Cache
            </GlassButton>
          </div>
          {cacheNotice && (
            <p className="mt-2 text-xs font-medium text-accent">
              {cacheNotice}
            </p>
          )}
        </GlassVessel>
      </div>
    </div>
  );
};

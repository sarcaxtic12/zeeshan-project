import React, { useState } from 'react';
import { Activity, Database, Server } from 'lucide-react';
import { AppPillButton, FlatDataCard } from '../../design-system';
import {
  apiGet,
  getApiBaseUrl,
  getApiBaseUrlOverride,
  getWsUrl,
  purgeClientCaches,
  setApiBaseUrlOverride,
  validateApiBaseUrl,
} from '../../lib/api';
import { InstallGuideSection } from './InstallGuideSection';

export const SettingsSystemSection: React.FC = () => {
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

  const handleClearCache = async () => {
    await purgeClientCaches();
    setCacheNotice('Cleared cached offline API responses.');
  };

  return (
    <div className="space-y-4">
      <InstallGuideSection />

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FlatDataCard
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
              <AppPillButton type="submit" size="sm" variant="primary">
                Save Override
              </AppPillButton>
              <AppPillButton
                type="button"
                size="sm"
                variant="subtle"
                onClick={() => void handleTestHealth()}
              >
                Test Connection
              </AppPillButton>
              <AppPillButton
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
              </AppPillButton>
            </div>
          </form>

          <div className="mt-3 space-y-1 font-mono text-xs text-muted">
            <div>API: {getApiBaseUrl() || '(same-origin :4100)'}</div>
            <div>WS: {getWsUrl()}</div>
            {healthStatus && <div className="text-accent">{healthStatus}</div>}
          </div>
        </FlatDataCard>

        <FlatDataCard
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
            Meridian caches recent public market data on your device so pages
            stay readable if your connection drops — it never invents fake
            prices.
          </p>
          <div className="mt-4">
            <AppPillButton
              size="sm"
              variant="subtle"
              leftIcon={<Activity className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => void handleClearCache()}
            >
              Clear Offline Cache
            </AppPillButton>
          </div>
          {cacheNotice && (
            <p className="mt-2 text-xs font-medium text-accent">
              {cacheNotice}
            </p>
          )}
        </FlatDataCard>
      </div>
    </div>
  );
};

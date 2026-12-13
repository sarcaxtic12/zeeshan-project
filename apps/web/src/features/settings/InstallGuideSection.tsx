import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Info,
  MoreVertical,
  Share,
  Smartphone,
} from 'lucide-react';
import {
  AppPillButton,
  AppStatusBadge,
  FlatDataCard,
  SurfaceTile,
  showSnackbar,
} from '../../design-system';
import { usePwaInstall } from '../../hooks/usePwaInstall';

type InstallPlatform = 'ios_safari' | 'firefox_android' | 'chromium_desktop';

function detectInstallPlatform(): InstallPlatform {
  if (typeof navigator === 'undefined') {
    return 'chromium_desktop';
  }
  const ua = navigator.userAgent || '';
  const platform = navigator.platform || '';
  const maxTouchPoints =
    typeof navigator.maxTouchPoints === 'number' ? navigator.maxTouchPoints : 0;

  const isIos =
    /iPad|iPhone|iPod/i.test(ua) ||
    (platform === 'MacIntel' && maxTouchPoints > 1);
  if (isIos) {
    return 'ios_safari';
  }

  const isAndroid = /Android/i.test(ua);
  const isFirefox = /Firefox|FxiOS/i.test(ua);
  if (isAndroid && isFirefox) {
    return 'firefox_android';
  }

  return 'chromium_desktop';
}

export const InstallGuideSection: React.FC = () => {
  const { canInstall, isStandalone, installOutcome, promptInstall } =
    usePwaInstall();
  const [installing, setInstalling] = useState(false);

  const platform = useMemo<InstallPlatform>(() => detectInstallPlatform(), []);

  const handleInstallClick = async () => {
    if (!canInstall || installing) return;
    setInstalling(true);
    try {
      const accepted = await promptInstall();
      if (accepted) {
        showSnackbar({
          tone: 'gain',
          message: 'Meridian has been added to your device.',
        });
      }
    } finally {
      setInstalling(false);
    }
  };

  return (
    <FlatDataCard
      as="section"
      padding="md"
      data-testid="settings-install-guide"
      header={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Smartphone
              className="h-4 w-4 text-[var(--accent)]"
              aria-hidden="true"
            />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              Install App
            </h2>
          </div>
          {isStandalone ? (
            <AppStatusBadge
              tone="gain"
              size="sm"
              shape="capsule"
              icon={<CheckCircle2 className="h-3.5 w-3.5" />}
              data-testid="install-status-badge"
            >
              Installed
            </AppStatusBadge>
          ) : (
            <AppStatusBadge
              tone="neutral"
              size="sm"
              shape="capsule"
              data-testid="install-status-badge"
            >
              Browser Mode
            </AppStatusBadge>
          )}
        </div>
      }
    >
      {isStandalone ? (
        <SurfaceTile tier="nested" padding="sm" tone="gain" border="hairline">
          <div className="flex items-start gap-2.5">
            <CheckCircle2
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--gain-text)]"
              aria-hidden="true"
            />
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-semibold text-[var(--text-primary)]">
                Meridian is installed on this device
              </p>
              <p className="text-xs text-[var(--text-secondary)]">
                You are running in standalone app mode with full-screen
                navigation and native share support.
              </p>
            </div>
          </div>
        </SurfaceTile>
      ) : (
        <div className="space-y-3">
          <p className="text-xs text-[var(--text-secondary)]">
            Install Meridian to your home screen or desktop for faster launch,
            full-screen calm reading, and Android Share-to-Verify support.
          </p>

          {canInstall && (
            <div className="flex flex-wrap items-center gap-2.5">
              <AppPillButton
                variant="primary"
                size="sm"
                loading={installing}
                data-testid="install-meridian-btn"
                leftIcon={<Download className="h-3.5 w-3.5" />}
                onClick={() => void handleInstallClick()}
              >
                Install Meridian
              </AppPillButton>
              {installOutcome === 'dismissed' && (
                <span className="text-xs text-[var(--text-muted)]">
                  Install prompt dismissed. You can install anytime from here.
                </span>
              )}
            </div>
          )}

          {platform === 'ios_safari' && (
            <div className="space-y-2.5" data-testid="install-steps-ios">
              <SurfaceTile tier="nested" padding="sm" border="hairline">
                <div className="mb-2 flex items-center gap-2">
                  <Share
                    className="h-3.5 w-3.5 text-[var(--accent)]"
                    aria-hidden="true"
                  />
                  <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                    Install on iPhone or iPad (Safari)
                  </h3>
                </div>
                <ol className="list-decimal space-y-1.5 ps-4 text-xs text-[var(--text-secondary)]">
                  <li>
                    Tap the <strong className="text-[var(--text-primary)]">Share</strong> button in Safari&apos;s toolbar.
                  </li>
                  <li>
                    Scroll down and tap{' '}
                    <strong className="text-[var(--text-primary)]">
                      Add to Home Screen
                    </strong>
                    , then tap <strong className="text-[var(--text-primary)]">Add</strong>.
                  </li>
                  <li>
                    Open <strong className="text-[var(--text-primary)]">Meridian</strong> from your Home Screen.
                  </li>
                </ol>
              </SurfaceTile>

              <SurfaceTile
                tier="nested"
                padding="sm"
                tone="warn"
                border="hairline"
                data-testid="ios-storage-isolation-notice"
              >
                <div className="flex items-start gap-2">
                  <Info
                    className="mt-0.5 h-4 w-4 shrink-0 text-[var(--warn-text)]"
                    aria-hidden="true"
                  />
                  <div className="min-w-0 space-y-1">
                    <p className="text-xs font-semibold text-[var(--warn-text)]">
                      iOS Storage Isolation Notice
                    </p>
                    <p className="text-xs text-[var(--text-secondary)]">
                      On iOS, Safari and the Home Screen app maintain separate
                      cookies and local storage. You will need to sign in once
                      inside the installed Meridian app after adding it to your
                      Home Screen.
                    </p>
                  </div>
                </div>
              </SurfaceTile>
            </div>
          )}

          {platform === 'firefox_android' && (
            <SurfaceTile
              tier="nested"
              padding="sm"
              border="hairline"
              data-testid="install-steps-firefox-android"
            >
              <div className="mb-2 flex items-center gap-2">
                <MoreVertical
                  className="h-3.5 w-3.5 text-[var(--accent)]"
                  aria-hidden="true"
                />
                <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                  Install on Firefox for Android
                </h3>
              </div>
              <ol className="list-decimal space-y-1.5 ps-4 text-xs text-[var(--text-secondary)]">
                <li>
                  Tap the <strong className="text-[var(--text-primary)]">3-dot menu</strong> in the Firefox address bar.
                </li>
                <li>
                  Choose{' '}
                  <strong className="text-[var(--text-primary)]">Install</strong>{' '}
                  or{' '}
                  <strong className="text-[var(--text-primary)]">
                    Add to Home screen
                  </strong>
                  .
                </li>
              </ol>
            </SurfaceTile>
          )}

          {platform === 'chromium_desktop' && (
            <SurfaceTile
              tier="nested"
              padding="sm"
              border="hairline"
              data-testid="install-steps-chromium"
            >
              <div className="mb-2 flex items-center gap-2">
                <Download
                  className="h-3.5 w-3.5 text-[var(--accent)]"
                  aria-hidden="true"
                />
                <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                  Install in Chrome or Edge
                </h3>
              </div>
              <p className="text-xs text-[var(--text-secondary)]">
                Open your browser menu (or click the install icon in the address
                bar) and choose{' '}
                <strong className="text-[var(--text-primary)]">
                  Install app
                </strong>{' '}
                or{' '}
                <strong className="text-[var(--text-primary)]">
                  Add to Home screen
                </strong>
                .
              </p>
            </SurfaceTile>
          )}
        </div>
      )}
    </FlatDataCard>
  );
};

InstallGuideSection.displayName = 'InstallGuideSection';

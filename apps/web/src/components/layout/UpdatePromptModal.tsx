import React, { Suspense, lazy, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Download,
  Sparkles,
} from 'lucide-react';
import type { ReleaseEntry } from '@meridian/shared';
import {
  AppPillButton,
  AppSheet,
  AppStatusBadge,
  SurfaceTile,
  cn,
  uxMotion,
} from '../../design-system';

const ReleaseNotesMarkdown = lazy(() => import('./ReleaseNotesMarkdown'));

export interface UpdatePromptModalProps {
  isOpen: boolean;
  isMandatory: boolean;
  isUpdating: boolean;
  currentVersion: string;
  targetVersion: string | null;
  latestRelease: ReleaseEntry | null;
  earlierReleases: ReleaseEntry[];
  onApplyUpdate: () => void;
  onSnooze: () => void;
}

function formatReleaseDate(iso?: string): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export const UpdatePromptModal: React.FC<UpdatePromptModalProps> = ({
  isOpen,
  isMandatory,
  isUpdating,
  currentVersion,
  targetVersion,
  latestRelease,
  earlierReleases,
  onApplyUpdate,
  onSnooze,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [earlierOpen, setEarlierOpen] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setExpanded(false);
      setEarlierOpen(false);
    }
  }, [isOpen]);

  const resolvedTarget = targetVersion ?? latestRelease?.version ?? null;
  const formattedDate = formatReleaseDate(latestRelease?.releasedAt);
  const summaryText = latestRelease?.summary?.trim() || null;
  const markdownBody =
    latestRelease?.markdown?.trim() ||
    summaryText ||
    (resolvedTarget
      ? `Version v${resolvedTarget} includes stability, performance, and security updates.`
      : 'A new version of Meridian is ready to install.');

  const footerContent = (
    <div className="flex w-full items-center justify-between gap-3">
      <div>
        {!isMandatory && (
          <button
            type="button"
            onClick={onSnooze}
            disabled={isUpdating}
            data-testid="update-maybe-later-btn"
            className="coarse-hit-target text-xs font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--text-secondary)] hover:underline disabled:pointer-events-none disabled:opacity-45"
          >
            Maybe later
          </button>
        )}
      </div>
      <AppPillButton
        variant="primary"
        size="md"
        loading={isUpdating}
        onClick={onApplyUpdate}
        leftIcon={<Download className="h-4 w-4" />}
        data-testid="update-now-btn"
      >
        Update Now
      </AppPillButton>
    </div>
  );

  return (
    <AppSheet
      isOpen={isOpen}
      onClose={isMandatory ? () => {} : onSnooze}
      placement="center"
      size={expanded ? 'xl' : 'sm'}
      title={isMandatory ? 'Major Update Required' : 'App Update'}
      showCloseButton={!isMandatory}
      closeOnBackdrop={!isMandatory}
      closeOnEscape={!isMandatory}
      footer={footerContent}
    >
      <div className="space-y-3.5" data-testid="update-prompt-modal">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <AppStatusBadge
            tone={isMandatory ? 'critical' : 'accent'}
            icon={
              isMandatory ? (
                <AlertTriangle className="h-3.5 w-3.5" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )
            }
            data-testid="update-status-badge"
          >
            {isMandatory ? 'Required Major Update' : 'Update Available'}
          </AppStatusBadge>

          {formattedDate && (
            <span className="text-xs text-[var(--text-muted)]">
              {formattedDate}
            </span>
          )}
        </div>

        <SurfaceTile
          tier="nested"
          padding="none"
          className="flex items-center justify-between gap-2 px-3.5 py-2.5"
        >
          <span className="text-xs font-medium text-[var(--text-secondary)]">
            Version
          </span>
          <span
            data-testid="update-version-delta"
            className="font-mono text-sm font-semibold tabular-nums text-[var(--text-primary)]"
          >
            v{currentVersion} → {resolvedTarget ? `v${resolvedTarget}` : 'Latest'}
          </span>
        </SurfaceTile>

        {isMandatory ? (
          <div className="space-y-2.5">
            <SurfaceTile
              data-testid="mandatory-update-notice"
              tier="nested"
              tone="loss"
              border="subtle"
              padding="none"
              className="flex items-start gap-2.5 p-3 text-xs leading-relaxed text-[var(--loss-text)]"
            >
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0"
                aria-hidden="true"
              />
              <p>
                Breaking changes require updating to the latest major release before you can continue using Meridian.
              </p>
            </SurfaceTile>
            {summaryText && (
              <p className="text-sm leading-relaxed text-[var(--text-primary)]">
                {summaryText}
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            {summaryText && (
              <p className="text-sm leading-relaxed text-[var(--text-primary)]">
                {summaryText}
              </p>
            )}
            <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
              Some features may not work as expected until you update to the latest version.
            </p>
          </div>
        )}

        <div>
          <AppPillButton
            variant="ghost"
            size="xs"
            onClick={() => setExpanded((prev) => !prev)}
            rightIcon={
              expanded ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )
            }
            data-testid="update-read-more-btn"
          >
            {expanded ? 'Show less' : 'Read more'}
          </AppPillButton>
        </div>

        {expanded && (
          <div className="space-y-3" data-testid="update-release-notes-expanded">
            <SurfaceTile
              tier="nested"
              padding="none"
              className="p-4 text-sm leading-relaxed text-[var(--text-primary)] [&_h3]:mt-3 [&_h3]:mb-1.5 [&_h3:first-child]:mt-0 [&_h3]:text-sm [&_h3]:font-semibold [&_h3]:text-[var(--text-primary)] [&_p]:mb-2 [&_p:last-child]:mb-0 [&_ul]:mb-2 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:ps-5 [&_code]:rounded-badge [&_code]:bg-[var(--surface-default)] [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs"
            >
              <Suspense
                fallback={
                  <p className="text-xs text-[var(--text-muted)]">
                    Loading release notes…
                  </p>
                }
              >
                <ReleaseNotesMarkdown>{markdownBody}</ReleaseNotesMarkdown>
              </Suspense>
            </SurfaceTile>

            {earlierReleases.length > 0 && (
              <div className="space-y-2">
                <SurfaceTile
                  as="button"
                  tier="nested"
                  padding="none"
                  interactive
                  pressable
                  aria-expanded={earlierOpen}
                  data-testid="earlier-releases-toggle"
                  onClick={() => setEarlierOpen((prev) => !prev)}
                  className={cn(
                    'coarse-hit-target inline-flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-semibold',
                    uxMotion('micro'),
                  )}
                >
                  <span>Earlier releases ({earlierReleases.length})</span>
                  {earlierOpen ? (
                    <ChevronUp
                      className="h-4 w-4 shrink-0 text-[var(--text-muted)]"
                      aria-hidden="true"
                    />
                  ) : (
                    <ChevronDown
                      className="h-4 w-4 shrink-0 text-[var(--text-muted)]"
                      aria-hidden="true"
                    />
                  )}
                </SurfaceTile>

                {earlierOpen && (
                  <div className="space-y-2.5" data-testid="earlier-releases-list">
                    {earlierReleases.map((rel) => (
                      <SurfaceTile
                        key={rel.version}
                        tier="nested"
                        padding="sm"
                        className="space-y-2 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <AppStatusBadge
                              tone={rel.forceUpdate ? 'loss' : 'neutral'}
                              size="xs"
                            >
                              v{rel.version}
                            </AppStatusBadge>
                            {rel.summary && (
                              <span className="font-medium text-[var(--text-primary)]">
                                {rel.summary}
                              </span>
                            )}
                          </div>
                          {rel.releasedAt && (
                            <span className="text-xs text-[var(--text-muted)]">
                              {formatReleaseDate(rel.releasedAt)}
                            </span>
                          )}
                        </div>
                        {rel.markdown && (
                          <div className="text-xs leading-relaxed text-[var(--text-secondary)] [&_h3]:mt-2 [&_h3]:mb-1 [&_h3]:text-xs [&_h3]:font-semibold [&_h3]:text-[var(--text-primary)] [&_ul]:list-disc [&_ul]:space-y-0.5 [&_ul]:ps-4">
                            <Suspense
                              fallback={
                                <p className="text-xs text-[var(--text-muted)]">
                                  Loading release notes…
                                </p>
                              }
                            >
                              <ReleaseNotesMarkdown>
                                {rel.markdown}
                              </ReleaseNotesMarkdown>
                            </Suspense>
                          </div>
                        )}
                      </SurfaceTile>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </AppSheet>
  );
};

UpdatePromptModal.displayName = 'UpdatePromptModal';

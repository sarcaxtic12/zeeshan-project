import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, RotateCcw, Sparkles, Wand2 } from 'lucide-react';
import type {
  ColorblindPalette,
  ContrastLevel,
  CustomThemeConfig,
} from '@meridian/shared';
import {
  AppPillButton,
  AppPillSegmentedControl,
  AppSheet,
  AppStatusBadge,
  CUSTOM_THEME_STARTERS,
  DEFAULT_CUSTOM_THEME,
  SurfaceTile,
  cn,
  uxFocusRing,
  uxMotion,
  uxRadius,
} from '../../design-system';
import {
  autoBalanceCustomTheme,
  buildCustomThemeVariables,
  deriveAutoSurfaceFromCanvas,
  evaluateCustomThemeContrast,
  normalizeCustomThemeConfig,
} from '../../lib/customTheme';
import { HexColorWheel } from './HexColorWheel';

type ColorTier = 'canvas' | 'surface' | 'accent';

const TIER_META: Record<
  ColorTier,
  { label: string; helper: string }
> = {
  canvas: {
    label: 'Canvas',
    helper: 'App backdrop behind cards & feeds. Polarity adapts automatically.',
  },
  surface: {
    label: 'Surface',
    helper: 'Elevated Flat 2D card & panel fill separated subtly from Canvas.',
  },
  accent: {
    label: 'Accent',
    helper: 'Active pills, primary actions, links, and focus outlines.',
  },
};

export interface ThemeCustomizerSheetProps {
  isOpen: boolean;
  onClose: () => void;
  initialConfig: CustomThemeConfig;
  contrastLevel: ContrastLevel;
  colorblindPalette: ColorblindPalette;
  onPreview: (config: CustomThemeConfig | null) => void;
  onApply: (config: CustomThemeConfig) => void;
}

export const ThemeCustomizerSheet: React.FC<ThemeCustomizerSheetProps> = ({
  isOpen,
  onClose,
  initialConfig,
  contrastLevel,
  colorblindPalette,
  onPreview,
  onApply,
}) => {
  const [draft, setDraft] = useState<CustomThemeConfig>(() =>
    normalizeCustomThemeConfig(initialConfig),
  );
  const [activeTier, setActiveTier] = useState<ColorTier>('canvas');
  const appliedRef = useRef(false);
  const wasOpenRef = useRef(false);

  // Sync draft when sheet opens
  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      appliedRef.current = false;
      const startConfig = normalizeCustomThemeConfig(initialConfig);
      setDraft(startConfig);
      setActiveTier('canvas');
      onPreview(startConfig);
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, initialConfig, onPreview]);

  // Ensure transient preview is cleared if component unmounts while open
  useEffect(() => {
    return () => {
      if (wasOpenRef.current && !appliedRef.current) {
        onPreview(null);
      }
    };
  }, [onPreview]);

  const updateDraft = useCallback(
    (updater: (prev: CustomThemeConfig) => CustomThemeConfig) => {
      setDraft((prev) => {
        const next = normalizeCustomThemeConfig(updater(prev));
        onPreview(next);
        return next;
      });
    },
    [onPreview],
  );

  const handleTierColorChange = useCallback(
    (hex: string) => {
      updateDraft((prev) => ({
        ...prev,
        [activeTier]: hex,
      }));
    },
    [activeTier, updateDraft],
  );

  const handleAutoMatchSurface = useCallback(() => {
    updateDraft((prev) => ({
      ...prev,
      surface: deriveAutoSurfaceFromCanvas(prev.canvas),
    }));
  }, [updateDraft]);

  const handleAutoBalance = useCallback(() => {
    updateDraft((prev) => autoBalanceCustomTheme(prev));
  }, [updateDraft]);

  const handleResetDefault = useCallback(() => {
    updateDraft(() => ({
      canvas: DEFAULT_CUSTOM_THEME.canvas,
      surface: DEFAULT_CUSTOM_THEME.surface,
      accent: DEFAULT_CUSTOM_THEME.accent,
    }));
  }, [updateDraft]);

  const handleCancel = useCallback(() => {
    appliedRef.current = false;
    onPreview(null);
    onClose();
  }, [onClose, onPreview]);

  const handleApply = useCallback(() => {
    appliedRef.current = true;
    onApply(draft);
    onClose();
  }, [draft, onApply, onClose]);

  const previewBuild = useMemo(
    () =>
      buildCustomThemeVariables(draft, {
        contrastLevel,
        colorblindPalette,
      }),
    [draft, contrastLevel, colorblindPalette],
  );

  const contrastReport = useMemo(
    () => evaluateCustomThemeContrast(draft),
    [draft],
  );

  const previewVars = previewBuild.vars;
  const gradeTone =
    contrastReport.grade === 'AAA'
      ? 'gain'
      : contrastReport.grade === 'AA'
        ? 'accent'
        : 'warn';
  const gradeLabel =
    contrastReport.grade === 'WARN'
      ? 'Low Contrast'
      : `WCAG ${contrastReport.grade}`;

  return (
    <AppSheet
      isOpen={isOpen}
      onClose={handleCancel}
      title="Theme Studio"
      subtitle="Dial your own 3-tier color system"
      size="lg"
      placement="center"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <AppPillButton
            size="sm"
            variant="ghost"
            leftIcon={<RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={handleResetDefault}
          >
            Reset Default
          </AppPillButton>
          <div className="flex items-center gap-2">
            <AppPillButton size="sm" variant="subtle" onClick={handleCancel}>
              Cancel
            </AppPillButton>
            <AppPillButton
              size="sm"
              variant="primary"
              data-testid="apply-custom-theme-btn"
              leftIcon={<Check className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={handleApply}
            >
              Apply Theme
            </AppPillButton>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Live Miniature Preview Card */}
        <div
          data-testid="custom-theme-live-preview"
          style={{
            backgroundColor: previewVars['--surface-canvas'],
            borderColor: previewVars['--border-subtle'],
          }}
          className={cn('border p-3.5', uxRadius('card'))}
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <span
              style={{ color: previewVars['--text-muted'] }}
              className="text-xs font-semibold uppercase tracking-wider"
            >
              Live Preview · {previewBuild.isDark ? 'Dark' : 'Light'} Mode
            </span>
            <span
              style={{
                backgroundColor: previewVars['--accent'],
                color: previewVars['--accent-fg'],
              }}
              className={cn('px-2.5 py-0.5 text-xs font-semibold', uxRadius('pill'))}
            >
              Active Pill
            </span>
          </div>

          <div
            style={{
              backgroundColor: previewVars['--surface-default'],
              borderColor: previewVars['--border-subtle'],
            }}
            className={cn(
              'flex flex-wrap items-center justify-between gap-3 border px-3.5 py-2.5',
              uxRadius('nested'),
            )}
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span
                  style={{ color: previewVars['--text-primary'] }}
                  className="font-mono text-sm font-bold"
                >
                  NVDA
                </span>
                <span
                  style={{ color: previewVars['--text-secondary'] }}
                  className="truncate text-xs"
                >
                  NVIDIA Corp.
                </span>
              </div>
              <div
                style={{ color: previewVars['--text-muted'] }}
                className="text-xs"
              >
                Flat 2D elevated card surface
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span
                style={{ color: previewVars['--text-primary'] }}
                className="font-mono text-sm font-semibold tabular-nums"
              >
                $142.50
              </span>
              <span
                style={{
                  backgroundColor: previewVars['--gain-soft'],
                  color: previewVars['--gain-text'],
                }}
                className={cn(
                  'px-2 py-0.5 font-mono text-xs font-semibold tabular-nums',
                  uxRadius('pill'),
                )}
              >
                +2.34%
              </span>
            </div>
          </div>

          {/* Mini translucent floating dock preview */}
          <div className="mt-2.5 flex justify-center">
            <div
              style={{
                backgroundColor: previewVars['--control-toolbar-bg'],
                borderColor: previewVars['--hairline-border-hover'],
              }}
              className={cn(
                'inline-flex items-center gap-1.5 border px-2.5 py-1',
                uxRadius('pill'),
              )}
            >
              <span
                style={{
                  backgroundColor: previewVars['--accent'],
                  color: previewVars['--accent-fg'],
                }}
                className={cn('px-2 py-0.5 text-xs font-semibold', uxRadius('pill'))}
              >
                Home
              </span>
              <span
                style={{ color: previewVars['--text-secondary'] }}
                className="px-2 py-0.5 text-xs font-medium"
              >
                News
              </span>
              <span
                style={{ color: previewVars['--text-secondary'] }}
                className="px-2 py-0.5 text-xs font-medium"
              >
                Portfolio
              </span>
            </div>
          </div>
        </div>

        {/* 3-Tier Segmented Selector */}
        <AppPillSegmentedControl<ColorTier>
          size="sm"
          fullWidth
          ariaLabel="Custom theme color tier"
          value={activeTier}
          onChange={setActiveTier}
          options={[
            {
              value: 'canvas',
              label: 'Canvas',
              icon: (
                <span
                  aria-hidden="true"
                  style={{ backgroundColor: draft.canvas }}
                  className="h-3 w-3 rounded-full border border-[var(--border-strong)]"
                />
              ),
            },
            {
              value: 'surface',
              label: 'Surface',
              icon: (
                <span
                  aria-hidden="true"
                  style={{ backgroundColor: draft.surface }}
                  className="h-3 w-3 rounded-full border border-[var(--border-strong)]"
                />
              ),
            },
            {
              value: 'accent',
              label: 'Accent',
              icon: (
                <span
                  aria-hidden="true"
                  style={{ backgroundColor: draft.accent }}
                  className="h-3 w-3 rounded-full border border-[var(--border-strong)]"
                />
              ),
            },
          ]}
        />

        {/* Wheel + Tier Helpers & Live Accessibility Readout */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[210px_minmax(0,1fr)] sm:items-start">
          <HexColorWheel
            value={draft[activeTier]}
            onChange={handleTierColorChange}
            label={TIER_META[activeTier].label}
            size={188}
          />

          <div className="space-y-3">
            {/* Active Tier Info & Auto-Match Surface */}
            <SurfaceTile tier="nested" padding="sm" className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                  {TIER_META[activeTier].label} Tier
                </span>
                <span className="font-mono text-xs font-semibold text-[var(--text-primary)]">
                  {draft[activeTier]}
                </span>
              </div>
              <p className="text-xs text-[var(--text-secondary)]">
                {TIER_META[activeTier].helper}
              </p>
              {(activeTier === 'canvas' || activeTier === 'surface') && (
                <AppPillButton
                  size="sm"
                  variant="subtle"
                  leftIcon={<Sparkles className="h-3.5 w-3.5" aria-hidden="true" />}
                  onClick={handleAutoMatchSurface}
                >
                  Auto-Match Surface
                </AppPillButton>
              )}
            </SurfaceTile>

            {/* Live Contrast & Accessibility Readout */}
            <SurfaceTile tier="nested" padding="sm" className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                  Contrast Check
                </span>
                <AppStatusBadge
                  size="xs"
                  tone={gradeTone}
                  data-testid="custom-theme-contrast-grade"
                >
                  {gradeLabel}
                </AppStatusBadge>
              </div>

              <div className="grid grid-cols-3 gap-2 font-mono text-xs tabular-nums">
                <div>
                  <div className="text-[var(--text-muted)]">Canvas</div>
                  <div className="font-semibold text-[var(--text-primary)]">
                    {contrastReport.ratios.textOnCanvas.toFixed(1)}:1
                  </div>
                </div>
                <div>
                  <div className="text-[var(--text-muted)]">Card</div>
                  <div className="font-semibold text-[var(--text-primary)]">
                    {contrastReport.ratios.textOnSurface.toFixed(1)}:1
                  </div>
                </div>
                <div>
                  <div className="text-[var(--text-muted)]">Accent</div>
                  <div className="font-semibold text-[var(--text-primary)]">
                    {contrastReport.ratios.accentFgOnAccent.toFixed(1)}:1
                  </div>
                </div>
              </div>

              {contrastReport.issues.length > 0 && (
                <div className="space-y-2 border-t border-[var(--border-subtle)] pt-2">
                  <p className="text-xs font-medium text-[var(--warn-text)]">
                    {contrastReport.issues[0]}
                  </p>
                  <AppPillButton
                    size="sm"
                    variant="subtle"
                    data-testid="auto-balance-contrast-btn"
                    leftIcon={<Wand2 className="h-3.5 w-3.5" aria-hidden="true" />}
                    onClick={handleAutoBalance}
                  >
                    Auto-Balance Contrast
                  </AppPillButton>
                </div>
              )}
            </SurfaceTile>

            {/* Compact Quick-Starter Swatch Strip */}
            <div className="space-y-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                Quick Starters
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                {CUSTOM_THEME_STARTERS.map((starter) => {
                  const isActiveStarter =
                    draft.canvas === starter.canvas &&
                    draft.surface === starter.surface &&
                    draft.accent === starter.accent;
                  return (
                    <button
                      key={starter.id}
                      type="button"
                      title={starter.label}
                      aria-label={`Starter palette: ${starter.label}`}
                      aria-pressed={isActiveStarter}
                      onClick={() =>
                        updateDraft(() => ({
                          canvas: starter.canvas,
                          surface: starter.surface,
                          accent: starter.accent,
                        }))
                      }
                      style={{
                        background: `conic-gradient(${starter.canvas} 0deg 140deg, ${starter.surface} 140deg 260deg, ${starter.accent} 260deg 360deg)`,
                      }}
                      className={cn(
                        'coarse-hit-target h-9 w-9 shrink-0 cursor-pointer rounded-full border-2 shadow-[var(--shadow-tile)]',
                        isActiveStarter
                          ? 'border-[var(--accent)] ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--surface-elevated)]'
                          : 'border-[var(--border-strong)]',
                        uxMotion('micro'),
                        uxFocusRing(),
                      )}
                    />
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </AppSheet>
  );
};

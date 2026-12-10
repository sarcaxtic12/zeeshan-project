import React, { useMemo, useState } from 'react';
import { Monitor, Moon, Palette, Sparkles, Sun } from 'lucide-react';
import { GlassButton, GlassVessel } from '../../components/glass';
import {
  AppPillSegmentedControl,
  AppPillSwitch,
  SurfaceTile,
} from '../../design-system';
import { useTheme, type LocalThemeMode, type ResolvedTheme } from '../../hooks/useTheme';
import { isDarkHex } from '../../lib/customTheme';
import { ThemeCustomizerSheet } from './ThemeCustomizerSheet';

type QuickThemeMode = 'light' | 'dark' | 'system' | 'custom';

const THEME_DISPLAY_NAMES: Record<ResolvedTheme, string> = {
  daylight: 'Daylight Mist',
  sand: 'Soft Sand',
  twilight: 'Twilight Slate',
  midnight: 'Midnight Navy',
  emerald: 'Emerald Slate',
  obsidian: 'Warm Obsidian',
  oled: 'OLED Black',
  custom: 'Custom Studio',
};

function toQuickThemeMode(theme: LocalThemeMode): QuickThemeMode {
  if (theme === 'system') return 'system';
  if (theme === 'custom') return 'custom';
  if (theme === 'daylight' || theme === 'sand') return 'light';
  return 'dark';
}

export const SettingsAppearanceSection: React.FC = () => {
  const {
    settings,
    theme,
    resolvedTheme,
    setTheme,
    customTheme,
    setCustomTheme,
    previewCustomTheme,
    contrastLevel,
    setContrastLevel,
    colorblindPalette,
    setColorblindPalette,
    density,
    setDensity,
    reducedMotionOverride,
    updateSettings,
  } = useTheme();

  const [customizerOpen, setCustomizerOpen] = useState(false);

  const quickMode = useMemo(() => toQuickThemeMode(theme), [theme]);

  const handleQuickModeChange = (mode: QuickThemeMode) => {
    if (mode === 'light') {
      setTheme('daylight');
    } else if (mode === 'dark') {
      setTheme('obsidian');
    } else if (mode === 'system') {
      setTheme('system');
    } else {
      setTheme('custom');
    }
  };

  const resolvedLabel = THEME_DISPLAY_NAMES[resolvedTheme] ?? resolvedTheme;
  const statusCaption =
    theme === 'system'
      ? `Following device mode · Showing ${resolvedLabel}`
      : theme === 'custom'
        ? `Custom 3-Tier Studio · ${isDarkHex(customTheme.canvas) ? 'Dark' : 'Light'} polarity`
        : `Showing ${resolvedLabel}`;

  return (
    <div className="space-y-4">
      <GlassVessel
        padding="md"
        header={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-accent" aria-hidden="true" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
                Theme &amp; Colors
              </h2>
            </div>
            <GlassButton
              size="sm"
              variant="primary"
              data-testid="open-theme-customizer-btn"
              leftIcon={<Palette className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => setCustomizerOpen(true)}
            >
              Customize Colors
            </GlassButton>
          </div>
        }
      >
        <div className="space-y-4">
          {/* Active 3-Tier Swatch Summary */}
          <SurfaceTile
            tier="nested"
            padding="sm"
            className="flex flex-wrap items-center justify-between gap-3"
          >
            <div className="min-w-0">
              <div className="text-sm font-semibold text-primary">
                {resolvedLabel}
              </div>
              <div className="text-xs text-muted">{statusCaption}</div>
            </div>

            <div
              className="flex items-center gap-3"
              aria-label="Active theme color swatches"
            >
              <div className="flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-5 w-5 rounded-full border border-[var(--border-strong)] bg-[var(--surface-canvas)]"
                />
                <span className="text-xs text-secondary">Canvas</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-5 w-5 rounded-full border border-[var(--border-strong)] bg-[var(--surface-default)]"
                />
                <span className="text-xs text-secondary">Surface</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-5 w-5 rounded-full border border-[var(--border-strong)] bg-[var(--accent)]"
                />
                <span className="text-xs text-secondary">Accent</span>
              </div>
            </div>
          </SurfaceTile>

          {/* Clean 4-Way Quick Theme Switcher */}
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-secondary">
              Appearance Mode
            </div>
            <AppPillSegmentedControl<QuickThemeMode>
              size="sm"
              fullWidth
              ariaLabel="Theme mode"
              value={quickMode}
              onChange={handleQuickModeChange}
              options={[
                {
                  value: 'light',
                  label: 'Light',
                  icon: <Sun className="h-3.5 w-3.5" aria-hidden="true" />,
                },
                {
                  value: 'dark',
                  label: 'Dark',
                  icon: <Moon className="h-3.5 w-3.5" aria-hidden="true" />,
                },
                {
                  value: 'system',
                  label: 'System',
                  icon: <Monitor className="h-3.5 w-3.5" aria-hidden="true" />,
                },
                {
                  value: 'custom',
                  label: 'Custom',
                  icon: <Palette className="h-3.5 w-3.5" aria-hidden="true" />,
                },
              ]}
            />
          </div>
        </div>
      </GlassVessel>

      <GlassVessel
        padding="md"
        header={
          <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
            Display &amp; Accessibility
          </h2>
        }
      >
        <div className="space-y-2.5">
          <AppPillSwitch
            checked={Boolean(settings.alwaysBlackSystemBars)}
            onChange={(checked) => {
              updateSettings({ alwaysBlackSystemBars: checked });
            }}
            label="Always Black System Bars"
            description="Keep mobile top status bar and bottom gesture bar black even on light themes"
          />

          <SurfaceTile
            tier="nested"
            padding="none"
            className="flex flex-col gap-2.5 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div>
              <div className="text-sm font-medium text-primary">
                Spacing Density
              </div>
              <div className="text-xs text-muted">
                Adjust how compact cards and tables appear
              </div>
            </div>
            <div className="w-full sm:w-auto sm:min-w-[260px]">
              <AppPillSegmentedControl
                size="sm"
                fullWidth
                ariaLabel="Layout density"
                value={density}
                onChange={setDensity}
                options={[
                  { value: 'compact', label: 'Compact' },
                  { value: 'comfortable', label: 'Comfortable' },
                  { value: 'spacious', label: 'Spacious' },
                ]}
              />
            </div>
          </SurfaceTile>

          <AppPillSwitch
            checked={contrastLevel === 'high'}
            onChange={(checked) =>
              setContrastLevel(checked ? 'high' : 'standard')
            }
            label="High Contrast"
            description="Sharpens borders and increases text contrast across all views"
          />

          <AppPillSwitch
            checked={colorblindPalette === 'blue_orange'}
            onChange={(checked) =>
              setColorblindPalette(checked ? 'blue_orange' : 'default')
            }
            label="Colorblind-Safe (Blue/Orange)"
            description="Uses blue and orange accents instead of green and red in charts"
          />

          <AppPillSwitch
            checked={reducedMotionOverride}
            onChange={(checked) => {
              updateSettings({ reducedMotionOverride: checked });
            }}
            label="Reduce motion animations"
            description="Turns off transitions and motion effects across the app"
          />
        </div>
      </GlassVessel>

      <ThemeCustomizerSheet
        isOpen={customizerOpen}
        onClose={() => setCustomizerOpen(false)}
        initialConfig={customTheme}
        contrastLevel={contrastLevel}
        colorblindPalette={colorblindPalette}
        onPreview={previewCustomTheme}
        onApply={(nextConfig) => {
          setCustomTheme(nextConfig, { activate: true });
        }}
      />
    </div>
  );
};

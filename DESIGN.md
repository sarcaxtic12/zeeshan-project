# Meridian V2 — Pill-First Financial Workstation Design System (`DESIGN.md`)

> **Authoritative UI Architecture Reference.** Defines the Pill-First Flat 2D & Two-Layer Elevation UI architecture.
> All visual tokens, primitives, accessibility modes, and UI lint/E2E gates documented here are grounded directly in `tokens/*.tokens.json`, `apps/web/src/design-system/`, `apps/web/src/styles/tokens.css`, `scripts/build-tokens.mjs`, `scripts/check-contrast.mjs`, `scripts/lint-ui-tokens.mjs`, and `apps/web/e2e/audit.spec.ts`.

---

## 1. Core Architectural Principle: Two-Layer Elevation Boundary

Meridian separates its interface into two strict elevation layers so financial data stays crisp, high-contrast, and stutter-free on every device while primary navigation docks remain lightweight and legible:

1. **Content Layer (`[data-layer="content"]`) — 100% Opaque Flat 2D**
   - Applies to all data cards (`FlatDataCard`), tables, charts, calm reading wells (`.lg-reading-well`), sheets/modals (`AppSheet`), snackbar notifications (`AppSnackbarHost`), empty/error states, and auth/unlock gates.
   - Surfaces use strictly opaque tonal elevation steps (`--surface-lowest`, `--surface-canvas`, `--surface-low`, `--surface-default`, `--surface-elevated`, `--surface-high`, `--surface-highest`) with crisp 1px borders (`--border-subtle`, `--hairline-border`).
   - **Zero `backdrop-filter` / `backdrop-blur`** is permitted anywhere on the Content Layer.

2. **Control Layer (`[data-layer="control"]` / `.control-toolbar-surface`) — Scoped Floating Docks Only**
   - Strictly restricted to floating navigation docks/toolbars (`AppFloatingToolbar` used inside `GlassPillDock` for the sticky desktop top bar and fixed mobile bottom bar).
   - Uses subtle backdrop translucency (`backdrop-filter: blur(var(--control-toolbar-blur)) saturate(140%)`, `12px`) over tinted `--control-toolbar-bg`.
   - **Automatic Opaque Fallbacks:** Under `@media (prefers-reduced-transparency: reduce)`, `@media (forced-colors: active)`, or `[data-contrast="high"]`, `.control-toolbar-surface` automatically degrades to `background-color: var(--surface-default)` and `backdrop-filter: none`.

3. **Permanently Banned Patterns**
   - Zero JS spring/physics animation loops (`useLiquidSpring`), zero DOM-measured sliding droplets (`useDropletMorph`), zero specular rim/sheen overlays, and zero ambient mist canvases.
   - Zero hardcoded `#hex` colors or raw Tailwind palette classes (`bg-slate-*`, `text-white`, etc.) in non-test TS/TSX; zero `transition-all`; zero arbitrary `rounded-[...]` radii; zero sub-12px (`text-[8px]`–`text-[11px]`) utilities.

---

## 2. 3-Tier Geometry Hierarchy (Anti-Pill-Soup)

Capsule rounding is reserved for interactive controls and navigation so dense financial tables and news cards never dissolve into "pill soup":

| Tier | Role | Radius Token / Class | Primitives & Usage |
|---|---|---|---|
| **Tier 1: Capsule Controls** | Navigation docks, buttons, segmented controls, tabs, switches, snackbars | `--radius-pill` (`9999px`, `rounded-full`) | `AppPillButton`, `AppPillTabs`, `AppPillSegmentedControl`, `AppPillSwitch`, `AppFloatingToolbar`, `AppSnackbarHost`. `AppPillButton` applies optical horizontal padding asymmetry (`ps-2.5` / `ps-3` / `pe-2.5` / `pe-3`) when icons hug inner curved edges. |
| **Tier 2: Opaque Containers & Sheets** | Data cards, reading wells, and modal/drawer overlays | `--radius-card` (`16px`, `rounded-2xl`), `--radius-well` (`8px`, `rounded-lg`), `--radius-sheet` (`28px` token; `rounded-3xl` / `rounded-t-3xl` / `sm:rounded-s-3xl` classes) | `FlatDataCard` (16px card), `.lg-reading-well` (8px concentric inner reading well inside padded cards), `AppSheet` (centered/bottom/right overlays). |
| **Tier 3: Static Status Badges** | Inline severity, impact, match %, surprise, provenance, and entity metadata | `--radius-badge` (`4px`, `rounded`) | `AppStatusBadge` defaults to `shape="rounded"` (`4px`) beside capsule controls; `capsule` and `orb` shapes remain available when explicitly intentional. Minimum font size floor is `12px` (`text-xs`). |

---

## 3. W3C DTCG 2025.10 Token Pipeline

Design tokens live in `tokens/*.tokens.json` using W3C Design Tokens Community Group (DTCG) format with OKLCH perceptual colors and gamut-mapped sRGB hex fallbacks:

- **Source Files (`tokens/`):**
  - `primitive.tokens.json` — Raw OKLCH/hex palettes (`light`, `dark`, `oled`), radii (`none` `0px` → `pill` `9999px`), spacing (`4px`–`24px`), state opacities, and standard motion timings. Never referenced directly in feature screens.
  - `semantic.light.tokens.json` — Daylight Mist semantic surfaces, inks, borders, accent, financial, and chart tokens.
  - `semantic.dark.tokens.json` — Twilight Slate semantic tokens.
  - `semantic.oled.tokens.json` — True-black (`#000000`) surface overrides for OLED displays.
  - `semantic.high-contrast.tokens.json` — `[data-contrast="high"]` and `@media (prefers-contrast: more)` border and ink overrides.
  - `semantic.cvd.tokens.json` — `[data-palette="blue_orange"]` colorblind-safe gain (blue) and loss (orange) semantic overrides.
  - `semantic.density.tokens.json` — `[data-density="compact | comfortable | spacious"]` card padding, section gap, and row vertical padding scales.
  - `component.pill.tokens.json` — Component-scoped pill paddings (`--pill-sm/md/lg-pad-*`), card/well/sheet/badge radii, and `--control-toolbar-blur` (`12px`).

- **Token Compiler (`npm run tokens:build` → `scripts/build-tokens.mjs`):**
  - Validates strictly downward DTCG alias resolution (`semantic` / `component` → `primitive`).
  - Emits `apps/web/src/styles/tokens.generated.css` (progressive `@supports (color: oklch(0 0 0))` blocks + sRGB hex fallbacks) and `apps/web/src/design-system/tokens.ts` (`THEME_META_COLORS`, `TOKEN_SURFACE_HEX`, `DESIGN_RADII_PX`).
  - `apps/web/src/styles/tokens.css` imports `tokens.generated.css` and adds compatibility aliases (`--bg-*`, `--glass-*`, `--shadow-*`), typography defaults, `.control-toolbar-surface`, `.coarse-hit-target`, `.meridian-select`, `:focus-visible`, and reduced-motion rules.
  - `apps/web/tailwind.config.ts` maps semantic Tailwind color, radius, font, and shadow utilities directly to those CSS variables.

- **Contrast Gate (`npm run tokens:check` → `scripts/check-contrast.mjs`):**
  - Uses `colorjs.io` to verify foreground/background pairs across **7 mode matrices** (`light`, `dark`, `oled`, `light_hc`, `dark_hc`, `light_cvd`, `dark_cvd`) against both **WCAG 2.2 AA** (`>= 4.5:1` text; `>= 3.0:1` SC 1.4.11 input outline) and **APCA Lc** perceptual lightness contrast thresholds.

---

## 4. Theme, Accessibility & Responsive Ergonomics

Managed via `apps/web/src/hooks/useTheme.ts` and pre-applied before first paint in `apps/web/index.html` (`[data-booting="true"]` disables transitions on cold start to prevent flash):

- **Theme Modes (`data-theme`):**
  - **Daylight Mist (`daylight`, default):** Clean light canvas (`#F7F8FA`).
  - **Soft Sand (`sand`):** Warm light paper canvas (`#F6F2EA`).
  - **Twilight Slate (`twilight`):** Soft dark slate (`#0F1115`).
  - **Midnight Navy (`midnight`):** Deep navy dark canvas (`#0A101D`).
  - **Emerald Slate (`emerald`):** Deep forest slate (`#091412`).
  - **Warm Obsidian (`obsidian`):** Warm charcoal (`#12100E`).
  - **OLED Black (`oled`):** Pure black canvas (`#000000`) with stepped dark cards.
  - **System Match OS (`system`):** Dynamically resolves to `daylight` or `twilight` via `prefers-color-scheme: dark`.
  - **Mobile System Bars:** PWA manifest defaults `theme_color` and `background_color` to `#000000`; all dark themes force `#000000` top/bottom system bars, with an opt-in `alwaysBlackSystemBars` switch in Settings for light themes.
- **High Contrast (`data-contrast="high"` & `@media (prefers-contrast: more)`):** Strengthens subtle/strong borders, elevates secondary/muted ink contrast, and forces `.control-toolbar-surface` to 100% opaque `--surface-default`.
- **Colorblind-Safe Financial Palette (`data-palette="blue_orange"`):** Replaces green/red gain/loss tokens with blue (`#1D4ED8` light / `#7DD3FC` dark) and orange (`#C2410C` light / `#FDBA74` dark) across badges, deltas, and charts.
- **Spacing Density (`data-density`):** `compact` (`12px` pad / `12px` gap / `6px` row py), `comfortable` (default `16px` / `20px` / `10px`), and `spacious` (`24px` / `28px` / `14px`).
- **Keyboard & OS Forced Colors:**
  - Two-tone dual-contrast `:focus-visible` ring (`outline: 2px solid var(--accent); outline-offset: 2px; box-shadow: 0 0 0 2px var(--surface-canvas);`).
  - `@media (forced-colors: active)` switches focus outline to `3px solid Highlight` and disables toolbar blur.
  - `@media (prefers-reduced-motion: reduce)` and `:root.reduced-motion` collapse transitions/animations cleanly.
- **Mobile & Touch Safety:**
  - **Touch-Safe Hover Gating:** `.pill-hover-surface` and `.pill-hover-accent` apply `:hover` only inside `@media (hover: hover) and (pointer: fine)` to eliminate sticky hover states on touchscreens.
  - **Coarse Touch Expansion (`.coarse-hit-target`):** Under `@media (any-pointer: coarse)`, `::after` expands interactive hitboxes to at least `48×48px` without bloating compact desktop density.
  - **Mobile Input Floor (`>= 16px`):** Inputs and selects (`.meridian-select` and inline page fields) use `text-base md:text-sm` / `text-base md:text-xs` so mobile iOS/Android browsers never auto-zoom on focus.

---

## 5. Universal Control Selection Matrix & Component API Reference

Meridian enforces **100% component-level UI uniformity**. Every toggle, switch, segmented selector, tab strip, status badge, card, sheet, snackbar, empty state, and error alert across `apps/web/src/pages/` and `apps/web/src/components/` MUST use a canonical primitive from `apps/web/src/design-system/index.ts` (or its thin `Glass*` compatibility wrapper in `apps/web/src/components/glass/index.ts`).

### 5.1 Universal Control Selection Matrix (Decision Rules for Future AIs)

Choose the exact primitive based on user intent and ARIA semantics — never hand-roll `<button aria-pressed>`, `<input type="checkbox">`, `<input type="radio">`, or custom segmented `<div>` groups:

| UI Pattern / User Intent | Canonical Component | ARIA Role & Keyboard | When to Use & Codebase Examples |
|---|---|---|---|
| **Boolean on/off setting row** (with title + optional description) | `AppPillSwitch` (`variant="card"`, default) | `role="switch"`, `aria-checked`, Space/Enter | Persistent settings & preferences rows (e.g. `SettingsPage` High Contrast, Colorblind-Safe, Reduce Motion, Chart overlays default, Quiet Hours, Discord category toggles; `WatchlistAlertsPage` alert notifications). |
| **Compact inline boolean switch** (inside a dense toolbar or table header) | `AppPillSwitch` (`variant="inline"`) | `role="switch"`, `aria-checked`, Space/Enter | Compact inline on/off switches where a full card row is too tall (`h-6 w-10` capsule + `text-xs` label + `sr-only` description). |
| **Mutually exclusive 2–8 option mode, filter, or range selector** (single active value, does NOT switch tabpanels) | `AppPillSegmentedControl` | `role="radiogroup"` / `role="radio"`, `aria-checked`, Arrow/Home/End | Mode/view/range/filter switches: `HistoricalChart` (`1D`..`MAX` range, `Line`/`Candlestick`), `PositionCalculator` (`Shares`/`Amount`), `FundPortfolioChart` (`Bars`/`Map`), `NewsFeed` (`All`/`Bullish`/`Neutral`/`Bearish`), `SettingsPage` (`Spacing Density`, `Primary Currency`, `Alert Sensitivity`), `MarketOverviewPage` universe filter. |
| **View/section tab strip** (switches visible tab panels) | `AppPillTabs` | `role="tablist"` / `role="tab"`, `aria-selected`, ArrowLeft/Right/Home/End | Switching content panels: `StockDetailPage` (`Overview` / `News` / `SEC 8-K` / `Smart Money`), `SmartMoneyPage` (`SEC 8-K` / `Insiders` / `13F Funds`), `SettingsPage` (`Settings` / `Admin Portal`), `AdminPage` (`Users` / `Activity Logs`), `LoginPage` (`Log In` / `Create Account`). |
| **Independent toggle pill / multi-select filter / star / feedback / show-hide** | `AppPillButton` with `active={boolean}` + optional `activeTone` | `<button aria-pressed="true\|false">` | Independent on/off pills that can coexist or act on one item: `HistoricalChart` (`SMA 50`, `SMA 200`, `Drawdowns`, `Catalysts`, `Compare`), `NewsCard` / `NewsPage` (`Useful`, `Mute 6h`, `False Alarm`, catalyst topic filters), `MarketOverviewPage` / `StockDetailPage` (`Watch` star toggle), `SettingsPage` (theme selector cards), `UnlockPage` (show/hide passphrase), `PositionCalculator` (USD/CAD + preset quantities). |
| **One-shot action / submit / icon button** | `AppPillButton` (omit `active`) | `<button>` (`aria-pressed` omitted) | Primary/secondary CTAs, form submits, refresh, backup, add/delete actions, modal triggers (`loading` preserves button width via invisible label + centered spinner). |
| **Static read-only metadata / status indicator** | `AppStatusBadge` | `<span>` (non-interactive) | Severity, impact, relevancy %, surprise factor, provenance (`Live` / `Cached` / `Unavailable`), entity match, user status. Defaults to `shape="rounded"` (`4px`) to prevent pill soup next to capsule buttons. |
| **Opaque data container / chart / table / calm reading surface** | `FlatDataCard` | `data-layer="content"` | All cards, metric panels, tables, charts, news cards, and auth/gate containers. Set `readingWell` to wrap body copy in `.lg-reading-well` (`rounded-lg` 8px inner well). Zero `backdrop-filter`. |
| **Floating navigation dock** (sticky desktop top bar / mobile bottom bar) | `AppFloatingToolbar` (via `GlassPillDock`) | `data-layer="control"` + `.control-toolbar-surface` | **Strictly** top-level navigation docks. Only surface allowed to apply `--control-toolbar-blur` (`12px`), with automatic opaque fallback under `reduced-transparency`, `high-contrast`, and `forced-colors`. |
| **Modal dialog or slide-over drawer** | `AppSheet` | `role="dialog"`, `aria-modal="true"`, focus trap, Escape/backdrop close, `data-layer="content"` | Command Palette (`Ctrl/Cmd+K`), Add/Edit Portfolio Position, Add Custom Ticker, detail drawers. Supports `placement="center" \| "right" \| "bottom"`. |
| **Transient confirmation & 6-second Undo toast** | `AppSnackbarHost` + `useSnackbar` (`showSnackbar`) | `role="status"` / `aria-live="polite"`, `data-layer="content"` | Reversible/destructive actions (watchlist removal, alert dismissal/deletion, position delete, noise blocklist removal). Default `durationMs: 6000`, pauses on hover/focus. |
| **Zero-data or filtered-empty state** | `EmptyState` | Semantic container + primary/secondary `AppPillButton` | Empty watchlist, empty portfolio, zero search matches, no filings/alerts. |
| **Recoverable section error** | `InlineError` | `role="alert"` + optional `AppPillButton` retry | Failed API section fetches, 401/403/429/500 inline feedback with optional `onRetry`. |

### 5.2 Canonical Primitives API Reference (`apps/web/src/design-system/index.ts`)

- **`AppPillSwitch`** (`AppPillSwitch.tsx`):
  - `AppPillSwitchVariant = 'card' | 'inline'` (default `'card'`).
  - Props: `{ checked: boolean; onChange: (checked: boolean) => void; label: React.ReactNode; description?: React.ReactNode; variant?: AppPillSwitchVariant; disabled?: boolean; id?: string; className?: string; 'data-testid'?: string }`.
  - Behavior: `'card'` renders a full `rounded-xl` surface row (`h-7 w-12` capsule track, visible description). `'inline'` renders a compact `inline-flex` row (`h-6 w-10` capsule track, `text-xs` label, `sr-only` description if supplied, `data-variant="inline"`). Both enforce `role="switch"`, `coarse-hit-target`, and `motion-reduce:transition-none`.
- **`AppPillSegmentedControl<T extends string>`** (`AppPillSegmentedControl.tsx`):
  - `AppSegmentOption<T>`: `{ value: T; label: React.ReactNode; icon?: React.ReactNode; badge?: React.ReactNode; count?: number; disabled?: boolean; title?: string }`.
  - Props: `{ options: readonly AppSegmentOption<T>[]; value: T; onChange: (value: T) => void; size?: 'sm' | 'md'; fullWidth?: boolean; ariaLabel?: string; className?: string; 'data-testid'?: string }`.
  - Behavior: `role="radiogroup"` + `role="radio"` (`aria-checked`), full `ArrowLeft/Right/Up/Down`, `Home`, `End` roving keyboard navigation, `size="sm"` (`h-8`, `ps-2.5` with icon) optimized for compact 2-way icon+label toggles.
- **`AppPillTabs<T extends string>`** (`AppPillTabs.tsx`):
  - Props: Same option contract (`AppSegmentOption<T>`) with `size?: 'sm' | 'md'`, `fullWidth?: boolean`, `ariaLabel?: string`, `className?: string`, `'data-testid'?: string`.
  - Behavior: `role="tablist"` + `role="tab"` (`aria-selected`), `ArrowLeft/Right`, `Home`, `End` keyboard navigation.
- **`AppPillButton`** (`AppPillButton.tsx`):
  - `AppPillButtonVariant = 'glass' | 'primary' | 'subtle' | 'gain' | 'loss' | 'warn' | 'ghost'` (default `'glass'`).
  - `AppPillButtonShape = 'capsule' | 'circle'` (default `'capsule'`).
  - `AppPillButtonSize = 'xs' | 'sm' | 'md' | 'lg'` (default `'md'`).
  - `AppPillButtonActiveTone = 'accent' | 'gain' | 'loss' | 'warn'`.
  - Props: Extends `React.ButtonHTMLAttributes<HTMLButtonElement>` with `variant?`, `shape?`, `size?`, `loading?`, `leftIcon?`, `rightIcon?`, `active?`, `activeTone?`, `spinnerTestId?`.
  - Behavior: `aria-pressed` is omitted when `active` is `undefined`, `"false"` when `active={false}`, and `"true"` when `active={true}`. Active styling uses `activeTone` if specified, else preserves `gain`/`loss`/`warn`/`primary` semantic tones or applies `--accent-soft`/`--accent` for `glass`/`subtle`/`ghost`. Suppresses `.pill-hover-surface` while active so hover never washes out active state; applies optical icon padding asymmetry (`ps-2`/`pe-2` for `xs`, `ps-2.5`/`pe-2.5` for `sm`, `ps-3`/`pe-3` for `md`/`lg`); preserves width during `loading`.
- **`AppStatusBadge`** (`AppStatusBadge.tsx`):
  - `AppBadgeTone = 'neutral' | 'accent' | 'gain' | 'loss' | 'warn' | 'critical'`; `AppBadgeShape = 'rounded' | 'capsule' | 'orb'` (default `'rounded'`); `AppBadgeSize = 'xs' | 'sm' | 'md'`; `AppBadgeVariant = 'default' | 'severity' | 'impact' | 'relevancy' | 'surprise' | 'provenance' | 'entity'`.
  - Props: Extends `HTMLAttributes<HTMLSpanElement>` with `tone?`, `shape?`, `size?`, `variant?`, `value?`, `dot?`, `pulse?`, `icon?`, `'data-testid'?`. Exports `resolveStatusTone(variant, explicitTone, value)`. Minimum font size floor is `12px` (`text-xs`) across all sizes.
- **`FlatDataCard`** (`FlatDataCard.tsx`):
  - Props: Extends `HTMLAttributes<HTMLElement>` with `as?: 'div' | 'section' | 'article' | 'aside' | 'header'`, `variant?: 'default' | 'elevated' | 'subtle'`, `padding?: 'none' | 'sm' | 'md' | 'lg'`, `tone?: 'neutral' | 'gain' | 'loss' | 'accent' | 'warn'`, `readingWell?: boolean`, `readingWellClassName?: string`, `header?`, `footer?`, `interactive?: boolean`. Always emits `data-layer="content"`.
- **`AppFloatingToolbar`** (`AppFloatingToolbar.tsx`):
  - Props: Extends `HTMLAttributes<HTMLDivElement>` with `as?: 'div' | 'nav' | 'header'`, `padding?: 'none' | 'sm' | 'md'`. Always emits `data-layer="control"` and `.control-toolbar-surface`.
- **`AppSheet`** (`AppSheet.tsx`):
  - Props: `{ isOpen: boolean; onClose: () => void; title?; subtitle?; placement?: 'center' | 'right' | 'bottom'; size?: 'sm' | 'md' | 'lg' | 'xl'; footer?; showCloseButton?: boolean; closeOnBackdrop?: boolean; closeOnEscape?: boolean; className?; ariaLabel?; children }`. Always emits `data-layer="content"`, traps focus, restores previous focus on close.
- **`AppSnackbarHost` & `useSnackbar`** (`AppSnackbar.tsx`, `useSnackbar.ts`):
  - Exports `AppSnackbarHost`, `useSnackbar()`, `showSnackbar({ message, tone?: 'neutral' | 'gain' | 'warn' | 'loss', actionLabel?, onAction?, durationMs?: 6000 })`, `dismissSnackbar()`, `pauseSnackbarTimer()`, `resumeSnackbarTimer()`.
- **`EmptyState`** (`EmptyState.tsx`) & **`InlineError`** (`InlineError.tsx`):
  - `EmptyState`: `{ icon?, title, description?, actionLabel?, onAction?, secondaryActionLabel?, onSecondaryAction?, className?, 'data-testid'? }`.
  - `InlineError`: `{ title?, message, onRetry?, retryLabel?, retrying?, className?, 'data-testid'? }`.

### 5.3 Legacy `Glass*` Compatibility Wrapper Map (`apps/web/src/components/glass/index.ts`)

Existing `Glass*` imports across pages remain valid and delegate directly to the canonical Flat 2D / Two-Layer primitives (new code should import directly from `apps/web/src/design-system`):

| Legacy Wrapper | Delegates To | Notes |
|---|---|---|
| `GlassVessel` | `FlatDataCard` | Preserves `variant`, `padding`, `tone`, `readingWell` (`data-layer="content"`). |
| `GlassButton` | `AppPillButton` | Re-exports `GlassButtonActiveTone` (`AppPillButtonActiveTone`), full `active` + `activeTone` support. |
| `GlassBadge` | `AppStatusBadge` | Adds semantic label formatting for `severity`, `impact`, `relevancy`, `surprise`, `provenance`, `entity`. |
| `GlassSegmentedPill` | `AppPillTabs` (`mode="tabs"`) or `AppPillSegmentedControl` (`mode="segmented"`) | Preserves segmented/tabs ergonomics. |
| `GlassPillDock` | `AppFloatingToolbar` | Responsive sticky desktop top dock + fixed mobile bottom thumb dock (`data-layer="control"`). |
| `GlassSheet` | `AppSheet` | Centered/right/bottom opaque overlay with focus trap (`data-layer="content"`). |
| `GlassOrb` | Domain visualization | Radial SVG progress/status ring (Market Clock, Gemini Quota, Server Pulse, Portfolio allocation, Earnings countdown, Live AI Analysis spinner). |
| `BubbleMarketMap` | Domain visualization | Deterministic circle-packed SVG market-cap map (`computePackedBubbles`). |

### 5.4 Permanently Forbidden UI Patterns (Zero-Tolerance Uniformity Rules)

1. **Zero raw form toggle elements:** Never write `<input type="checkbox">` or `<input type="radio">` in `apps/web/src/`. Use `AppPillSwitch` or `AppPillSegmentedControl`.
2. **Zero hand-rolled toggle buttons or segmented `<div>`s:** Never write `<button aria-pressed={...}>`, custom `role="switch"`, custom `role="radiogroup"`, or custom `role="tablist"` outside `apps/web/src/design-system/`.
3. **Zero content-layer blur:** Never apply `backdrop-filter` or `backdrop-blur-*` anywhere outside `.control-toolbar-surface` in `tokens.css`.
4. **Zero raw visual literals:** Never use hardcoded `#hex` colors, raw Tailwind palette classes (`bg-slate-*`, `text-white`, `bg-emerald-*`, etc.), `transition-all`, arbitrary `rounded-[...]` radii, or sub-12px font utilities (`text-[8px]`–`text-[11px]`) in non-test TS/TSX.
5. **Zero JS physics or optical gimmicks:** Never reintroduce `requestAnimationFrame` spring loops, DOM-measured sliding droplets, SVG specular rim filters, or ambient mist canvases.

---

## 6. Plain-English UX & Financial Numeric Standards

- **Plain-English Copy:** User-facing labels avoid internal engineering jargon (e.g., SQLite, WAL, internal bucket names) in favor of concise, beginner-friendly financial phrasing.
- **Tabular Numerals & Slashed Zero:** Tables, numeric inputs, `.tabular-nums`, and `.font-mono` enforce `font-variant-numeric: tabular-nums lining-nums` (`.font-mono` also adds `slashed-zero`) so live price ticks never shift column alignment.
- **Non-Color Gain/Loss Cues:** `DualPrice` and chart summaries always pair color with explicit directional arrows (`▲`, `▼`, `•`) and `aria-label` descriptions.
- **Explicit Dual Currency & Honest Provenance:** Prices display explicit currency codes (`US$` / `CA$` via `formatDualPrice`) and `Live` / `Cached` / `Delayed` / `Unavailable` badges — never synthetic or fabricated numbers.
- **6-Second Undo Safety Net:** Destructive or reversible UI removals (watchlist removals, alert dismissals, position edits/deletions, blocklist rule removals) trigger `AppSnackbarHost` via `showSnackbar({ ..., actionLabel: 'Undo', onAction })` with a 6-second (`6000ms`) timer that pauses on hover or keyboard focus.

---

## 7. Full-Stack UI <-> Backend & API Integration Map

This section maps how UI design tokens, user preferences, REST APIs, Zod schemas, SQLite tables, WebSocket realtime events, provenance badges, auth/unlock gates, and Undo snackbars connect end-to-end across `@meridian/web`, `@meridian/shared`, and `@meridian/backend`.

### 7.1 Theme, Accessibility & Settings End-to-End Persistence Flow

```text
apps/web/index.html (pre-paint inline script, [data-booting="true"])
  └─ reads localStorage: meridian:{theme, contrast, palette, density, reducedMotion, primaryCurrency, appSettings}
       │
       ▼
apps/web/src/hooks/useTheme.ts (useSyncExternalStore + useMemo-wrapped return)
  ├─ updates <html data-theme | data-contrast | data-palette | data-density | .reduced-motion> & <meta name="theme-color">
  ├─ updateSettings(patch) -> optimistic local update + 3s lastLocalMutationAt anti-snap-back guard
  └─ sends minimal PATCH via PUT /api/settings (credentials: 'include')
       │
       ▼
packages/shared/src/types/user.ts (AppSettings, ThemeMode, ContrastLevel, ColorblindPalette, InformationDensity)
       │
       ▼
apps/backend/src/routes/owner.ts (settingsPatchSchema via Zod)
  └─ ownerStateService.updateSettings(userId, patch)
       ├─ SqliteStorage.updateAppSettings(userId, patch) -> SQLite `app_settings` (PK: user_id)
       └─ realtime.broadcast({ type: 'state_sync', domain: 'settings' }) -> updates all open tabs/devices
```

- **Full Persisted `AppSettings` Fields:** `theme` (`daylight | twilight | oled | system`), `contrastLevel` (`standard | high`), `colorblindPalette` (`default | blue_orange`), `density` (`compact | comfortable | spacious`), `reducedMotionOverride` (`boolean`), `glassQuality` (`@deprecated`, default `'reduced'`), `primaryCurrency` (`USD | CAD`), `defaultChartRange` (`1D..MAX`), `showMovingAverages`, `showDrawdowns`, `showCatalystMarkers`, `discordAlertProfile`, `discordCategories` (7 toggles), `quietHoursEnabled/StartEt/EndEt/AllowCritical`, `anomalyPctThreshold`, `anomalyRelVolThreshold`.
- **Anti-Snap-Back Rule:** `SettingsPage.tsx` never mirrors settings into local `useState`; every `AppPillSwitch`, `AppPillSegmentedControl`, and `AppPillButton` mutates directly through `useTheme()` setters or `updateSettings(patch)`.

### 7.2 REST Endpoints → Shared Contracts → UI Surfaces & Provenance

All market, FX, macro, calendar, news, triage, portfolio, and SEC endpoints carry explicit `provenance: 'live' | 'cached' | 'unavailable'` and `asOf` ISO timestamps — rendered via `AppStatusBadge` (`variant="provenance"`) and `DualPrice`. Zero fake data is ever synthesized.

| Domain & Backend Router | Endpoints | SQLite / Service Layer | Frontend Hooks, Pages & UI Primitives |
|---|---|---|---|
| **Market, FX & Macro** (`routes/market.ts`, `macro.ts`, `calendar.ts`) | `GET /api/market/{overview,tickers,tickers/:symbol,tickers/:symbol/history?range=,compare?symbols=&range=,fx,status,earnings}`, `GET /api/macro`, `GET /api/calendar` | `MarketService`, `CalendarService` → `companies`, `quotes`, `ohlcv_daily`, `fx_rates`, `macro_quotes`, `calendar_events` | `MarketOverviewPage`, `StockDetailPage`, `useLiveQuotes`, `HistoricalChart` (`AppPillSegmentedControl` + `AppPillButton` overlays), `BubbleMarketMap`, `DualPrice`, `AppStatusBadge` |
| **News & Critical Triage** (`routes/news.ts`, `triage.ts`) | `GET /api/news`, `/api/news/counts`, `/api/news/sentiment/:symbol` (alias `/api/sentiment/:symbol`), `/api/news/:id`, `GET /api/triage/feed`, `POST /api/triage/:id/feedback` (`useful\|false_alarm\|mute_6h`), `POST /api/triage/test-discord` | `NewsService`, `TriagePipeline`, `GeminiQuotaGovernor` → `news_articles`, `sentiment_snapshots`, `news_triage_log`, `alert_cooldowns`, `noise_blocklist`, `feed_etag_cache` | `NewsPage`, `NewsFeed`, `NewsCard`, `StockDetailPage`, `SettingsPage` (`AppPillSegmentedControl` sentiment filter, `AppPillButton` feedback/topic toggles, `AppStatusBadge` severity/relevancy/surprise/entity, `GlassOrb` pending spinner) |
| **Smart Money (SEC EDGAR)** (`routes/smartMoney.ts`) | `GET /api/smart-money/{tickers/:symbol,8k,funds,funds/:fundId,insiders,alerts}` *(13F responses include `SEC_13F_LAG_NOTICE`)* | `SmartMoneyService` → `funds`, `institutional_holdings`, `insider_trades`, `sec_8k_events` | `SmartMoneyPage` (`AppPillTabs`), `FundProfilePage`, `FundPortfolioChart` (`AppPillSegmentedControl` Bars/Map), `StockDetailPage` |
| **Per-User Owner State** (`routes/owner.ts`) | `GET/PUT /api/settings`, `GET/PUT /api/watchlist`, `POST /api/watchlist/add-custom`, `DELETE /api/watchlist/:symbol`, `GET /api/portfolio`, `PUT/DELETE /api/portfolio/:symbol`, `GET/POST/DELETE /api/topics`, `GET/POST/DELETE /api/noise-blocklist`, `GET/POST/DELETE /api/alerts`, `POST /api/alerts/:id/read` | `OwnerStateService` (scoped by `req.user?.id ?? 'default'`) → `app_settings`, `watchlist`, `portfolio_positions`, `custom_watch_topics`, `noise_blocklist`, `alert_rules`, `alert_events` → broadcasts WS `state_sync` | `useTheme`, `useOwnerSettings`, `useWatchlist`, `usePortfolio` (client-side `computePortfolioSummary`), `useAlerts`, `SettingsPage`, `PortfolioPage`, `WatchlistAlertsPage` (`AppPillSwitch`, `AppSheet`, 6s Undo `AppSnackbarHost`) |
| **Search, Release Info & Server Ops** (`routes/search.ts`, `server.ts`, `app.ts`) | `GET /api/search?q=`, `GET /api/health` (`200\|503`, incl. `releaseType` & `minSupportedVersion`), `GET /api/release` *(public, auth/unlock-exempt, `no-store`)*, `GET /api/server/health` (`200\|503`), `GET /api/server/quota`, `POST /api/server/backup` | `SqliteStorage.createHotBackup()` (`VACUUM INTO`), `GeminiQuotaGovernor` (`gemini_quota_usage`), `getReleaseInfo()` (`RELEASE_MANIFEST`) | Command Palette (`Ctrl/Cmd+K` in `AppSheet`), `AppShell` (`GlassOrb` market clock & quota + `"Update"` pill button), `UpdatePromptModal`, `SettingsPage` (Server & Daily AI Status + Save Backup) |

### 7.3 Realtime WebSocket (`/ws`) & SSE Fallback (`/api/stream`)

- **Transport (`apps/web/src/hooks/useLiveQuotes.ts` ↔ `apps/backend/src/realtime/hub.ts`):** Auto-connects `/ws` with exponential backoff; degrades automatically to SSE (`/api/stream`, `{ withCredentials: true }`) and HTTP polling if WebSocket drops.
- **Typed Protocol (`packages/shared/src/types/ws.ts`):**
  - **Server → Client (`WsServerMessage`):** `quote`, `fx`, `macro`, `news`, `triage_pending` (displays `GlassOrb` spinner on News Radar), `triage_complete` (transitions card live into scored `AppStatusBadge` pills), `anomaly`, `alert`, `state_sync` (`domain: 'watchlist' | 'portfolio' | 'settings' | 'topics' | 'calendar' | 'noise_blocklist'`), `quota_update`, `market_status`, `server_health`, `heartbeat`.
  - **Client → Server (`WsClientMessage`):** `subscribe`, `unsubscribe`, `ping`.
- **Upgrade Security (`apps/backend/src/app.ts:authorizeWebSocketUpgrade`):** Validates `Origin` (`403 ORIGIN_NOT_ALLOWED`), remote unlock cookie (`401 LOCKED`), user approval (`403 ACCOUNT_PENDING` / `ACCOUNT_SUSPENDED`), and remote session (`401 AUTH_REQUIRED`). Admin suspend/force-logout/delete immediately closes active sockets with code `4001`.

### 7.4 Auth, Remote Unlock Gate & Degraded Error Contract

- **4-Stage UI Gate (`apps/web/src/App.tsx` + `useAuth.ts` + `lib/api.ts`):**
  1. `isChecking` → loading state (`GET /api/unlock/status` then `GET /api/auth/me` with `credentials: 'include'`).
  2. Remote Funnel Locked (`401 LOCKED`, `meridian_unlock` `HttpOnly` 30d cookie; bypassed on direct RFC-1918 LAN & loopback) → **`UnlockPage`** (`POST /api/unlock`, handles `401 INVALID_ACCESS_TOKEN` / `429 RATE_LIMITED`).
  3. Unauthenticated (`401 AUTH_REQUIRED`, `meridian_session` `HttpOnly` 30d cookie) → **`LoginPage`** (`POST /api/auth/login` / `POST /api/auth/register`, handles `400 INVALID_USERNAME`, `401 INVALID_CREDENTIALS`, `409 USERNAME_TAKEN`, `429 WAITLIST_FULL` / `RATE_LIMITED`).
  4. Unapproved (`403 ACCOUNT_PENDING` / `403 ACCOUNT_SUSPENDED`) → **`AccessStatusPage`** (silent `Check Status` refresh + `Log Out`).
- **Admin Endpoints (`/api/admin/users`, `/approve`, `/suspend`, `/force-logout`, `DELETE /users/:id`, `/api/admin/logs`):** Enforces `401 AUTH_REQUIRED`, `403 ADMIN_REQUIRED`, `400 CANNOT_MODIFY_SELF`, `404 USER_NOT_FOUND` → rendered inside embedded `AdminPage` (`/settings?tab=admin`). Self-service `DELETE /api/auth/me` returns `403 ADMIN_DELETE_FORBIDDEN` for admins.
- **Offline / `>= 500` Degradation & Cache Hygiene:** `apiGet` (`apps/web/src/lib/api.ts`) falls back to `localStorage` cache on `>= 500` GETs (setting `isDegraded: true`) and throws typed `ApiError(message, status, code, details)` surfaced in `InlineError` or `AppSnackbarHost`. On lock, logout, or global `401`/`403`, `purgeClientCaches()` wipes `localStorage` API caches + Workbox `meridian-v2-api-cache` and resets per-user stores (`useTheme`, `useWatchlist`, `usePortfolio`, `useAlerts`).

### 7.5 6-Second Undo Snackbar Recovery Flow

For reversible removals (watchlist item removal, alert rule/event deletion, portfolio position deletion, noise blocklist removal):
1. UI optimistically removes the item and fires the REST `DELETE`/`PUT` mutation.
2. Caller invokes `showSnackbar({ message, tone: 'neutral', actionLabel: 'Undo', durationMs: 6000, onAction: async () => { /* replay PUT/POST */ } })`.
3. `AppSnackbarHost` (mounted once in `AppShell.tsx`) renders an opaque `data-layer="content"` pill toast whose 6-second timer pauses automatically on pointer hover or keyboard focus (`pauseSnackbarTimer` / `resumeSnackbarTimer`), allowing effortless one-click restoration.

### 7.6 Interactive App Update Popup (`UpdatePromptModal`), Persistent Top-Bar Reminder & Mandatory Major Gate

Installed PWAs (`vite-plugin-pwa`, `registerType: 'prompt'`, `injectRegister: false`) and browser sessions never silently discard unsaved mid-session state, yet guarantee prompt delivery of release notes and strict enforcement of breaking major upgrades:

```text
GET /api/release (public, auth/unlock-exempt, Cache-Control: no-store, no-cache, must-revalidate, max-age=0; Workbox NetworkOnly)
  │  └─ returns ReleaseInfoResponse { currentServerVersion, minSupportedVersion, latestRelease, releases[] }
  ▼
apps/web/src/hooks/usePwaUpdate.ts (polls on mount, visibilitychange 'visible', focus, online, 15m interval; 30s throttle; /api/health fallback)
  ├─ compares APP_VERSION vs currentServerVersion / minSupportedVersion via isMandatoryUpdate()
  ├─ Optional Update (minor/patch, isMandatory === false)
  │    ├─ opens UpdatePromptModal (AppSheet size="sm" -> "Read more" size="xl")
  │    ├─ "Maybe later" -> snoozeUpdate() hides modal for 15m (SNOOZE_DURATION_MS) & clears snooze on next visibilitychange -> 'visible'
  │    └─ Persistent reminder in AppShell: compact AppPillButton ("Update", size="xs", variant="primary") in desktop GlassPillDock rightSlot (data-testid="header-update-btn") & mobile header (data-testid="mobile-header-update-btn")
  └─ Mandatory Major Update (serverMajor > clientMajor or client < minSupportedVersion or [force-update])
       ├─ AppShell hard-lock: omits <Outlet /> and navigation chrome; renders ONLY non-dismissible UpdatePromptModal + AppSnackbarHost
       └─ closeOnBackdrop={false}, closeOnEscape={false}, showCloseButton={false}, no "Maybe later" button (snoozeUpdate() is a no-op)
```

- **Expandable Release Notes Sheet (`apps/web/src/components/layout/UpdatePromptModal.tsx`):**
  - **Compact mode (`expanded === false` → `AppSheet` `placement="center"` `size="sm"`):** Displays `AppStatusBadge` (`"Update Available"` `accent` vs `"Required Major Update"` `critical`), optional release date, tabular-nums version delta (`v{currentVersion} → v{targetVersion}`), brief `summary` + calm notice (minor/patch) or `bg-[var(--loss-soft)] border-[var(--loss-border)]` breaking-changes alert (major), `"Read more"` / `"Show less"` `AppPillButton` (`variant="ghost"` `size="xs"`), primary `"Update Now"` `AppPillButton` (`loading={isUpdating}`), and (when `!isMandatory`) a muted `"Maybe later"` text-link (`data-testid="update-maybe-later-btn"`).
  - **Expanded mode (`expanded === true` → `AppSheet` `size="xl"`, dynamically scaled up to `max-w-4xl` / `max-h-[88vh]`):** Renders `latestRelease.markdown` inside `.lg-reading-well` using `react-markdown` + `remark-gfm`, plus a collapsible `"Earlier releases (N)"` (`aria-expanded`) disclosure listing skipped releases with `AppStatusBadge` version pills (`loss` for `forceUpdate`, `neutral` otherwise).
- **Cookie-Safe Update Execution (`applyUpdate()`):** Records `meridian:pwaUpdatedTo` in `sessionStorage`, deletes **only** `/workbox-precache/i` CacheStorage buckets (preserving `HttpOnly` auth/unlock cookies and `localStorage`), and runs `updateSW(true)` or page reload; post-reload startup displays `"Updated to v<version>"` (`tone: 'gain'`) once via `showSnackbar`.

---

## 8. Automated UI & Visual Quality Gates

- **`npm run tokens:build` (`scripts/build-tokens.mjs`):** Compiles `tokens/*.tokens.json` into `tokens.generated.css` and `design-system/tokens.ts`.
- **`npm run tokens:check` (`scripts/check-contrast.mjs`):** Verifies WCAG 2.2 AA and APCA Lc contrast across all 21 theme/accessibility matrices (**294/294** pairs passing).
- **`npm run lint:ui` (`scripts/lint-ui-tokens.mjs`):** Enforces hardcoded hex ban, raw Tailwind palette ban, `transition-all` ban, arbitrary `rounded-[...]` ban, sub-12px font ban, `backdrop-filter` boundary check (`.control-toolbar-surface` only), Stylelint on `tokens.css` & `tokens.generated.css`, and the contrast gate.
- **`npm run test:e2e` (`scripts/run-e2e.mjs` + `apps/web/e2e/audit.spec.ts`):** Serves `apps/web/dist` locally and runs Playwright across `desktop-1440`, `desktop-1024`, and `mobile-390` viewports covering core routes in `daylight` and `twilight` themes, 200% font-scale zoom, and chaos-data stress checks.

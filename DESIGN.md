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
  - **Daylight Mist (`daylight`, default):** Clean light canvas (`#F7F8FA` meta theme-color).
  - **Twilight Slate (`twilight`):** Soft dark slate (`#0F1115`).
  - **OLED Black (`oled`):** Pure black canvas (`#000000`) with stepped dark cards.
  - **System Match OS (`system`):** Dynamically resolves to `daylight` or `twilight` via `prefers-color-scheme: dark`.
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

## 5. Design System Primitives & Compatibility Wrappers

### Canonical Primitives (`apps/web/src/design-system/index.ts`)
- **Actions:** `AppPillButton` (CVA variants `glass | primary | subtle | gain | loss | warn | ghost`, `capsule | circle` shapes, `xs | sm | md | lg`, loading label-geometry preservation).
- **Status:** `AppStatusBadge` (`rounded | capsule | orb`, `xs | sm | md`, `severity | impact | relevancy | surprise | provenance | entity` tone resolution via `resolveStatusTone`, optional live pulse dot).
- **Navigation & Selection:** `AppFloatingToolbar` (`data-layer="control"` + `.control-toolbar-surface`), `AppPillTabs` (`role="tablist"` / `role="tab"`, Arrow/Home/End keyboard navigation), `AppPillSegmentedControl` (`role="radiogroup"` / `role="radio"`), `AppPillSwitch` (`role="switch"`).
- **Containers, Overlays & Feedback:** `FlatDataCard` (`data-layer="content"`, `default | elevated | subtle`, optional `readingWell`), `AppSheet` (`center | right | bottom`, focus trap, Escape/backdrop close, `data-layer="content"`), `AppSnackbarHost` + `useSnackbar` (`showSnackbar`, `dismissSnackbar`, `pauseSnackbarTimer`, `resumeSnackbarTimer`), `EmptyState`, `InlineError`.

### Compatibility Wrappers (`apps/web/src/components/glass/index.ts`)
Existing `Glass*` imports across pages remain valid and delegate directly to the canonical Flat 2D / Two-Layer primitives:
- `GlassVessel` → `FlatDataCard`
- `GlassButton` → `AppPillButton`
- `GlassBadge` → `AppStatusBadge` (with semantic `severity`/`impact`/`relevancy`/`surprise`/`provenance`/`entity` label formatting)
- `GlassSegmentedPill` → `AppPillTabs` (`mode="tabs"`) or `AppPillSegmentedControl` (`mode="segmented"`)
- `GlassPillDock` → `AppFloatingToolbar` (responsive sticky top dock + mobile bottom thumb dock)
- `GlassSheet` → `AppSheet`
- Domain visualizations kept in `components/glass/`: `GlassOrb` (radial progress ring) and `BubbleMarketMap` (deterministic circle-packing map).

---

## 6. Plain-English UX & Financial Numeric Standards

- **Plain-English Copy:** User-facing labels avoid internal engineering jargon (e.g., SQLite, WAL, internal bucket names) in favor of concise, beginner-friendly financial phrasing.
- **Tabular Numerals & Slashed Zero:** Tables, numeric inputs, `.tabular-nums`, and `.font-mono` enforce `font-variant-numeric: tabular-nums lining-nums` (`.font-mono` also adds `slashed-zero`) so live price ticks never shift column alignment.
- **Non-Color Gain/Loss Cues:** `DualPrice` and chart summaries always pair color with explicit directional arrows (`▲`, `▼`, `•`) and `aria-label` descriptions.
- **Explicit Dual Currency & Honest Provenance:** Prices display explicit currency codes (`US$` / `CA$` via `formatDualPrice`) and `Live` / `Cached` / `Delayed` / `Unavailable` badges — never synthetic or fabricated numbers.
- **6-Second Undo Safety Net:** Destructive or reversible UI removals (watchlist removals, alert dismissals, position edits/deletions, blocklist rule removals) trigger `AppSnackbarHost` via `showSnackbar({ ..., actionLabel: 'Undo', onAction })` with a 6-second (`6000ms`) timer that pauses on hover or keyboard focus.

---

## 7. Automated UI & Visual Quality Gates

- **`npm run tokens:build` (`scripts/build-tokens.mjs`):** Compiles `tokens/*.tokens.json` into `tokens.generated.css` and `design-system/tokens.ts`.
- **`npm run tokens:check` (`scripts/check-contrast.mjs`):** Verifies WCAG 2.2 AA and APCA Lc contrast across all 7 theme/accessibility matrices.
- **`npm run lint:ui` (`scripts/lint-ui-tokens.mjs`):** Enforces hardcoded hex ban, raw Tailwind palette ban, `transition-all` ban, arbitrary `rounded-[...]` ban, sub-12px font ban, `backdrop-filter` boundary check (`.control-toolbar-surface` only), Stylelint on `tokens.css` & `tokens.generated.css`, and the contrast gate.
- **`npm run test:e2e` (`scripts/run-e2e.mjs` + `apps/web/e2e/audit.spec.ts`):** Serves `apps/web/dist` locally and runs Playwright across `desktop-1440`, `desktop-1024`, and `mobile-390` viewports covering core routes in `daylight` and `twilight` themes, 200% font-scale zoom, and chaos-data stress checks.

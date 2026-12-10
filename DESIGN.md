# Meridian V2 — Pill-First Financial Workstation Design System (`DESIGN.md`)

> **Authoritative UI Architecture Reference.** Defines the Pill-First Flat 2D & Two-Layer Elevation UI architecture.
> All visual tokens, primitives, accessibility modes, and UI lint/E2E gates documented here are grounded directly in `tokens/*.tokens.json`, `apps/web/src/design-system/`, `apps/web/src/styles/tokens.css`, `scripts/build-tokens.mjs`, `scripts/check-contrast.mjs`, `scripts/lint-ui-tokens.mjs`, and `apps/web/e2e/audit.spec.ts`.

---

## 1. Core Architectural Principle: Two-Layer Elevation Boundary

Meridian separates its interface into two strict elevation layers so financial data stays crisp, high-contrast, and stutter-free on every device while primary navigation docks remain lightweight and legible:

1. **Content Layer (`[data-layer="content"]`) — 100% Opaque Flat 2D**
   - Applies to all data cards (`FlatDataCard`), tables, charts, calm reading wells (`.lg-reading-well`), sheets/modals (`AppSheet`), snackbar notifications (`AppSnackbarHost`), empty/error states, and auth/unlock gates.
   - Surfaces use strictly opaque tonal elevation steps (`--surface-lowest`, `--surface-canvas`, `--surface-low`, `--surface-default`, `--surface-elevated`, `--surface-high`, `--surface-highest`) with crisp 1px borders (`--border-subtle`, `--hairline-border`) and restrained theme-aware elevation depth tokens (`--shadow-card`, `--shadow-tile`, `--shadow-orb`, `--shadow-pill`, `--shadow-dock`, reset to `none` in `[data-contrast="high"]` and `@media (forced-colors: active)`).
   - **Zero `backdrop-filter` / `backdrop-blur`** is permitted anywhere on the Content Layer.

2. **Control Layer (`[data-layer="control"]` / `.control-toolbar-surface`) — Scoped Floating Docks Only**
   - Strictly restricted to floating navigation docks/toolbars (`AppFloatingToolbar` used inside `GlassPillDock` for the sticky desktop top bar and fixed mobile bottom bar).
   - Uses noticeably airy translucent frosted blur (`backdrop-filter: blur(var(--control-toolbar-blur)) saturate(var(--control-toolbar-saturate))`, `18px` blur / `175%` saturation) over `--control-toolbar-bg` (`0.50` alpha across themes, `0.54` on OLED).
   - **Zero Ancestor Backdrop-Root Rule (Firefox Android & Cross-Engine Glass Integrity):** Never wrap `.control-toolbar-surface` inside any ancestor element that establishes a CSS Backdrop Root (`clip-path`, `opacity < 1`, `filter`, `mask-image`, or isolated compositing wrapper above the toolbar). Doing so prevents Gecko/Firefox Android from compositing the page backdrop through `backdrop-filter`, collapsing the dock into a flat translucent fill. Instead, pass `motionProps` (`AppFloatingToolbarMotionProps`) directly to `AppFloatingToolbar` so `m.nav`/`m.div`/`m.header` animates `{ y, scale, opacity }` directly on `.control-toolbar-surface` (`data-testid="glass-pill-dock-mobile-motion"`) with zero `clip-path` at rest or during scroll-hide. Enforced by both unit tests (`uxMotionOverhaul.test.tsx`) and Playwright's ancestor Backdrop-Root walk (`pill-nav-ux.spec.ts`).
   - **Mobile Icon-Only -> Expanding Active Tab Bar, Fast-Scroll Hide & Magnetic Drag:** Inside mobile `GlassPillDock` (`collapseInactiveLabels`, symmetric `p-1.5` toolbar, `h-10` buttons), inactive tabs render compact icons only (preserving `>= 48x48px` coarse hit boxes via `.coarse-hit-target`), while only the active tab expands smoothly (`grid-template-columns: 0fr -> 1fr`, `leading-snug py-0.5` descender headroom so `g`/`p`/`q`/`y` never clip) inside the compositor `transform`-driven `SlidingPillTrack` accent pill (vertical CSS `inset-y-0` pixel-lock with `0.0px` vertical drift and `Math.round` horizontal `x`/`width` relative to `clientLeft`, `>= 36px` floor, `shadow-[var(--shadow-pill)]`, Firefox Android-safe `touch-none` + `window` pointer-listener scrubbing at `4px` threshold with pop-out scale lift `1 -> 1.07`, and floating `sliding-pill-drag-preview`). Driven by `useScrollNavVisibility`, fast downward scrolling (`velocity >= 0.9px/ms`, travel `>= 48px`, `scrollY > 80`) smoothly slides/scales/fades the mobile dock out directly on `AppFloatingToolbar` (`{ y: 76, scale: 0.88, opacity: 0 }`), popping right back out via snappy spring (`stiffness: 460, damping: 30, mass: 0.75`) on upward scroll (`dy <= -6`), near top (`scrollY <= 40`), or after `180ms` scroll idle — paused during pill drag (`onDragStateChange`) and disabled under `useReducedMotion()`.
   - **Automatic Opaque Fallbacks:** Under `@media (prefers-reduced-transparency: reduce)`, `@media (forced-colors: active)`, or `[data-contrast="high"]`, `.control-toolbar-surface` automatically degrades to `background-color: var(--surface-default)` and `backdrop-filter: none`.

3. **Permanently Banned Patterns & Scoped Motion Boundary**
   - **Scoped `motion/react` Allowance:** `MotionProvider` passes synchronous `domDrag` (imported directly from `'motion/react'` into `<LazyMotion features={domDrag} strict>` + `MotionConfig reducedMotion="user"`, eliminating cold-boot async animation races) and is permitted **strictly** for pointer-driven pill/switch gestures (`SlidingPillTrack`, `useMagneticSwitchDrag`, direct `AppFloatingToolbar` `motionProps`) and route transitions.
   - **Permanently Banned:** Zero custom `requestAnimationFrame` JS spring/physics loops (`useLiquidSpring`), zero DOM-measured sliding droplets (`useDropletMorph`), zero specular rim/sheen overlays, and zero ambient mist canvases.
   - Zero hardcoded `#hex` colors or raw Tailwind palette classes (`bg-slate-*`, `text-white`, etc.) in non-test TS/TSX; zero `transition-all`; zero arbitrary `rounded-[...]` or raw Tailwind size radii (`rounded-sm/md/lg/xl/2xl/3xl`) outside `uxRadius()`/`uxSurface()`/`<SurfaceTile>` semantic utilities; zero sub-12px (`text-[8px]`–`text-[11px]`) utilities; zero raw `<input type="checkbox|radio">` or hand-rolled `role="switch|radiogroup"` outside `design-system/`; zero nested `FlatDataCard` or 3-layer card-in-well-in-card nesting on lists/feeds.

---

## 2. Global Concentric Radius & Anti-Nesting Geometry Hierarchy

Corner radii and nested elevation are governed globally from `tokens/*.tokens.json` -> `uxRadius()` / `uxSurface()` / `<SurfaceTile>` (`apps/web/src/design-system/ux.ts`) so changing `--radius-card` automatically recomputes concentric child corners across every page:

| Tier | Role | Radius Token / Class | Primitives & Usage |
|---|---|---|---|
| **Tier 1: Capsule Controls** | Navigation docks, buttons, segmented controls, tabs, switches, snackbars | `--radius-pill` (`9999px`, `rounded-full` via `uxRadius('pill')`) | `AppPillButton`, `AppPillTabs`, `AppPillSegmentedControl`, `AppPillSwitch`, `AppFloatingToolbar`, `AppSnackbarHost`, `SlidingPillTrack`. |
| **Tier 2A: Outer Containers & Sheets** | Top-level cards and modal/drawer overlays | `--radius-card` (`16px`, `rounded-card` via `uxRadius('card')`), `--radius-sheet` (`28px`, `rounded-sheet` via `uxRadius('sheet')`) | `FlatDataCard` (16px opaque card), `AppSheet`, `AppCustomizationSheet`. |
| **Tier 2B: Concentric Nested Tiles & Plot Wells** | Nested feed/KPI tiles (`10px`) and chart/table/map plot canvases (`8px`) | `--radius-nested` (`max(4px, calc(--radius-card - 6px))`, `rounded-nested`), `--radius-well` (`max(4px, calc(--radius-card - 8px))`, `rounded-well`) | `<SurfaceTile>` (`nested` 10px hairline tonal tiles directly inside `FlatDataCard` — max 2 surface layers, no well-in-card wrapper). `.lg-reading-well` is reserved strictly for chart, gauge, treemap/bubble-map, and table plot canvases. |
| **Tier 3: Static Status Badges** | Inline severity, impact, match %, surprise, provenance, and entity metadata | `--radius-badge` (`4px`, `rounded-badge` via `uxRadius('badge')`) | `AppStatusBadge` (`shape="rounded"` `4px`, `>= 12px` text floor). |

---

## 3. W3C DTCG 2025.10 Token & Motion Pipeline

Design tokens live in `tokens/*.tokens.json` using W3C Design Tokens Community Group (DTCG) format with OKLCH perceptual colors, gamut-mapped sRGB hex fallbacks, separated compositor motion tokens, and global radius formulas:

- **Source Files (`tokens/`):**
  - `primitive.tokens.json` — Raw OKLCH/hex palettes (`light`, `dark`, `oled`), base radii (`none` `0px` -> `pill` `9999px`), spacing (`4px`–`24px`), state opacities, and separated compositor motion primitives (`motion.duration.*` `instant`/`micro`/`fast`/`normal`/`exit`/`drawer`/`drawerExit`, `motion.easing.*` incl. 17-point `linear()` `springSnappy`, `motion.spatial.*` travel distances & press/enter/exit scales). Never referenced directly in feature screens.
  - `semantic.{light,dark,oled,high-contrast,cvd,density}.tokens.json` — Semantic surfaces, inks, borders, accent, financial, chart, and spacing density tokens across 7 built-in themes & accessibility matrices.
  - `component.pill.tokens.json` — Component-scoped pill paddings (`--pill-sm/md/lg-pad-*`), `card.nestedInset` (`6px`), `card.wellInset` (`8px`), and toolbar glass defaults (compiled by `scripts/build-tokens.mjs` to `--control-toolbar-blur: 18px` and `--control-toolbar-saturate: 175%`).

- **Token Compiler (`npm run tokens:build` -> `scripts/build-tokens.mjs`):**
  - Validates strictly downward DTCG alias resolution (`semantic` / `component` -> `primitive`).
  - Emits `apps/web/src/styles/tokens.generated.css` (OKLCH `@supports` + sRGB fallbacks, computed `--radius-nested` & `--radius-well`, separated `--motion-*` variables, `--control-toolbar-blur: 18px` / `--control-toolbar-saturate: 175%`, and airy `--control-toolbar-bg` `0.50` / `0.54` OLED alphas) and `apps/web/src/design-system/tokens.ts` (`THEME_META_COLORS`, `TOKEN_SURFACE_HEX`, `DESIGN_RADII_PX`, `CUSTOM_THEME_STARTERS` [6 curated starters: `obsidian`, `daylight`, `midnight`, `emerald`, `sand`, `oled`], and `DEFAULT_CUSTOM_THEME`).
  - `apps/web/src/styles/tokens.css` imports `tokens.generated.css` and defines `:root.dark` + dark-theme elevation shadows (`--shadow-card`, `--shadow-tile`, `--shadow-orb`, `--shadow-pill`, `--shadow-dock` so dark custom themes inherit proper shadows), `.control-toolbar-surface`, `.sliding-pill-indicator`, `.pill-tab-label-wrap`, `.meridian-presence-*`, `.meridian-route-enter`, `.meridian-switch-thumb`, `[data-theme-switching="true"]` transition lock, `.coarse-hit-target`, `.meridian-select`, `:focus-visible`, and "reduce, do not erase" reduced-motion rules.
  - `apps/web/tailwind.config.ts` includes `midnight`, `emerald`, and `obsidian` in class `darkMode` alongside semantic Tailwind color, radius (`card`, `nested`, `well`, `sheet`, `badge`, `pill`), font, and shadow utilities.

- **Contrast Gate (`npm run tokens:check` -> `scripts/check-contrast.mjs`):**
  - Uses `colorjs.io` to verify foreground/background pairs across **7 mode matrices** (`light`, `dark`, `oled`, `light_hc`, `dark_hc`, `light_cvd`, `dark_cvd`) against both **WCAG 2.2 AA** (`>= 4.5:1` text; `>= 3.0:1` SC 1.4.11 input outline) and **APCA Lc** perceptual lightness contrast thresholds (**294/294** pairs).

---

## 4. Theme, Accessibility & Responsive Ergonomics

Managed via `apps/web/src/hooks/useTheme.ts` + `apps/web/src/lib/customTheme.ts` and pre-applied before first paint in `apps/web/index.html` (`[data-booting="true"]` and runtime `[data-theme-switching="true"]` double-`rAF` transition locks eliminate multi-surface flash on load or theme swap, including `custom` mode via cached `meridian:customThemeVars`):

- **Theme Modes (`data-theme`):**
  - **Daylight Mist (`daylight`, default):** Clean light canvas (`#F7F8FA`).
  - **Soft Sand (`sand`):** Warm light paper canvas (`#F6F2EA`).
  - **Twilight Slate (`twilight`):** Soft dark slate (`#0F1115`).
  - **Midnight Navy (`midnight`):** Deep navy dark canvas (`#0A101D`).
  - **Emerald Slate (`emerald`):** Deep forest slate (`#091412`).
  - **Warm Obsidian (`obsidian`):** Warm charcoal (`#12100E`).
  - **OLED Black (`oled`):** Pure black canvas (`#000000`) with stepped dark cards.
  - **System Match OS (`system`):** Dynamically resolves to `daylight` or `twilight` via `prefers-color-scheme: dark`.
  - **Custom Studio (`custom`):** User-authored 3-tier custom palette (`CustomThemeConfig`: `{ canvas, surface, accent }`), configured via `ThemeCustomizerSheet.tsx` + `<canvas>` `HexColorWheel.tsx` and persisted to SQLite `app_settings.custom_theme_json`.
  - **Mobile System Bars:** PWA manifest defaults `theme_color` and `background_color` to `#000000`; all dark themes (including dark custom themes) force `#000000` top/bottom system bars, with an opt-in `alwaysBlackSystemBars` switch in Settings for light themes.
- **3-Tier Custom Theme Token Derivation (`apps/web/src/lib/customTheme.ts`):**
  - **Inputs:** Three user-selected `#RRGGBB` tiers — **Canvas** (page backdrop), **Surface** (card/sheet base, with optional one-click `Auto-Match Surface` via `deriveAutoSurfaceFromCanvas`), and **Accent** (interactive highlights & active pills).
  - **Deterministic 51-Token Synthesis (`buildCustomThemeVariables`):** Infers light/dark polarity (`isDarkHex` → sets/clears `:root.dark` so dark shadow tokens apply automatically) and derives all **51** CSS custom properties (10 stepped tonal surfaces, 3 ink tiers, 3 borders, 4 accent tokens, 15 financial/status tokens supporting both default and `blue_orange` CVD palettes, chart tokens, and floating toolbar glass tokens) with zero `#hex` literals in TS/TSX outside `tokens.ts`.
  - **Toolbar Translucency & Contrast Guarantees:** Preserves airy `rgba(..., 0.50)` `--control-toolbar-bg` translucency on `.control-toolbar-surface` in standard contrast while automatically switching to 100% opaque surface fill under `[data-contrast="high"]` / `prefers-reduced-transparency` / `forced-colors`. Evaluates live **WCAG 2.2 AA** contrast ratios and **APCA Lc** lightness contrast (`evaluateCustomThemeContrast` -> `AAA` / `AA` / `WARN`) in `ThemeCustomizerSheet`, offering one-click `Auto-Balance Contrast` (`autoBalanceCustomTheme`) to snap low-contrast combinations back into AA/APCA compliance.
  - **Clean Switching & Zero-Flash Boot:** `useTheme.ts` injects the 51 derived CSS custom properties inline on `document.documentElement` (and caches them in `meridian:customThemeVars` for `index.html` pre-paint hydration), supports zero-persist live preview (`previewCustomTheme`), and strips every custom inline CSS variable cleanly when switching back to any built-in theme.
- **High Contrast (`data-contrast="high"` & `@media (prefers-contrast: more)`):** Strengthens subtle/strong borders, elevates secondary/muted ink contrast, and forces `.control-toolbar-surface` to 100% opaque `--surface-default`.
- **Colorblind-Safe Financial Palette (`data-palette="blue_orange"`):** Replaces green/red gain/loss tokens with blue (`#1D4ED8` light / `#7DD3FC` dark) and orange (`#C2410C` light / `#FDBA74` dark) across badges, deltas, and charts (including `custom` themes).
- **Spacing Density (`data-density`):** `compact` (`12px` pad / `12px` gap / `6px` row py), `comfortable` (default `16px` / `20px` / `10px`), and `spacious` (`24px` / `28px` / `14px`). Global `--density-*` tokens (`--density-card-pad`, `--density-gap`, `--density-row-py`) are consumed directly by `FlatDataCard`, `SurfaceTile`, and `ux.ts` (`uxSurface`) so changing density propagates uniformly across every screen without per-page overrides.
- **Keyboard, Focus & Reduce-Not-Erase Motion:**
  - Two-tone dual-contrast `:focus-visible` ring (`uxFocusRing()`) plus `RouteFocusManager` updating `document.title` and focusing `main h1` after route transitions.
  - `@media (forced-colors: active)` switches focus outline to `3px solid Highlight` and disables toolbar blur.
  - **"Reduce, Do Not Erase" Motion (`@media (prefers-reduced-motion: reduce)` & `:root.reduced-motion`):** Sets `--motion-distance-xs/sm: 0px`, neutralizes modal/drawer `transform` slides, zeroes stagger/pill travel delays, and pauses ambient pulse/shimmer while preserving gentle `100ms–120ms` opacity dissolves.
- **Mobile & Touch Safety:**
  - **Touch-Safe Hover Gating:** `.pill-hover-surface` and `.pill-hover-accent` apply `:hover` only inside `@media (hover: hover) and (pointer: fine)` to eliminate sticky hover states on touchscreens.
  - **Coarse Touch Expansion (`.coarse-hit-target`):** Under `@media (any-pointer: coarse)`, `::after` expands interactive hitboxes to at least `48×48px` without bloating compact desktop density.
  - **Mobile Input Floor (`>= 16px`):** Inputs and selects (`.meridian-select` and inline page fields) use `text-base md:text-sm` / `text-base md:text-xs` so mobile iOS/Android browsers never auto-zoom on focus.

---

## 5. Universal Control Selection Matrix & Component API Reference

Meridian enforces **100% component-level UI uniformity**. Every toggle, switch, segmented selector, tab strip, status badge, card, sheet, snackbar, empty state, and error alert across `apps/web/src/features/` and `apps/web/src/components/` MUST use a canonical primitive from `apps/web/src/design-system/index.ts` (or its thin `Glass*` compatibility wrapper in `apps/web/src/components/glass/index.ts`).

### 5.1 Universal Control Selection Matrix (Decision Rules for Future AIs)

Choose the exact primitive based on user intent and ARIA semantics — never hand-roll `<button aria-pressed>`, `<input type="checkbox">`, `<input type="radio">`, or custom segmented `<div>` groups:

| UI Pattern / User Intent | Canonical Component | ARIA Role & Keyboard | When to Use & Codebase Examples |
|---|---|---|---|
| **Boolean on/off setting row** (with title + optional description) | `AppPillSwitch` (`variant="card"`, default) | `role="switch"`, `aria-checked`, Space/Enter + magnetic thumb drag | Persistent settings & preferences rows (`SettingsPage` appearance/market/alerts toggles, `WatchlistAlertsPage` alert toggles). |
| **Compact inline boolean switch** (inside a dense toolbar or customizer row) | `AppPillSwitch` (`variant="inline"`) | `role="switch"`, `aria-checked`, Space/Enter + magnetic thumb drag | Compact inline on/off switches (`AppCustomizationSheet` section visibility toggles, dense table headers). |
| **Mutually exclusive 2–8 option mode, filter, or range selector** (single active value, does NOT switch tabpanels) | `AppPillSegmentedControl` (wrapped in `ScrollablePillShell`) | `role="radiogroup"` / `role="radio"`, `aria-checked`, Arrow/Home/End + magnetic pill drag | Mode/view/range/filter switches: `HistoricalChart` (`1D`..`MAX`, `Line`/`Candlestick`), `PositionCalculator`, `FundPortfolioChart`, `NewsFeed`, `SettingsPage`, `ThemeCustomizerSheet`, `AdminServerHealthTab` (5-level BIOS fan speed), `HomePage` (`Featured` / `Watchlist` / `All`). Intact phone-width capsule with edge depth fades, overflow-safe magnetic drag, and horizontal-only scroll (zero `scrollIntoView`). |
| **View/section tab strip** (switches visible tab panels) | `AppPillTabs` (wrapped in `ScrollablePillShell`) | `role="tablist"` / `role="tab"`, `aria-selected`, ArrowLeft/Right/Home/End + magnetic pill drag | Switching content panels: `StockDetailPage`, `SmartMoneyPage`, `SettingsPage` (`Settings` / `Admin Portal`), `AdminPage` (`Users` / `Activity Logs` / `Server Health`), `LoginPage`. Intact phone-width capsule with edge depth fades, overflow-safe magnetic drag, and horizontal-only scroll (zero `scrollIntoView`). |
| **Independent toggle pill / multi-select filter / star / feedback / show-hide** | `AppPillButton` with `active={boolean}` + optional `activeTone` | `<button aria-pressed="true\|false">` | Independent on/off pills: `HistoricalChart` overlays, `NewsCard`/`NewsPage` feedback & catalyst filters, `HomePage`/`StockDetailPage` `Watch` toggle, `UnlockPage`, `PositionCalculator`. |
| **One-shot action / submit / icon button** | `AppPillButton` (omit `active`) | `<button>` (`aria-pressed` omitted) | Primary/secondary CTAs, `Customize`, `Sync`, backup, modal triggers (`loading` preserves button width via invisible label + centered spinner). |
| **Static read-only metadata / status indicator** | `AppStatusBadge` | `<span>` (non-interactive) | Severity, impact, relevancy %, surprise factor, provenance (`Live` / `Cached` / `Unavailable`), entity match, user status. Uses `uxRadius('badge')` (`4px` default) beside capsules, `>= 12px` floor. |
| **Opaque data container / chart / table surface** | `FlatDataCard` | `data-layer="content"` | Top-level cards (`uxRadius('card')` `16px`). Reserve `readingWell` (`uxRadius('well')` `8px`) strictly for charts, gauges, bubble maps, and data table wells. Zero `backdrop-filter`. |
| **Concentric nested item / KPI / list tile** | `SurfaceTile` | `data-layer="content"` | Flat 2-layer inner tiles (`uxRadius('nested')` `10px`, hairline tonal surface) for market tiles, KPI readouts, news/radar stories, theme swatches, Settings menu items, and customizer rows (`as="div" \| "button" \| "article" \| "section" \| "a" \| "li"`). |
| **Floating navigation dock** (sticky desktop top bar / mobile bottom bar) | `AppFloatingToolbar` (via `GlassPillDock`) | `data-layer="control"` + `.control-toolbar-surface` | **Strictly** top-level navigation docks (`blur(18px) saturate(175%)`, `0.50`/`0.54` OLED alpha, opaque fallbacks, zero ancestor Backdrop Root). Animates `{ y, scale, opacity }` directly via `motionProps` on `AppFloatingToolbar` and wraps centered (`items-center justify-center`, mobile `h-10` buttons with `leading-snug py-0.5` descender headroom inside symmetric `p-1.5` toolbar) in magnetic draggable `SlidingPillTrack` (`inset-y-0` vertical pixel-lock, `collapseInactiveLabels` + `getDragLabel` live preview + `useScrollNavVisibility` fast-downward-scroll hide on mobile). |
| **Modal dialog or slide-over drawer** | `AppSheet` / `AppCustomizationSheet` | `role="dialog"`, `aria-modal="true"`, `inert` on exit, focus trap | Command Palette (`Ctrl/Cmd+K`, `instantEnter`), `AppCustomizationSheet` (`Customize Homepage` responsive drawer), `ThemeCustomizerSheet` (`Theme Studio`), Portfolio forms, custom tickers. |
| **Transient confirmation & 6-second Undo toast** | `AppSnackbarHost` + `useSnackbar` (`showSnackbar`) | `role="status"` / `aria-live="polite"`, `data-layer="content"` | Reversible/destructive actions (watchlist/alert/position/blocklist removal). `durationMs: 6000`, pauses on hover/focus. |
| **Zero-data or filtered-empty state** | `EmptyState` | Semantic container + primary/secondary `AppPillButton` | Empty watchlist, empty portfolio, zero search matches, all Homepage sections hidden. |
| **Recoverable section error** | `InlineError` | `role="alert"` + optional `AppPillButton` retry | Failed API section fetches, `401`/`403`/`429`/`500` inline feedback with retry. |

### 5.2 Canonical Primitives API Reference (`apps/web/src/design-system/index.ts`)

- **Global UX & Concentric Radius Helpers (`ux.ts` & `SurfaceTile.tsx`):**
  - `uxRadius(role: 'none' | 'badge' | 'well' | 'nested' | 'card' | 'sheet' | 'pill', edge?: 'all' | 'top' | 'bottom' | 'start' | 'end')` — single global corner-radius resolver (replaces hardcoded `rounded-sm/md/lg/xl/2xl/3xl` across all pages and components).
  - `uxMotion(role: 'instant' | 'micro' | 'fast' | 'spatial' | 'effects' | 'drawer' | 'none')` — compositor-safe CSS variable transitions (never `transition-all`).
  - `uxSurface({ tier?, radius?, edge?, padding?, border?, tone?, interactive?, pressable? })` & `uxFocusRing()` — shared surface/border/interactive/focus styling consuming global `--density-*` tokens (`--density-card-pad`, `--density-gap`, `--density-row-py`) across `FlatDataCard`, `SurfaceTile`, and `ux.ts`.
  - `SurfaceTile`: `{ as?, tier?: 'nested' | 'card' | 'elevated' | 'well', radius?, padding?, border?, tone?, interactive?, pressable?, ... }`. Emits `data-layer="content"`, concentric `rounded-nested`, `shadow-[var(--shadow-tile)]`, and density-aware spacing.
- **Universal Magnetic Pill Drag & Compositor Motion System (`design-system/motion/*`):**
  - `MotionProvider`: Root motion boundary passing synchronous `domDrag` (imported directly from `'motion/react'`) into `<LazyMotion features={domDrag} strict>` + `<MotionConfig reducedMotion="user">` — eliminating cold-boot async animation races while staying strictly scoped to pointer-driven pill/switch gestures and route transitions.
  - **`SlidingPillTrack`** (`SlidingPillTrack.tsx`): `{ activeId, draggable?, dragScale?, onSelectId?, onDragStateChange?, getDragLabel?, collapseInactiveLabels?, indicatorClassName?, className?, children }` — universal compositor `transform` spring indicator (`bg-[var(--accent)] shadow-[var(--shadow-pill)]` default) enabled across `GlassPillDock` (`dragScale={1.07}`) and all `AppPillSegmentedControl` & `AppPillTabs` call sites (`draggable = true`, `dragScale={1.04}`):
    - **Pixel-locked vertical CSS `inset-y-0` & `0.0px` horizontal alignment:** Locks the `m.span` indicator vertically via CSS `inset-y-0 left-0` (zero vertical drift on fractional DPR screens) and animates strictly `x`, `width`, and drag `scale`, using `Math.round` on `x`/`width` relative to `trackEl.clientLeft` with a `>= 36px` width floor and a single `260ms` idle settle check.
    - **Overflow-Safe Universal Dragging & Native Scroll Preservation:** Detects whether an ancestor `ScrollablePillShell` (`data-pill-scroll-container="true"`) overflows horizontally. When all options fit (`data-pill-draggable="true"`), every pill applies `touch-action: none` so scrubbing starts from any item; when overflowing (`data-pill-draggable="active-only"`), dragging the active pill (`touchAction: 'none'`) scrubs magnetically with container edge auto-scroll while dragging inactive pills preserves native horizontal scroll. Automatically skips disabled pills, suppresses trailing synthetic `click` events after drag commit, and marks hovered target pills with `data-drag-target="true"` for instant label highlight transfer.
    - **Firefox Android & desktop magnetic detent scrubbing & pop-out lens lift:** Attaches temporary `window` `pointermove` (`passive: false`), `pointerup`, and `pointercancel` listeners on `pointerdown` alongside best-effort `setPointerCapture`, triggers drag at `4px` (`DRAG_THRESHOLD_PX`), fires `onDragStateChange(true/false)` so `GlassPillDock` pauses scroll-auto-hide while scrubbing, blends indicator X magnetically toward the nearest option center (`0.35` pull), lifts scale (`1 -> dragScale`), and guarantees a valid spring-snap (`stiffness: 420, damping: 32, mass: 0.75`) on `pointerup` / `pointercancel`.
    - **Floating live page-title preview:** When `getDragLabel` is provided (e.g., `GlassPillDock`), renders an opaque elevated pill tooltip (`data-testid="sliding-pill-drag-preview"`, `bottom-[calc(100%+10px)]`, `bg-[var(--surface-elevated)] border border-[var(--border-subtle)] shadow-md`) centered above the dragged thumb via `MotionValue` with `AnimatePresence` pop-in/out.
  - **`useMagneticSwitchDrag`** (`useMagneticSwitchDrag.ts`): Reusable pointer-captured horizontal drag hook integrated into `AppPillSwitch` (`m.span` thumb with inline `transition: 'none'` so CSS transitions never fight Motion). Triggers at `> 4px` horizontal movement via window `pointermove`/`pointerup`/`pointercancel`, applies `0.22` magnetic pull and `1.08` lift scale, previews target checked state live past midpoint + commits on flick/midpoint release, suppresses trailing click events to prevent double-toggle, and preserves tap, Space/Enter keyboard toggling, and `useReducedMotion()` compliance.
  - `PresenceSurface` & `usePresence`: Manages enter/exit animations and native `inert` on exiting overlays (`instantEnter` support for `CommandPalette`).
  - `RouteTransition` & Eager Primary-Tab / Cached Homepage Routing: All 6 primary bottom-dock pages (`HomePage`, `NewsPage`, `PortfolioPage`, `SmartMoneyPage`, `WatchlistAlertsPage`, `SettingsPage`) are eager-imported in `App.tsx`, while secondary detail routes (`StockDetailPage`, `FundProfilePage`) remain lazy-loaded with `<Suspense>` placed inside `<RouteTransition>` so tab switches never stall on a Suspense fallback or unmount the transition wrapper. `RouteTransition` runs a non-blocking `180ms` (`ease: [0.22, 1, 0.36, 1]`) `±12px` X compositor enter + opacity fade inside `overflow-x-clip` on every route change after cold mount (`isColdMountRef`, degrading to `110ms` opacity dissolve under `useReducedMotion()`). `HomePage` caches command-center queries via TanStack `useQuery` (`staleTime: 60_000`, `gcTime: 10 * 60_000`, `refetchOnWindowFocus: false`) so returning to `/` renders instantaneously with zero loading flash while WebSocket updates keep data live and `Sync` forces a fresh `skipCache: true` fetch. `RouteFocusManager` updates `document.title`, focuses `main h1`, and resets scroll to top via `window.scrollTo({ top: 0, left: 0, behavior: 'instant' })` on client-side route transitions unless `window.location.hash` is set (skipped on cold load).
- **`ScrollablePillShell`** (`ScrollablePillShell.tsx`, exported from `design-system/index.ts`):
  - Renders an intact phone-width outer pill capsule (`relative max-w-full min-w-0 overflow-hidden border border-[var(--hairline-border)] bg-[var(--surface-low)] p-1`, `uxRadius('pill')`, `fullWidth ? 'w-full' : 'inline-flex max-w-full'`) so outer pill borders are never clipped open on narrow mobile viewports.
  - Wraps an internal horizontal scroll track (`data-pill-scroll-container="true"`, `overflow-x-auto overscroll-x-contain no-scrollbar flex items-center`) with reactive left/right translucent edge depth fades (`canScrollLeft` / `canScrollRight` tracked via `scroll` + `ResizeObserver`).
  - **Horizontal-Only Scroll Discipline (Zero `scrollIntoView`):** Tracks `prevValueRef` and calls `scrollEl.scrollTo({ left: targetLeft, behavior: reducedMotion ? 'auto' : 'smooth' })` **only** when the active value actually changes after initial mount — **never** calling `element.scrollIntoView()` and never yanking vertical window scroll on 1 Hz live data ticks.
- **`AppCustomizationSheet`** (`AppCustomizationSheet.tsx`):
  - Props: `{ isOpen, onClose, title, subtitle?, sections?, onMoveSection?, extraControls?, onResetDefaults?, 'data-testid'? }`. Responsive right/bottom drawer for toggling visibility, reordering modules, tuning section counts, and resetting defaults.
- **`AppPillSwitch`** (`AppPillSwitch.tsx`):
  - Props: `{ checked, onChange, label, description?, variant?: 'card' | 'inline', disabled?, id?, className?, 'data-testid'? }`. Uses `uxSurface` (`rounded-nested`) for `card`, `uxRadius('pill')` for tracks (`touch-none select-none`), and `m.span` `.meridian-switch-thumb` (`shadow-[var(--shadow-pill)]`, `transition: 'none'`) driven by `useMagneticSwitchDrag`.
- **`AppPillSegmentedControl<T extends string>` & `AppPillTabs<T extends string>`**:
  - Both wrap draggable `SlidingPillTrack` (`draggable = true`, `dragScale={1.04}`, `onSelectId`, `indicatorClassName="bg-[var(--surface-lowest)] shadow-[var(--shadow-pill)]"`) inside `ScrollablePillShell`, preserving `role="radiogroup"`/`"radio"` and `role="tablist"`/`"tab"`, `fullWidth`, arrow/Home/End keyboard navigation, intact phone-width pill borders, edge depth fades, overflow-safe magnetic drag, and horizontal-only scroll discipline.
- **`AppSheet`** (`AppSheet.tsx`):
  - Renders via `createPortal(..., document.body)` at `z-[60]` so backdrops and sheets always stack cleanly above `GlassPillDock` (`z-40`) and are never trapped inside transformed or scrolled ancestor stacking contexts.
- **`AppPillButton`** (`AppPillButton.tsx`), **`AppStatusBadge`** (`AppStatusBadge.tsx`), **`AppFloatingToolbar`** (`AppFloatingToolbar.tsx`, accepts direct `motionProps?: AppFloatingToolbarMotionProps` to animate `.control-toolbar-surface` without ancestor Backdrop Roots), **`FlatDataCard`** (`FlatDataCard.tsx`, consumes global `--density-*` and `shadow-[var(--shadow-card)]` on `default`/`elevated`), **`AppSnackbarHost`**, **`EmptyState`**, **`InlineError`**: Canonical Flat 2D / Pill primitives emitting `data-layer="content"` (or `data-layer="control"` on `AppFloatingToolbar`) and using `uxRadius()` / `uxMotion()`.

### 5.3 Legacy `Glass*` Compatibility Wrapper Map (`apps/web/src/components/glass/index.ts`)

Existing `Glass*` imports across pages remain valid and delegate directly to the canonical Flat 2D / Two-Layer primitives (new code should import directly from `apps/web/src/design-system`):

| Legacy Wrapper | Delegates To | Notes |
|---|---|---|
| `GlassVessel` | `FlatDataCard` | Preserves `variant`, `padding`, `tone`, `readingWell` (`data-layer="content"`, `shadow-[var(--shadow-card)]`). |
| `GlassButton` | `AppPillButton` | Re-exports `GlassButtonActiveTone` (`AppPillButtonActiveTone`), full `active` + `activeTone` support. |
| `GlassBadge` | `AppStatusBadge` | Adds semantic label formatting for `severity`, `impact`, `relevancy`, `surprise`, `provenance`, `entity`. |
| `GlassSegmentedPill` | `AppPillTabs` (`mode="tabs"`) or `AppPillSegmentedControl` (`mode="segmented"`) | Preserves segmented/tabs ergonomics with `ScrollablePillShell` + draggable `SlidingPillTrack`. |
| `GlassPillDock` | `AppFloatingToolbar` + `SlidingPillTrack` | Responsive sticky desktop top dock + fixed mobile icon-only/expanding bottom dock (`data-layer="control"`, direct `motionProps` with zero ancestor `clip-path`/Backdrop Root, `leading-snug py-0.5` descender headroom, `useScrollNavVisibility` fast-downward-scroll hide) with Firefox Android-safe magnetic drag & `getDragLabel` live preview. |
| `GlassSheet` | `AppSheet` | Centered/right/bottom opaque overlay with `PresenceSurface` (`inert` on exit) and focus trap (`data-layer="content"`). |
| `GlassOrb` | Domain visualization | Single-origin concentric SVG radial progress/status ring (`inset-0 h-full w-full`, removing mismatched CSS `border` when rendering progress arcs for `0.0px` concentricity, `shadow-[var(--shadow-orb)]`) with centered truncated inner text (`w-full max-w-[78%] px-1.5 text-center`, `text-xs >= 12px`; Market Clock, Gemini Quota, Portfolio allocation, Upcoming Events countdown with compact `BoC`/`FOMC`/`CPI`/`Jobs`/`GDP`/`PCE` sublabels, Live AI Analysis spinner). |
| `BubbleMarketMap` | Domain visualization | Deterministic circle-packed SVG market-cap map (`computePackedBubbles`). |

### 5.4 Permanently Forbidden UI Patterns (Zero-Tolerance Uniformity Rules)

1. **Zero raw form toggle elements:** Never write `<input type="checkbox">` or `<input type="radio">` in `apps/web/src/`. Use `AppPillSwitch` or `AppPillSegmentedControl`.
2. **Zero hand-rolled toggle buttons or segmented `<div>`s:** Never write `<button aria-pressed={...}>`, custom `role="switch"`, custom `role="radiogroup"`, or custom `role="tablist"` outside `apps/web/src/design-system/`.
3. **Zero content-layer blur:** Never apply `backdrop-filter` or `backdrop-blur-*` anywhere outside `.control-toolbar-surface` in `tokens.css`.
4. **Zero raw visual literals or hardcoded radii:** Never use hardcoded `#hex` colors, raw Tailwind palette classes (`bg-slate-*`, `text-white`, `bg-emerald-*`, etc.), `transition-all`, arbitrary `rounded-[...]` radii, raw Tailwind size radii (`rounded-sm/md/lg/xl/2xl/3xl`), or sub-12px font utilities (`text-[8px]`–`text-[11px]`) in non-test TS/TSX.
5. **Zero custom rAF physics, nested `FlatDataCard` / 3-layer well nesting on feeds, `element.scrollIntoView()` in pill controls, or optical gimmicks:** Never reintroduce custom `requestAnimationFrame` spring loops, DOM-measured sliding droplets, SVG specular rim filters, ambient mist canvases, `element.scrollIntoView()` inside horizontal pill controls, nested `FlatDataCard` inside `FlatDataCard`, or `readingWell` wrapping `NewsCard` / `NewsFeed` (`motion/react` via `MotionProvider` synchronous `LazyMotion` + `domDrag` is permitted strictly for pointer-driven pill gestures and route transitions).

---

## 6. Plain-English UX, Calm Financial Color Restraint & Progressive Disclosure

- **Calm Financial UI Color Restraint:** Semantic green (`--gain`) and red (`--loss`) are reserved **strictly** for focused price/performance analytics (such as Stock Detail history) and real error/critical states. Never render redundant bright-green `• Live` badges on quiet/normal status headers — reserve provenance badges for degraded (`Cached` / `Delayed` / `Unavailable`) or contextual states so the canvas remains calm and high-signal:
  - **Homepage (`HomePage`, `HomeMarketsStrip`, `HomePortfolioCard`):** Session Leaders/Laggards, Markets strip, and Portfolio summary use clean unboxed typographic deltas (`font-mono tabular-nums` with `▲`/`▼` directional cues, zero heavy filled green/red background boxes or pulsing dots) and muted section header icons (`text-[var(--text-muted)]`).
  - **News (`NewsPage` + `NewsCard`):** Both News Radar and feed cards render through unified 2-level progressive-disclosure `<NewsCard>` (eliminating duplicate 9-badge radar walls): primary scan displays headline, concise summary, calm neutral metadata, and at most one subtle urgency cue when `CRITICAL`; secondary AI diagnostics (match %, surprise, horizon, source count, model, Discord status) reveal inside tap-to-expand `Details` in calm neutral styling — zero bright-green match or Discord-sent badge walls.
  - **Admin Portal (`AdminPage`):** Summary stat capsules use calm neutral `--surface-default` / `--hairline-border` chrome (subtly tinting the `Pending` numeric value only when `stats.pending > 0`); `approved` user rows use calm `tone="neutral"` badges (reserving `warn`/`loss` tints strictly for active `pending`/`suspended` users), and user action buttons use neutral subtle hairline pills (danger tone strictly on inline Delete confirmation).
  - **Watchlist (`WatchlistAlertsPage`):** Status cues render as quiet muted inline copy (`text-xs text-[var(--text-muted)]`) rather than loud amber/yellow alert pill biscuits.
- **2-Level Progressive Disclosure:** Keep Level 1 (cards, list rows, overview tiles) focused on glanceable primary KPIs (ticker, price, delta, concise headline/status); defer Level 2 secondary diagnostics, dense breakdowns, and configuration controls to tabs, expandable disclosures, or `AppSheet` / `AppCustomizationSheet` drawers.
- **Plain-English Copy:** User-facing labels avoid internal engineering jargon (e.g., SQLite, WAL, internal bucket names) in favor of concise, beginner-friendly financial phrasing.
- **Tabular Numerals & Slashed Zero:** Tables, numeric inputs, `.tabular-nums`, and `.font-mono` enforce `font-variant-numeric: tabular-nums lining-nums` (`.font-mono` also adds `slashed-zero`) so live price ticks never shift column alignment.
- **Non-Color Gain/Loss Cues:** `DualPrice` and chart summaries always pair color with explicit directional arrows (`▲`, `▼`, `•`) and `aria-label` descriptions.
- **Explicit Dual Currency & Honest Provenance:** Prices display explicit currency codes (`US$` / `CA$` via `formatDualPrice`) and honest provenance (`Cached` / `Delayed` / `Unavailable`, or contextual `Live` only when explicitly required) — never synthetic or fabricated numbers.
- **6-Second Undo Safety Net:** Destructive or reversible UI removals (watchlist removals, alert dismissals, position edits/deletions, blocklist rule removals) trigger `AppSnackbarHost` via `showSnackbar({ ..., actionLabel: 'Undo', onAction })` with a 6-second (`6000ms`) timer that pauses on hover or keyboard focus.

---

## 7. Full-Stack UI <-> Backend & API Integration Map

This section maps how UI design tokens, user preferences, REST APIs, Zod schemas, SQLite tables, WebSocket realtime events, provenance badges, auth/unlock gates, and Undo snackbars connect end-to-end across `@meridian/web`, `@meridian/shared`, and `@meridian/backend`.

### 7.1 Theme, Accessibility & Settings End-to-End Persistence Flow

```text
apps/web/index.html (pre-paint inline script, [data-booting="true"])
  └─ reads localStorage: meridian:{theme, customTheme, customThemeVars, contrast, palette, density, reducedMotion, primaryCurrency, appSettings}
       │
       ▼
apps/web/src/hooks/useTheme.ts + apps/web/src/lib/customTheme.ts (useSyncExternalStore + useMemo-wrapped return)
  ├─ updates <html data-theme | data-contrast | data-palette | data-density | .dark | .reduced-motion>, 51 inline custom CSS vars (when theme==='custom'), & <meta name="theme-color">
  ├─ updateSettings(patch) -> optimistic local update + 3s lastLocalMutationAt anti-snap-back guard
  └─ sends minimal PATCH via PUT /api/settings (credentials: 'include')
       │
       ▼
packages/shared/src/types/user.ts (AppSettings, ThemeMode [incl. 'custom'], CustomThemeConfig, ContrastLevel, ColorblindPalette, InformationDensity)
       │
       ▼
apps/backend/src/routes/owner.ts (settingsPatchSchema via Zod — strict #RRGGBB hex validation + uppercase normalization for customTheme)
  └─ ownerStateService.updateSettings(userId, patch)
       ├─ SqliteStorage.updateAppSettings(userId, patch) -> SQLite `app_settings` (PK: user_id, PRAGMA user_version = 3, custom_theme_json)
       └─ realtime.broadcastToUser(userId, { type: 'state_sync', domain: 'settings' }) -> updates all open tabs/devices
```

- **Full Persisted `AppSettings` Fields:** `theme` (`daylight | sand | twilight | midnight | emerald | obsidian | oled | system | custom`), `customTheme` (`CustomThemeConfig | null` — `{ canvas, surface, accent }`, default `null`), `contrastLevel` (`standard | high`), `colorblindPalette` (`default | blue_orange`), `density` (`compact | comfortable | spacious`), `reducedMotionOverride` (`boolean`), `alwaysBlackSystemBars` (`boolean`), `overviewBubbleCount` (`1..10`, synced with `homepageLayout.limits.bubbleCount`), `overviewBubbleSymbols` (`string[]`), `homepageLayout` (`HomepageLayoutConfig` section visibility, ordering & density limits), `glassQuality` (`@deprecated`, default `'reduced'`), `primaryCurrency` (`USD | CAD`), `defaultChartRange` (`1D..MAX`), `showMovingAverages`, `showDrawdowns`, `showCatalystMarkers`, `discordAlertProfile`, `discordCategories` (7 toggles), `quietHoursEnabled/StartEt/EndEt/AllowCritical`, `anomalyPctThreshold`, `anomalyRelVolThreshold`.
- **Anti-Snap-Back Rule & 5-Section Menu Settings:** `SettingsPage.tsx` (decomposed into `?section=account|appearance|market|alerts|system` via `SettingsAppearanceSection`, `SettingsMarketSection`, `SettingsAlertsSection`, `SettingsSystemSection`, and `ThemeCustomizerSheet` + `HexColorWheel`) and `HomePage.tsx` (`AppCustomizationSheet`) never mirror persisted settings into stale local `useState`; every `AppPillSwitch`, `AppPillSegmentedControl`, `SurfaceTile`, and customization control mutates directly through `useTheme()` setters (`updateSettings(patch)` / `setCustomTheme` / `updateHomepageLayout`).

### 7.2 REST Endpoints → Shared Contracts → UI Surfaces & Provenance

All market, FX, macro, calendar, news, triage, portfolio, and SEC endpoints carry explicit `provenance: 'live' | 'cached' | 'unavailable'` and `asOf` ISO timestamps — rendered via `AppStatusBadge` (`variant="provenance"`) and `DualPrice`. Zero fake data is ever synthesized.

| Domain & Backend Router | Endpoints | SQLite / Service Layer | Frontend Hooks, Pages & UI Primitives |
|---|---|---|---|
| **Market, FX & Macro** (`routes/market.ts`, `macro.ts`, `calendar.ts`) | `GET /api/market/{overview,tickers,tickers/:symbol,tickers/:symbol/history?range=,compare?symbols=&range=,fx,status,earnings}`, `GET /api/macro`, `GET /api/calendar` | `MarketService`, `CalendarService` → `companies`, `quotes`, `ohlcv_daily`, `fx_rates`, `macro_quotes`, `calendar_events` | `HomePage` (`components/home/*`, `AppCustomizationSheet`, `GET /api/market/overview` API preserved), `StockDetailPage`, `useLiveQuotes` (shared `nowMs` tick), `HistoricalChart`, `BubbleMarketMap`, `DualPrice`, `AppStatusBadge` |
| **News & Critical Triage** (`routes/news.ts`, `triage.ts`) | `GET /api/news`, `/api/news/counts`, `/api/news/sentiment/:symbol` (alias `/api/sentiment/:symbol`), `/api/news/:id`, `GET /api/triage/feed`, `POST /api/triage/:id/feedback` (`useful\|false_alarm\|mute_6h`), `POST /api/triage/test-discord` | `NewsService`, `TriagePipeline`, `GeminiQuotaGovernor` → `news_articles`, `sentiment_snapshots`, `news_triage_log`, `alert_cooldowns`, `noise_blocklist`, `feed_etag_cache` | `NewsPage` (`RadarSkeleton`), `NewsFeed`, `NewsCard` (`SurfaceTile` flattened hierarchy), `StockDetailPage`, `SettingsPage` |
| **Smart Money (SEC EDGAR)** (`routes/smartMoney.ts`) | `GET /api/smart-money/{tickers/:symbol,8k,funds,funds/:fundId,insiders,alerts}` *(13F responses include `SEC_13F_LAG_NOTICE`)* | `SmartMoneyService` → `funds`, `institutional_holdings`, `insider_trades`, `sec_8k_events` | `SmartMoneyPage` (`AppPillTabs`, `SurfaceTile`), `FundProfilePage`, `FundPortfolioChart`, `StockDetailPage` |
| **Per-User Owner State** (`routes/owner.ts`) | `GET/PUT /api/settings`, `GET/PUT /api/watchlist`, `POST /api/watchlist/add-custom`, `DELETE /api/watchlist/:symbol`, `GET /api/portfolio`, `PUT/DELETE /api/portfolio/:symbol`, `GET/POST/DELETE /api/topics`, `GET/POST/DELETE /api/noise-blocklist`, `GET/POST/DELETE /api/alerts`, `POST /api/alerts/:id/read` | `OwnerStateService` (scoped by `req.user?.id ?? 'default'`) → `app_settings` (incl. `homepage_layout_json` & `custom_theme_json`), `watchlist`, `portfolio_positions`, `custom_watch_topics`, `noise_blocklist`, `alert_rules`, `alert_events` → broadcasts per-user WS `state_sync` | `useTheme`, `useWatchlist`, `useAlerts`, `HomePage` (`AppCustomizationSheet`), `SettingsPage` (5-section menu + `ThemeCustomizerSheet`), `PortfolioPage`, `WatchlistAlertsPage` (`AppPillSwitch`, `AppSheet`, 6s Undo `AppSnackbarHost`) |
| **Search, Release Info & Server Ops** (`routes/search.ts`, `server.ts`, `app.ts`) | `GET /api/search?q=`, `GET /api/health` (`200\|503`, incl. `releaseType` & `minSupportedVersion`), `GET /api/release` *(public, auth/unlock-exempt, `no-store`)*, `GET /api/server/health` (`200\|503`), `GET /api/server/quota`, `POST /api/server/backup` | `SqliteStorage.createHotBackup()` (`VACUUM INTO`), `GeminiQuotaGovernor` (`gemini_quota_usage`), `getReleaseInfo()` (`RELEASE_MANIFEST`) | Command Palette (`Ctrl/Cmd+K`, `AppSheet` `instantEnter`), `AppShell` (`GlassOrb` market clock & quota + `"Update"` pill button), `UpdatePromptModal`, `AdminServerHealthTab` |

### 7.3 Realtime WebSocket (`/ws`) & SSE Fallback (`/api/stream`)

- **Transport (`apps/web/src/hooks/useLiveQuotes.ts` ↔ `apps/backend/src/realtime/hub.ts`):** Auto-connects `/ws` with exponential backoff; degrades automatically to SSE (`/api/stream`, `{ withCredentials: true }`) and HTTP polling if WebSocket drops. Exposes shared module-level `nowMs` tick synced with `statusTickTimer` (`visibilityState` aware).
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
  - **Expanded mode (`expanded === true` → `AppSheet` `size="xl"`, dynamically scaled up to `max-w-4xl` / `max-h-[88vh]`):** Renders `latestRelease.markdown` inside `<SurfaceTile>` using `react-markdown` + `remark-gfm`, plus a collapsible `"Earlier releases (N)"` (`aria-expanded`) disclosure listing skipped releases with `AppStatusBadge` version pills (`loss` for `forceUpdate`, `neutral` otherwise).
- **Cookie-Safe Update Execution (`applyUpdate()`):** Records `meridian:pwaUpdatedTo` in `sessionStorage`, runs `purgeAllPwaCaches()` (`clearWorkboxPrecaches` alias preserved) to delete **all** `CacheStorage` buckets (Workbox precaches, runtime caches, and chunk caches) while preserving `HttpOnly` auth/unlock cookies (`meridian_session`, `meridian_unlock`) and `localStorage` preferences, triggers bounded `registration.update()` (`1500ms`), and activates a waiting worker via `updateSW(true)` with a `1500ms` fallback guard — or unregisters stale Service Workers via `navigator.serviceWorker.getRegistrations()` (`1000ms` timeout) when no waiting worker exists (common on Firefox Android) — before navigating via cache-busting `window.location.replace` (`?_v=<targetVersion>`, preserving path & hash). On mount, `usePwaUpdate` cleanly strips `_v` via `window.history.replaceState` and displays `"Updated to v<version>"` (`tone: 'gain'`) once via `showSnackbar`.

---

## 8. Automated UI & Visual Quality Gates

- **`npm run tokens:build` (`scripts/build-tokens.mjs`):** Compiles `tokens/*.tokens.json` into `tokens.generated.css` and `design-system/tokens.ts`.
- **`npm run tokens:check` (`scripts/check-contrast.mjs`):** Verifies WCAG 2.2 AA and APCA Lc contrast across all 21 theme/accessibility matrices (**294/294** pairs passing).
- **`npm run lint:ui` (`scripts/lint-ui-tokens.mjs`):** Enforces hardcoded hex ban, raw Tailwind palette ban, `transition-all` ban, arbitrary `rounded-[...]` and raw Tailwind radius (`no-raw-tailwind-radius`) bans, sub-12px font ban, `backdrop-filter` boundary check (`.control-toolbar-surface` only), `no-raw-form-toggles`, `no-cross-feature-deep-import`, `no-nested-flat-data-card`, Stylelint on `tokens.css` & `tokens.generated.css`, and the contrast gate.
- **`npm run test:e2e` (`scripts/run-e2e.mjs` + `apps/web/e2e/audit.spec.ts` + `apps/web/e2e/pill-nav-ux.spec.ts`):** Serves `apps/web/dist` locally and runs Playwright across `desktop-1440`, `desktop-1024`, and `mobile-390` viewports covering core routes in `daylight`, `twilight`, and `obsidian` themes, 6-tab mobile bottom pill expansion & sliding highlight checks, `.control-toolbar-surface` `blur(18px)` translucency vs opaque content layer, ancestor Backdrop-Root walk verification (`clipPath === 'none'`, `opacity === '1'`, `filter === 'none'`, `maskImage === 'none'` above mobile `.control-toolbar-surface`), 5-section Settings menu + Theme Studio / HC / CVD flows, Homepage `AppCustomizationSheet` SQLite roundtrips, 200% font-scale zoom checks, and chaos-data stress checks.

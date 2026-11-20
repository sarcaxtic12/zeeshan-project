# Meridian Design Guide — Obsidian Carbon & Financial Broadsheet

> Authoritative design system specification for **Meridian**, an institutional-grade equity intelligence, dual-currency (USD/CAD) pricing, smart-money filing, and AI research terminal.

---

## 1. Visual Identity & Core Principles

Meridian operates in two distinct, purpose-built tonal environments:

- **Obsidian Carbon (Dark — Default)**: Matte obsidian and carbon surfaces (`#0B0C0E` -> `#121417` -> `#181B20`), crisp `1px` architectural hairlines (`#242830`), high-contrast paper-white typography (`#F2F3F5`), and **Signal Copper (`#D9822B`)** for active instrumentation. Designed for prolonged multi-screen equity research without halation or neon glare.
- **Financial Broadsheet (Light)**: Warm archival newsprint canvas (`#F5F3EE`), crisp white broadsheet cards (`#FFFFFF`), warm alabaster recessed surfaces (`#ECE9E2`), deep ink typography (`#141619`), and **Burnt Copper (`#B45309`)** for high-contrast interactive focus.

### Design Tenets

1. **Instrument Precision over Decorative Fluff**: Every pixel conveys price, spread, filing authority, or navigation state.
2. **Architectural Restraint**: Sharp `2px` / `4px` / `6px` corners, `1px` structural hairlines, and opaque surface layering replace rounded pill containers and frosted glass.
3. **Tabular Numeric Integrity**: All prices, FX rates, changes, timestamps, percentages, volumes, and market caps render in `IBM Plex Mono` with `tabular-nums` so streaming quotes never induce horizontal jitter.
4. **Accessible Dual-Signal Telemetry**: Gain/loss states never depend on color alone; every delta pairs color with directional glyph (`▲` / `▼`) and explicit sign (`+` / `-`).

---

## 2. Color Tokens & Contrast Rules

All colors are defined as CSS custom properties in `apps/web/src/styles/tokens.css` and mapped in `apps/web/tailwind.config.ts`.

### Dark Mode — "Obsidian Carbon" (`:root, [data-theme='dark']`)

| Token | Value | Role |
|---|---|---|
| `--bg-canvas` | `#0B0C0E` | Primary viewport backdrop |
| `--bg-surface` | `#121417` | Cards, panels, top bar, side navigation, drawers |
| `--bg-elevated` | `#181B20` | Table headers, secondary panels, active nav tiles |
| `--bg-hover` | `#20242B` | Interactive row/button hover fill |
| `--bg-input` | `#0E1013` | Form inputs, native `<select>`, search fields |
| `--border-subtle` | `#242830` | Default `1px` structural hairline |
| `--border-strong` | `#363C48` | Input frames, elevated dividers, active borders |
| `--text-primary` | `#F2F3F5` | Headings, primary prices, ticker symbols |
| `--text-secondary` | `#A4ABB8` | Company names, descriptive metadata, inactive labels |
| `--text-muted` | `#777F8E` | Micro labels, timestamps, axis ticks |
| `--accent` | `#D9822B` | Primary actions, active timeframe/mode indicator, chart line |
| `--accent-hover` | `#E6943F` | Hover state for primary accent buttons |
| `--accent-soft` | `rgba(217, 130, 43, 0.13)` | Subtle active highlight tint |
| `--accent-fg` | `#0B0C0E` | Text/icon color **on** `--accent` fills (WCAG AAA contrast) |
| `--gain` / `--gain-text` | `#1FA971` / `#2EC98A` | Positive deltas, bullish sentiment, buy clusters |
| `--gain-soft` | `rgba(31, 169, 113, 0.13)` | Positive tick flash & badge wash |
| `--loss` / `--loss-text` | `#E04F5F` / `#F26D7B` | Negative deltas, bearish sentiment, sell clusters |
| `--loss-soft` | `rgba(224, 79, 95, 0.13)` | Negative tick flash & badge wash |
| `--warn` / `--warn-text` | `#C99A2E` / `#E0B44A` | Delayed/stale feed notices, SMA 200 line, neutral caution |
| `--warn-soft` | `rgba(201, 154, 46, 0.13)` | Caution callout wash |

### Light Mode — "Financial Broadsheet" (`[data-theme='light']`)

| Token | Value | Role |
|---|---|---|
| `--bg-canvas` | `#F5F3EE` | Warm newsprint viewport canvas |
| `--bg-surface` | `#FFFFFF` | Crisp paper cards, header, side navigation |
| `--bg-elevated` | `#ECE9E2` | Table headers, secondary strips, inactive pills |
| `--bg-hover` | `#E3DFD6` | Interactive row/button hover fill |
| `--bg-input` | `#FFFFFF` | Form inputs, native `<select>` |
| `--border-subtle` | `#DDD8CE` | Default `1px` rule |
| `--border-strong` | `#C5BEB1` | Input outlines, prominent dividers |
| `--text-primary` | `#141619` | Editorial ink headings, primary prices |
| `--text-secondary` | `#4A505C` | Secondary metadata |
| `--text-muted` | `#69707D` | Muted captions, axis labels |
| `--accent` | `#B45309` | Burnt Copper primary actions & active chart stroke |
| `--accent-hover` | `#92400E` | Accent hover state |
| `--accent-soft` | `rgba(180, 83, 9, 0.11)` | Subtle active copper tint |
| `--accent-fg` | `#FFFFFF` | Text/icon color **on** `--accent` fills (WCAG AA+ contrast) |
| `--gain` / `--gain-text` | `#0E7C50` / `#0A6842` | Positive deltas & gain indicators |
| `--gain-soft` | `rgba(14, 124, 80, 0.11)` | Positive badge wash |
| `--loss` / `--loss-text` | `#C22F3D` / `#A82330` | Negative deltas & loss indicators |
| `--loss-soft` | `rgba(194, 47, 61, 0.11)` | Negative badge wash |
| `--warn` / `--warn-text` | `#9A6700` / `#7D5200` | Caution notices & secondary benchmarks |
| `--warn-soft` | `rgba(154, 103, 0, 0.12)` | Caution callout wash |

### Mandatory Accent Foreground Rule

Never hardcode `text-white` or `color: #fff` on elements using `bg-accent` (`var(--accent)`). In Obsidian Carbon, `#FFFFFF` on `#D9822B` fails contrast; in Broadsheet Light, `#0B0C0E` on `#B45309` fails contrast. Always use:

- Tailwind utility: `bg-accent text-accent-fg` (or `text-[var(--accent-fg)]`)
- Inline styles: `backgroundColor: 'var(--accent)', color: 'var(--accent-fg)'`

---

## 3. Typography & Numeric Formatting

- **UI Sans**: `'IBM Plex Sans', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif` (weights `400`, `500`, `600`, `700`).
- **Data Mono**: `'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace` (weights `400`, `500`, `600`, `700`).
- **Tabular Numerals**: `table`, `td`, `th`, `input[type='number']`, `.tabular-nums`, and `.font-mono` enforce `font-variant-numeric: tabular-nums; font-feature-settings: 'tnum' 1;`.

### Typographic Scale

| Role | Font | Size | Weight | Notes |
|---|---|---|---|---|
| Page Title (`<h1>`) | Sans | `20px–24px` | `600` | Tight tracking (`-0.015em`) |
| Section Header | Sans | `12px–14px` | `600` | Crisp `1px` bottom rule or compact header row |
| Primary Quote Readout | Mono | `24px–32px` | `600` | `tabular-nums`, paired USD/CAD |
| Table Header | Sans | `11px` | `600` | Uppercase, `tracking-wider`, `text-muted` |
| Data Cell / Badge | Mono | `12px–13px` | `500` | `tabular-nums`, `whitespace-nowrap` |
| Micro Telemetry | Mono | `10px–11px` | `500` | Timestamps, FX rate, axis labels |

---

## 4. Sharp Architectural Geometry & Surfaces

- **Border Radii**:
  - `--radius-sm`: `2px` (badges, compact tags, table pills, skeleton blocks)
  - `--radius-md`: `4px` (buttons, inputs, `<select>`, small tiles)
  - `--radius-lg`: `4px` (`.theme-surface` cards, panels, modals)
  - `--radius-xl`: `6px` (maximum outer shell for top-level overlays/drawers)
- **Strict Radius Ceiling**: Do **not** use `rounded-2xl` or `rounded-full` on rectangular buttons, banners, cards, badges, or chat bubbles. Reserve `rounded-full` strictly for `6px–8px` circular status dots and SVG circular scatter/point markers.
- **Opaque Chrome**: Header (`56px`), mobile telemetry bar, sticky table headers, and mobile bottom navigation must be **100% opaque** (`bg-surface`, `bg-elevated`) with crisp `1px solid var(--border-subtle)` borders. Scrollable data must never bleed through navigation text.
- **Active Navigation Indicator**: Desktop sidebar uses a `2px` left copper accent rule (`border-l-2 border-accent`); mobile bottom navigation uses a `2px` top copper accent rule (`border-t-2 border-accent`).

---

## 5. Prohibited Patterns (Anti-AI-Slop Checklist)

1. **ZERO Gradients**: No `linear-gradient`, `radial-gradient`, or SVG `<linearGradient>` anywhere in CSS, charts, or sparklines.
   - Chart area fills use flat solid fills at `fillOpacity="0.06"`.
   - Loading skeletons use flat opacity pulsing (`.skeleton-shimmer` -> `@keyframes skeletonPulse`).
2. **ZERO Frosted Glass / Backdrop Blur**: No `backdrop-blur-*` or translucent `bg-surface/95` / `bg-elevated/60` chrome.
3. **ZERO Emojis or Decorative Sparkles**: No `✨`, `🚀`, `📊`, or emoji glyphs in labels, headings, placeholders, or buttons. Use `1.5px`-stroke `lucide-react` technical icons.
4. **ZERO Duplicate Floating Triggers on Mobile**: Mobile viewports (`< 1024px`) open the Research AI sheet solely from the top header `Research AI` 48dp touch control so no floating pill ever overlaps lower table rows (`LLY`, etc.). Desktop (`lg:inline-flex`) keeps the compact corner dock launcher in addition to the header trigger.
5. **ZERO Stretched Native `<select>` Elements**: Every `<select>` specifies explicit compact height (`h-10 md:h-9 py-0 leading-normal`) and `bg-input border border-strong rounded`.

---

## 6. Non-Color Gain/Loss Markers & Motion Accessibility

- **Directional Markers**: Positive changes always include `▲` and/or `+` (`▲ +2.35%`); negative changes always include `▼` and `-` (`▼ -1.25%`). Flat `0.00%` displays `• 0.00%` or `0.00%` in neutral secondary ink.
- **Tick Flash**: `.tick-up` and `.tick-down` apply a `680ms` transient wash (`--gain-soft` / `--loss-soft`) with zero layout shift.
- **Reduced Motion**: Both `@media (prefers-reduced-motion: reduce)` and `:root.reduced-motion` clamp animations and transitions to `0.001ms`.
- **Keyboard Focus**: `:focus-visible` renders a crisp `2px solid var(--accent)` outline with `2px` offset.

---

## 7. Component & Data Visualization Standards

- **Charts & Sparklines**:
  - Primary price line: `var(--accent)` (`1.75px` solid stroke, flat `fillOpacity="0.06"` polygon).
  - Moving averages / benchmarks: `var(--gain)` (SMA 50), `var(--warn)` (SMA 200), `var(--text-muted)` dashed (`S&P 500`).
  - Projection bands & fan cones: crisp stepped fills at low flat opacity (`0.08`–`0.16`), solid median trajectory line.
  - Gridlines: `1px` dashed or solid `--border-subtle`.
  - **React Hook Order**: All `useState`, `useMemo`, `useRef`, `useEffect` calls in chart components must execute unconditionally *before* any early loading/empty `return` branch.
- **Header & Telemetry Bar (`1440px`)**:
  - Single `56px` (`h-14`) top row. Telemetry pills (`Market Open`, countdown, `1 USD = X.XXXX CAD`, `USD/CAD`, theme toggle, `Research AI`) use `whitespace-nowrap shrink-0` so the header never wraps to two lines.
- **Error Resilience**: Route content is wrapped in an `ErrorBoundary` presenting a sharp bordered diagnostic card with retry and reset-to-markets actions.

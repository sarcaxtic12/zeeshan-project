> [!WARNING] Partially outdated: the Liquid Glass engine (blur, springs, droplets, `engine/liquidGlass/`) described here was removed in `v0.2.1`. The UI is flat 2D pills. See `AI_PROJECT_HANDBOOK.md` §0.2 and §5.1 for the authoritative state.

# Meridian V2 Design Guide — Daylight Mist & Twilight Slate (Native Liquid Glass Design System)

> Authoritative visual, motion, optical, and accessibility specification for **Meridian V2** — a calm, single-owner personal market intelligence server, dynamic Critical News Discord Sentinel, and installable mobile/desktop PWA.

---

## 1. Visual Philosophy: Human Craft & Calm Editorial Glass

Meridian V2 leaves behind V1's harsh `#0B0C0E` dark hacker-terminal aesthetic in favor of a serene, tactile, light-first editorial experience inspired by **Apple iOS 26 / visionOS Liquid Glass**, **Dieter Rams / Braun industrial calm**, **Craft Docs**, and **Wealthsimple**.

### Core Design Tenets

1. **Light-First Calm ("Daylight Mist" Default)**: The default workspace opens on a luminous pearl-alabaster ambient mist (`#EDF2F7` → `#F6F8FB` → `#EAEFF5`) with warm slate typography (`#182230`) — designed to be read comfortably on a phone screen in morning daylight or on a desktop monitor without dark-mode halation.
2. **Soft Evening Companion ("Twilight Slate")**: Dark mode is a gentle Nordic evening slate (`#191F2B` → `#202736`) with smoky quartz vessels and warm alabaster ink (`#E8EEF5`) — never pitch-black `#000000` or `#0B0C0E`.
3. **Genuine Physical Optics, Zero CSS Slop**: Glass surfaces are driven by a self-contained native TypeScript mini-engine (`apps/web/src/engine/liquidGlass/`) combining real damped harmonic oscillator springs, pointer-tracked Fresnel specular highlights, calibrated SVG edge refraction, and velocity-driven liquid droplet morphing — while maintaining `0%` idle CPU when springs settle or tabs are backgrounded.
4. **Organic Geometry Everywhere**: Rigid `2px`/`4px` square containers and boxy treemaps are banned. The entire interface speaks a unified grammar of **true circles (`50%`)**, **capsules (`9999px`)**, and **continuous-curvature squircles (`18px`–`32px`)**.
5. **Data Legibility Above Decoration (Calm Reading Well)**: Optical lensing and specular refraction live strictly on the glass perimeter, orbs, and interactive capsules. Financial charts, OHLCV candlesticks, SEC filings, and tabular prices sit inside an optically undistorted inner **Calm Reading Well** guaranteed to meet WCAG AA `>= 4.5:1` contrast.
6. **Visual Honesty (Zero-Fake-Data Policy)**: Every live module displays explicit data provenance (`live`, `cached`, or `unavailable`) with its true timestamp. Missing or rate-limited feeds render calm, honest empty or cached states — never fabricated numbers, synthetic analyst targets, or decorative filler.

---

## 2. Exact Color Tokens & Contrast System

All theme tokens live in `apps/web/src/styles/tokens.css` and are mapped into Tailwind utilities in `apps/web/tailwind.config.ts`. Theme preference is persisted in single-owner SQLite `app_settings.theme` (`'daylight' | 'twilight' | 'system'`).

### 2.1 Light-First Default — "Daylight Mist" (`:root, [data-theme='daylight']`)

| Role | Token / Value | Usage |
|---|---|---|
| **Ambient Canvas Mist** | `#EDF2F7` → `#F6F8FB` → `#EAEFF5` | Multi-stop pearl-alabaster viewport backdrop with subtle moving caustics (`opacity <= 0.18`) in cool silver, warm cloud white, and pale mineral sky |
| **Glass Vessel Fill** | `rgba(255, 255, 255, 0.58)` | Primary `GlassVessel`, `GlassOrb`, and dock body over `backdrop-filter: blur(22px) saturate(155%)` |
| **Glass Vessel Elevated** | `rgba(255, 255, 255, 0.74)` | Active sheets (`GlassSheet`), floating popovers, command lens, focused controls |
| **Calm Reading Well** | `rgba(255, 255, 255, 0.45)` | Crisp inner recessed surface (`18px` radius) protecting charts, tables, and filing rows from background noise |
| **Top Specular Rim** | `inset 0 1px 0 rgba(255, 255, 255, 0.88)` | Primary top-edge Fresnel light reflection on glass surfaces |
| **Bottom Ambient Bounce** | `inset 0 -1px 0 rgba(164, 182, 206, 0.25)` | Subtle cool underside rim reflection |
| **Diffused Glass Shadow** | `0 12px 32px -12px rgba(24, 39, 64, 0.10), 0 2px 6px rgba(24, 39, 64, 0.04)` | Soft multi-layered ambient elevation (never harsh black drop shadows) |
| **Text Primary (Warm Slate)** | `#182230` | Headings, ticker symbols, primary prices (NEVER pure `#000000`) |
| **Text Secondary** | `#536275` | Company names, triage summaries, descriptions |
| **Text Muted** | `#7C8B9E` | Timestamps, axis ticks, provenance captions, secondary metadata |
| **Primary Accent (Nordic Cerulean)** | `#2563A6` (soft `rgba(37, 99, 166, 0.11)`, fg `#FFFFFF`) | Primary buttons, active navigation state, primary chart stroke, focus outlines |
| **Gain / Bullish (Mineral Sage)** | `#15805B` (soft pill `rgba(21, 128, 91, 0.11)`) | Positive price deltas, bullish triage impact, insider cluster buys, gainer bubbles |
| **Loss / Bearish (Terracotta Coral)** | `#C9423B` (soft pill `rgba(201, 66, 59, 0.11)`) | Negative price deltas, bearish triage impact, critical bearish alerts, decliner bubbles |
| **Caution / Critical (Warm Ochre Amber)** | `#B7721B` (soft pill `rgba(183, 114, 27, 0.12)`) | Governance/mixed critical alerts, stale/cached provenance badges, low-quota warning (`< 20%`), SMA 200 |

### 2.2 Soft Dark Toggle — "Twilight Slate" (`[data-theme='twilight']`)

| Role | Token / Value | Usage |
|---|---|---|
| **Ambient Canvas Mist** | `#191F2B` → `#202736` | Calming Nordic evening slate gradient (NEVER `#000000` or `#0B0C0E`) |
| **Glass Vessel Fill (Smoky Quartz)** | `rgba(38, 47, 63, 0.56)` | Primary dark glass vessels & orbs over `backdrop-filter: blur(22px) saturate(145%)` |
| **Glass Vessel Elevated** | `rgba(48, 59, 78, 0.72)` | Floating sheets, modals, active dropdowns |
| **Calm Reading Well** | `rgba(22, 28, 39, 0.45)` | Optically crisp dark inner container (`18px` radius) for charts and tables |
| **Top Specular Rim** | `inset 0 1px 0 rgba(255, 255, 255, 0.14)` | Delicate moonlit upper rim sheen |
| **Bottom Ambient Bounce** | `inset 0 -1px 0 rgba(10, 14, 22, 0.35)` | Grounded lower edge separation |
| **Text Primary (Warm Alabaster)** | `#E8EEF5` | Headings, ticker symbols, primary prices |
| **Text Secondary** | `#A4B3C6` | Company names, AI explanations, body text |
| **Text Muted** | `#77879C` | Timestamps, chart axis ticks, quiet metadata |
| **Primary Accent (Soft Cerulean)** | `#5A9CE6` (soft `rgba(90, 156, 230, 0.15)`, fg `#0F1724`) | Active interactive controls, chart curve, focus outlines |
| **Gain / Bullish (Muted Sage)** | `#43B88C` (soft pill `rgba(67, 184, 140, 0.14)`) | Positive price moves, bullish triage pills, gainer bubbles |
| **Loss / Bearish (Soft Coral)** | `#E36B64` (soft pill `rgba(227, 107, 100, 0.14)`) | Negative price moves, bearish triage pills, decliner bubbles |
| **Caution / Critical (Warm Amber)** | `#E2A24C` (soft pill `rgba(226, 162, 76, 0.14)`) | Mixed/governance critical notices, cached feed indicators, low-quota warning |

### 2.3 Accessible Dual-Signal Telemetry

- Gain/loss values **never rely on color alone**. Every percentage or dollar delta pairs its semantic color with a directional glyph and explicit sign (`▲ +2.35%`, `▼ -1.42%`, `• 0.00%`).
- Every colored fill pairs with a WCAG AA verified foreground token (`--accent-fg`) rather than hardcoded white/black text.

---

## 3. Typography & Numeric Precision

- **UI & Editorial Display Sans**: `'Plus Jakarta Sans', 'Inter', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`
  - Display headings use optical tight tracking (`letter-spacing: -0.02em`) and airy line-height (`1.2`–`1.25`).
  - Body copy and AI "Why It Matters" briefings maintain calm readability (`14px`–`15px`, `line-height: 1.55`).
- **Financial Numerals & Tickers Mono**: `'JetBrains Mono', 'SF Mono', ui-monospace, Menlo, Consolas, monospace`
  - **Mandatory Tabular Rule**: Every price, FX rate, P&L figure, percentage delta, volume, relevancy score, countdown, and timestamp MUST apply:
    ```css
    font-variant-numeric: tabular-nums lining-nums;
    font-feature-settings: 'tnum' 1, 'lnum' 1;
    ```
    This ensures live WebSocket ticks never induce horizontal jitter.

### Typographic Scale

| Role | Font Family | Size | Weight | Tracking / Notes |
|---|---|---|---|---|
| Page Display Title (`<h1>`) | Plus Jakarta Sans | `22px–28px` | `600–700` | `-0.02em`, generous top/bottom whitespace |
| Vessel Section Heading | Plus Jakarta Sans | `15px–17px` | `600` | `-0.015em` |
| Hero Price Readout | JetBrains Mono | `28px–36px` | `600` | `tabular-nums lining-nums`, paired USD + CAD subtitle |
| Orb Center Readout | JetBrains Mono | `14px–20px` | `600` | Centered inside `GlassOrb` radial ring |
| Body / AI Why-It-Matters | Plus Jakarta Sans | `14px–15px` | `400–500` | Max 2 crisp sentences per triage summary |
| Capsule Pill / Badge Label | Plus Jakarta Sans / Mono | `11px–12px` | `600` | `whitespace-nowrap`, compact horizontal padding |
| Micro Telemetry / Axis | JetBrains Mono | `10px–11px` | `500` | Timestamps, `asOf` provenance, chart grid labels |

---

## 4. Organic Geometry Grammar (Circles, Capsules & Squircles)

Sharp `2px`/`4px` rectangular boxes are **prohibited** across Meridian V2. Every element conforms to one of three organic shapes:

| Primitive | Radius / Shape | Canonical Components |
|---|---|---|
| **True Circle / Orb** | `50%` (`aspect-square rounded-full`) | `GlassOrb` (Market Clock, USD/CAD FX, Gemini Quota ring, Server Pulse bead, Portfolio Health ring, Earnings/FOMC Countdown Orbs, Live AI Analysis orbital spinner), `BubbleMarketMap` stock bubbles, chart Catalyst Event Bubbles |
| **Capsule / Pill** | `9999px` (`rounded-full`) | `GlassPillDock` (floating top desktop island & bottom mobile thumb bar), `GlassSegmentedPill`, `GlassButton`, `GlassBadge`, Macro Pulse Strip pills, Watchlist / Position P&L capsules |
| **Continuous-Curvature Squircle** | `18px` / `24px–28px` / `32px` | Calm Reading Well (`rounded-[18px]`), `GlassVessel` (`rounded-[28px]`, padding `20px–28px`), `GlassSheet` floating drawers/modals (`rounded-[32px]`) |

### Navigation & Viewport Ergonomics

- **Desktop (`>= 1024px`)**: Centered floating frosted `GlassPillDock` suspended `14px` from the top edge (`border-radius: 9999px`) holding the 6 primary routes (`Overview`, `Radar`, `Portfolio`, `Smart Money`, `Watchlist`, `Settings`) alongside compact circular telemetry orbs (`Market Clock`, `USD/CAD`, `Gemini Quota`, `Server Pulse`).
- **Mobile PWA (`390x844` and narrow screens)**: `GlassPillDock` docks cleanly to the bottom thumb zone with `padding-bottom: env(safe-area-inset-bottom)` so Meridian behaves like a native iOS/Android Home-Screen financial app. All touch targets honor `>= 44px–48px` hit areas.

---

## 5. Custom Native Liquid Glass Mini-Engine (`apps/web/src/engine/liquidGlass/`)

Meridian V2 ships a zero-heavy-dependency client physics and optical runtime (no Three.js bloat) engineered for silky `60fps` performance on both desktop browsers and mobile PWAs.

### 5.1 Engine Modules & Zero-Render Budget

- **`spring.ts`**: Exact damped harmonic oscillator (sub-stepped semi-implicit Euler / RK4) exposing calibrated tactile presets:
  - `'droplet'` — lively liquid gel rebound for active pill indicators & buttons
  - `'vessel'` — calm, weighty mass for cards and hover elevation
  - `'snappy'` — crisp range/tab transitions
  - `'sheet'` — fluid spring entry/exit for floating drawers (`GlassSheet`)
- **`engine.ts` (`LiquidGlassEngine` singleton)**:
  - Drives **one single shared `requestAnimationFrame` loop** across the entire app with **zero per-frame React re-renders**.
  - Tracks smoothed global pointer coordinates, pointer velocity vector, and scroll momentum.
  - Mutates registered DOM nodes in one batched write phase via `element.style.transform` and CSS custom properties (`--lg-px`, `--lg-py`, `--lg-rim-angle`, `--lg-highlight-alpha`, `--lg-stretch-x`, `--lg-stretch-y`).
  - **0% Idle CPU Guarantee**: Automatically cancels its `rAF` loop the instant all active springs settle within epsilon OR whenever `document.hidden === true`.
- **`optics.ts`**: Computes pointer-relative Fresnel specular highlight angle, distance falloff, subtle surface tilt, and velocity-driven droplet squash-and-stretch.
- **`contrast.ts`**: Adaptive backdrop scrim & ink opacity guard ensuring WCAG AA legibility across both `Daylight Mist` and `Twilight Slate`.
- **`AmbientMistCanvas.tsx`**: Ultra-lightweight (`< 3%` GPU) Canvas2D living mist backdrop rendered at `0.25x` CSS resolution with smooth upscaling (4 slow-drifting pearl/cloud/mineral-sky light blobs reacting subtly to scroll velocity and market mood; automatically disabled in `'reduced'` tier).
- **Hooks**: `useLiquidSpring`, `useSpecularSurface`, and `useDropletMorph`.

### 5.2 Optical Refraction Rules (`GlassFilterDefs.tsx`)

Mounted once at the application root inside a hidden `<svg>`, three calibrated optical filters power the glass material:

1. **`#lg-refract-subtle`** (`feTurbulence` + `feDisplacementMap`): Subtle liquid perimeter refraction applied **strictly** to glass rims, orbs, pill docks, and hover lenses — **NEVER** to text copy, tables, inputs, or SVG charts.
2. **`#lg-goo-droplet`** (`feGaussianBlur` + `feColorMatrix` alpha threshold): Organic liquid metaball merge used for droplet pill morphing and clustered bubble transitions.
3. **`#lg-specular-rim`** (`feSpecularLighting`): Pointer-tracked rim sheen reinforcing physical glass thickness.

### 5.3 Signature Physical Micro-Interactions

- **Gel Press**: Pressing any `GlassButton`, `GlassOrb`, or interactive `GlassVessel` compresses smoothly (`scale: 0.965`) and rebounds with damped spring inertia (`stiffness: 380, damping: 22`) on release.
- **Liquid Droplet Morph (`useDropletMorph`)**: Switching tabs in `GlassPillDock` or timeframe/filter options in `GlassSegmentedPill` launches a luminous translucent glass droplet from the previous pill rect to the target rect, stretching horizontally proportional to velocity (`1 + min(|vx| * 0.00035, 0.28)`) mid-flight before settling with a gentle wobble.
- **Orb Magnetism**: Hovering a circular `GlassOrb` pulls it subtly toward the pointer (`<= 3px` max displacement) while rotating its circumferential Fresnel highlight.
- **Live AI Analysis Pulse (News Radar)**: When a breaking article passes Stage-1 local triage while the user is viewing the News Radar (`triage_pending`), the new glass card slides in with a **delicate circular Liquid Glass orbital spinner** (`Analyzing with Gemini...`). The instant Stage-2 structured JSON returns (`triage_complete`), `useLiquidSpring` smoothly morphs the orbital spinner into compact scored intelligence capsules: **Severity**, **Impact Direction**, **Relevancy %**, **Surprise Factor**, **Time Horizon**, **Corroboration Count**, and **Matched Entity** (e.g., `Jensen Huang (CEO → NVDA)`).

---

## 6. Calm Reading Well & WCAG AA Contrast Guarantee

To ensure translucent Liquid Glass never compromises financial legibility:

1. **Optically Isolated Data Zones**: Every `GlassVessel` containing a chart (`HistoricalChart`), tabular watchlist, portfolio ledger, SEC 8-K/Form 4 filing list, or Gemini chat transcript enables `readingWell` (`rounded-[18px]`, `rgba(255, 255, 255, 0.45)` in Daylight Mist / `rgba(22, 28, 39, 0.45)` in Twilight Slate) with **zero SVG displacement filters** on descendants.
2. **Minimum Contrast Thresholds (Enforced by `contrast.ts`)**:
   - Body copy, headlines, prices, and table rows: **`>= 4.5:1`** (WCAG AA normal text).
   - Large display prices (`>= 24px`), orb headers, and active controls: **`>= 3.0:1`** (WCAG AA large text / non-text UI).
   - Keyboard focus ring (`:focus-visible`): Crisp `2px solid var(--accent)` with `2px` offset on all interactive capsules, orbs, and buttons.
3. **Calm Chart Aesthetics**:
   - `HistoricalChart.tsx` renders crisp vector OHLCV price curves (Nordic Cerulean `#2563A6` / Soft Cerulean `#5A9CE6`), SMA 50 (Mineral Sage), SMA 200 (Warm Ochre Amber), and subtle optional drawdown shading.
   - Verified real catalysts (SEC 8-K material filings, Form 4 insider buys, `CRITICAL`/`HIGH` triaged news) appear as **clickable circular Catalyst Event Bubbles** anchored directly along the price curve.
   - All React hooks in chart components execute unconditionally before any loading/empty early return.

---

## 7. GPU Quality Tiering & Hardware Respect (`qualityTier.ts`)

Because Meridian V2 runs on mobile phones and older laptops alongside other services, visual fidelity adapts gracefully via `app_settings.glass_quality` (`'auto' | 'ultra' | 'balanced' | 'reduced'`):

| Tier | Optical & Motion Capabilities | Activation Rule |
|---|---|---|
| **`ultra`** | Full `backdrop-filter: blur(22px) saturate(155%)`, dynamic pointer Fresnel specular rims, liquid droplet velocity squash-stretch, SVG `#lg-refract-subtle` & `#lg-goo-droplet` filters, `0.25x` `AmbientMistCanvas` | Default under `'auto'` on smooth 60fps devices without reduced motion |
| **`balanced`** | `backdrop-filter`, spring physics & droplet morph, static specular rim, lightweight CSS mist gradient (SVG displacement filters disabled) | Auto-stepdown from `'ultra'` or explicit user selection |
| **`reduced`** | Crisp frosted translucent surfaces, instant transitions (`0.001ms`), zero bounce/caustic/canvas animation, **identical organic circular/capsule/squircle geometry** | Auto-enabled when `prefers-reduced-motion: reduce` is active, auto-stepdown from `'balanced'`, or explicit user selection |

- **Automatic Frame-Budget Governor**: In `'auto'` mode, `qualityTier.ts` samples rolling `rAF` frame times. If **3 consecutive seconds average `> 22ms/frame`**, the engine automatically steps down one tier (`ultra` → `balanced` → `reduced`) without reloading the page.

---

## 8. Organic Data Visualization: `BubbleMarketMap`

Replacing V1's boxy square treemap (`SectorHeatmap`), `BubbleMarketMap.tsx` renders the focused V2 universe (**Top 12 Bellwethers** + **owner's custom US/TSX/ETF tickers**) as an interactive circular Liquid Glass bubble field:

- **Deterministic Pure-TS Circle Packing**: Zero D3 dependency; uses a deterministic relaxation solver enforcing non-overlap across `All`, `Watchlist`, and `Sector` grouping modes.
- **Area & Tint Encoding**:
  - Radius scales with `sqrt(marketCap)` clamped to a comfortable clickable minimum radius so every tracked stock remains legible and tappable.
  - Soft frosted tint encodes daily move: frosted Mineral Sage for gainers, frosted Terracotta Coral for decliners, neutral frosted Pearl for flat — never harsh neon red/green blocks.
- **Spring Physics Hover**: Hovering a bubble expands it smoothly via `useLiquidSpring`, gently nudging neighboring droplets outward while revealing ticker, dual USD/CAD price, and signed `%` delta.

---

## 9. Anti-AI-Slop Rules (Strictly Prohibited Patterns)

Every PR, component, and page in Meridian V2 is audited against these hard prohibitions:

1. **NO Pitch-Black High-Contrast Defaults**: Never default to `#000000`, `#0B0C0E`, or stark terminal black-on-white grids.
2. **NO AI Neon / Purple / Cyan Gradients**: Never use purple-to-cyan/pink gradients (`from-indigo-500 via-purple-500 to-cyan-400`) or rainbow animated borders.
3. **NO Glowing Neon Shadows**: Never use neon `box-shadow` glows (e.g., `0 0 25px #00f0ff`). Use soft, diffused neutral elevation shadows only.
4. **NO Sharp `2px`/`4px` Boxes or Square Treemaps**: Use circles (`50%`), capsules (`9999px`), and continuous-curvature squircles (`18px`–`32px`).
5. **NO Optical Distortion Over Data**: Never apply `feDisplacementMap`, blur, or animated caustics over numbers, charts, SEC tables, or readable text — always place data inside a Calm Reading Well.
6. **NO Decorative Emojis or Sparkles in UI Chrome**: Never put `✨`, `🚀`, `📊`, or emojis inside web headings, buttons, or labels; use crisp `1.5px`-stroke `lucide-react` icons. *(Discord alert embeds have their own compact action-button iconography separate from the web chrome.)*
7. **NO Sub-AA Glass Contrast**: Never ship translucent pills or cards where text contrast drops below `4.5:1`.
8. **NO Deleted V1 Clutter**: Never reintroduce login/register forms, `X-Client-Id` guest banners, Web Push toggles, Congressional trade tables, fake Wall Street analyst targets, or synthetic trajectory/volatility projection cones.

# Meridian — Architecture & Product Decisions (`DECISIONS.md`)

This document records the engineering tradeoffs, architectural boundaries, compliance measures, and product assumptions made while implementing Meridian against `PROJECT_PROMPT.md`.

---

## 1. Runtime & Persistence Strategy (`node:sqlite` Default + Postgres/TimescaleDB Swap)

- **Host environment finding:** The build/target Node environment is **Node.js v26.13.1** (npm `12.2.2`) on Windows. Native C++ addons (`better-sqlite3`, `canvas`) often fail or require local MSVC/Python toolchains across Windows and CI environments.
- **Decision:** Use Node's built-in **`node:sqlite`** (`DatabaseSync` with WAL mode and indexed schemas in `apps/backend/src/storage/sqlite.ts`) and an in-memory TTL + pub/sub cache (`MemoryCache` in `apps/backend/src/storage/cache.ts`) as the zero-configuration default so the entire platform boots immediately without external services.
- **Production scalability:** All backend services depend exclusively on `StorageAdapter` and `CacheAdapter` interfaces (`apps/backend/src/types/container.ts`). Setting `DATABASE_URL` switches storage cleanly to **`PostgresStorage`** (`pg.Pool` against `apps/backend/db/schema.postgres.sql`, which creates TimescaleDB hypertables for `ohlcv_daily` and `quotes`), and setting `REDIS_URL` switches caching/pub-sub to **`RedisCache`** (`ioredis`).

---

## 2. Monorepo & Cross-Target Module Resolution

- **Decision:** Structure Meridian as an npm workspaces monorepo (`packages/shared`, `apps/backend`, `apps/web`, `apps/android`) with strict TypeScript (`tsconfig.base.json`).
- **Contract sharing:** `@meridian/shared` compiles TypeScript + JSON data to `packages/shared/dist/` (`NodeNext` ESM with `.d.ts` declarations and `.js` extension relative imports) so backend (`tsx` / Node ESM / Node CJS via Node v26 native ESM `require`) and frontend (`Vite 6` + `Vitest 3`) consume a single source of truth for types, React prop contracts (`uiProps.ts`), financial math, and NYSE/NASDAQ market-hours logic.
- **Platform scope:** Strictly **Web (PWA) + Android (Capacitor 6)**. No `@capacitor/ios` packages, Podfiles, or Xcode configurations exist anywhere in the repository.

---

## 3. Config-Driven Top 100 Universe & 13F Funds

- **Decision:** Keep equity and institutional coverage config-driven via JSON registries rather than hardcoded arrays:
  - `packages/shared/data/tickers.json`: **100 U.S.-listed equities** plus the **`^GSPC` (S&P 500)** benchmark (`isBenchmark: true`), each carrying its 10-digit SEC CIK, GICS sector/industry, company aliases for news entity matching, baseline fundamentals, and earnings date.
  - `packages/shared/data/funds.json`: **12 marquee 13F institutional managers** (Berkshire Hathaway, BlackRock, Vanguard, Bridgewater Associates, Citadel Advisors, Renaissance Technologies, Pershing Square, Coatue Management, Tiger Global, ARK Investment, Soros Fund Management, Point72) with verified SEC CIKs.
- **Tradeoff:** Updating the tracked universe only requires editing `tickers.json` and rebuilding `@meridian/shared` (plus re-running `npm run backfill`), with no application code changes.

---

## 4. Pluggable Provider Adapters, Rate Limits & Graceful Degradation

- **Adapter isolation:** Market quotes/OHLCV (`Finnhub`, `Polygon`, `Yahoo Finance`), USD/CAD FX (`Bank of Canada Valet API`, `Open ER`, `Yahoo Finance`), news (`CNBC`, `Yahoo Finance`, `MarketWatch`, `SEC EDGAR 8-K Atom`, `GlobeNewswire` RSS via `fast-xml-parser`, plus `Finnhub` and `Marketaux`), social sentiment (`StockTwits`, `Reddit`), and Smart Money (`SEC EDGAR` 13F-HR/13D/13G/Form 4, `Quiver Quantitative` / congressional disclosures) sit behind adapter interfaces (`apps/backend/src/adapters/`).
- **Central 60s scheduler:** A central backend scheduler (`apps/backend/src/pipelines/market/scheduler.ts`) polls quotes, FX, and news every 60 seconds (and Smart Money every 15 minutes), evaluates alert rules, updates shared cache, and pushes deltas over WebSockets (`/ws`) and SSE (`/api/stream`) so clients never poll external APIs directly.
- **SEC EDGAR fair access:** All EDGAR requests pass through `TokenBucketRateLimiter` (`apps/backend/src/adapters/sec/rateLimiter.ts`) clamped to `<= 8 req/s` with retry/backoff and a configurable descriptive `SEC_EDGAR_USER_AGENT`.
- **Publisher copyright compliance:** News adapters ingest headlines, stripped snippets (capped at 280 characters), metadata, and canonical source links only; paywalled article bodies are never scraped.
- **Offline / missing-key resilience:** Every composite adapter includes circuit breakers and deterministic baseline/last-known fallbacks. When live feeds are unavailable or API keys are omitted, responses remain functional and explicitly mark `isStale: true` / `(delayed)` so the UI shows a visible delayed badge instead of blank screens.

---

## 5. Custom Precision SVG Charts vs. Off-the-Shelf Charting Libraries

- **Decision:** Build Meridian's financial visualizations (`HistoricalChart`, `ShortTermTrajectoryChart`, `LongTermProjectionChart`, `SentimentPanel`, `SectorHeatmap`, `FundPortfolioChart`, `Sparkline`) as custom responsive SVG components (`apps/web/src/components/charts/`) backed by `ResizeObserver` and `@meridian/shared` math helpers.
- **Rationale:** Standard off-the-shelf chart libraries either render opaque `<canvas>` elements (harder to synchronize with dynamic CSS theme tokens and accessible tooltips) or make it awkward to combine candlesticks, volume bars, SMA50/200 lines, shaded peak-to-trough drawdown regions, multi-ticker normalized `%` comparison overlays, P10/P50/P90 Monte Carlo cones with analyst price target markers, and clickable catalyst pins on a unified coordinate system.

---

## 6. Projections, Sentiment & Compliance Disclosures

- **Short-term news/momentum trajectory:** `buildShortTermTrajectory` (`apps/backend/src/pipelines/projections/shortTerm.ts`) combines 5D/20D volatility-adjusted price momentum, realized volatility, relative volume, and recent news/sentiment shifts into a 5-trading-day confidence cone anchored with clickable `CatalystMarker` pins linked to real news articles.
- **Long-term P10/P50/P90 bands:** `buildLongTermBands` (`apps/backend/src/pipelines/projections/longTerm.ts`) runs a deterministic symbol-seeded antithetic Monte Carlo Geometric Brownian Motion model (500 antithetic pairs = 1,000 paths at weekly steps over 12 months) calibrated to 5-year historical log returns/volatility and blended toward Wall Street 12-month consensus targets (`analyst.ts`), enforcing `p10 <= p50 <= p90` in both USD and CAD.
- **Compliance guardrails:**
  - Every sentiment and projection payload/view carries `"Projections are estimates, not financial advice."`
  - Every 13F institutional table and fund view carries `"SEC Form 13F filings are delayed up to 45 days after quarter-end."`

---

## 7. Server-Side Context-Aware Gemini AI Chatbot

- **Decision:** Proxy all AI requests through the backend (`apps/backend/src/ai/` and `POST /api/chat/stream` SSE) using the official `@google/genai` SDK so `GEMINI_API_KEY` never enters web or Android bundles.
- **Capabilities:**
  - Configurable fast (`GEMINI_MODEL_FAST=gemini-2.5-flash`) and deep (`GEMINI_MODEL_DEEP=gemini-2.5-pro`) tiers.
  - Injects a structured `ScreenContextSnapshot` (active ticker, live USD/CAD quote, chart range/stats, visible news, sentiment, projections, smart money counts) surfaced via the UI `"Viewing: ..."` context chip.
  - Registers 10 on-demand function-calling tools (`getQuote`, `getHistory`, `getNews`, `getSentiment`, `getProjections`, `get13F`, `getInsiderTrades`, `getCongressTrades`, `compareTickers`, `getMarketOverview`) plus optional Google Search grounding (`enableGoogleSearch`).
  - Enforces Express rate limiting on `/api/chat/stream`, stop-generation (`AbortController`), message regeneration, non-financial-advice guardrails, and friendly fallback guidance when `GEMINI_API_KEY` is absent or rate-limited.

---

## 8. Android Packaging via Capacitor 6

- **Decision:** Package `@meridian/web` for Android via **Capacitor 6** (`apps/android`) rather than maintaining a separate Kotlin/Compose UI codebase, preserving 100% feature parity across charts, dual-currency formatting, AI chat bottom sheet, and live streams while adding native Android polish (`apps/web/src/lib/native.ts` + `apps/android/android/`).
- **Native Polish:** `MainActivity.kt` configures DayNight `enableEdgeToEdge()` with `systemBars() | ime()` inset padding; `styles.xml` / `values-night/styles.xml` extend `Theme.Material3.DayNight.NoActionBar`; `AndroidManifest.xml` enables `android:enableOnBackInvokedCallback="true"` (predictive back) and `POST_NOTIFICATIONS`; `network_security_config.xml` enforces HTTPS externally while permitting cleartext only for `10.0.2.2`, `localhost`, and `127.0.0.1`; and `app/build.gradle` applies `com.google.gms.google-services` conditionally only when `google-services.json` is present so CI/debug builds succeed without Firebase credentials.
- **Build environment note:** Local `.apk`/`.aab` compilation requires Android SDK (`ANDROID_HOME`) and JDK 17, which are not installed on the local development host. Automated Gradle debug APK verification (`./gradlew assembleDebug --no-daemon`) is defined in `.github/workflows/ci.yml` (`android-ci` job using Temurin JDK 17 + `android-actions/setup-android@v3`).

---

## 9. UI/UX Design System, Themes & Accessibility

- **Visual identity:** Institutional precision fintech aesthetic avoiding generic AI-template tropes (no purple-to-blue gradients, emoji headings, or heavy glassmorphism).
- **Color tokens (`apps/web/src/styles/tokens.css`):**
  - **Dark mode (default):** `#090B0E` canvas, `#10141A` surface, `#161B23` elevated card, `#202734` hairline borders, `#F1F5F9` primary text, `#3B82F6` Precision Cobalt accent.
  - **Light mode:** `#F6F7F9` canvas, `#FFFFFF` surface, `#F0F2F6` elevated card, `#E2E6EE` borders, `#0F172A` primary text, `#1D4ED8` Cobalt accent.
  - **Semantic signals:** Emerald gains (`#10B981` / `#059669`), Crimson losses (`#F43F5E` / `#E11D48`), Amber caution (`#F59E0B` / `#D97706`), always paired with `▲`/`▼` glyphs and `+`/`−` signs so trends never rely on color alone.
- **Typography & motion:** `Inter` UI font paired with `JetBrains Mono` and `font-variant-numeric: tabular-nums` across all prices, FX tickers, countdowns, and tables; smooth CSS token transitions respecting `prefers-reduced-motion`; `>= 48dp` mobile tap targets; virtualized lists (`@tanstack/react-virtual`) for the 100-ticker table and news feed.

---

## 10. Guest-First Accounts & Multi-Device Sync

- **Decision:** Every client auto-provisions an anonymous guest identity via a persistent `X-Client-Id` UUID header so watchlists, alert rules, theme (`System / Dark / Light`), and primary currency (`USD / CAD`) work immediately with zero sign-up friction. Optional email/password accounts (`scrypt` salted hashes + HMAC-SHA256 JWTs) let users sync preferences across Web and Android.

---

## 11. Obsidian Carbon & Financial Broadsheet Design Overhaul + 1-Command DX Runner

- **Visual System Revision (`DESIGN_GUIDE.md`):** Refined the initial cobalt/slate theme (Section 9) into an intentional, editorial-terminal visual system across web (`apps/web/src/styles/tokens.css`, `tailwind.config.ts`) and Android (`apps/android/capacitor.config.ts`, `res/values/{colors,styles}.xml`, `res/values-night/styles.xml`, `apps/web/src/lib/native.ts`):
  - **Obsidian Carbon (Dark — Default):** `#0B0C0E` canvas, `#121417` surface, `#181B20` elevated, `#242830` hairlines, `#F2F3F5` primary ink, **Signal Copper (`#D9822B`)** accent with `#0B0C0E` `--accent-fg` for WCAG AAA button contrast.
  - **Financial Broadsheet (Light):** `#F5F3EE` warm newsprint canvas, `#FFFFFF` surface, `#ECE9E2` elevated, `#DDD8CE` hairlines, `#141619` ink, **Burnt Copper (`#B45309`)** accent with `#FFFFFF` `--accent-fg`.
  - **Typography:** `IBM Plex Sans` + `IBM Plex Mono` (`tabular-nums`) across quotes, FX readouts, countdowns, and tables.
- **Anti-AI-Slop & Layout Hardening:**
  - Eliminated all CSS/SVG gradients (`linear-gradient`, `<linearGradient>`) in favor of crisp strokes, flat `fillOpacity="0.06"` area washes, and flat opacity `.skeleton-shimmer` pulses.
  - Removed all `backdrop-blur-*` and translucent header/nav bars (`bg-surface/95`), ensuring opaque 1px-bordered navigation chrome and single-row `56px` telemetry alignment (`whitespace-nowrap shrink-0`).
  - Standardized sharp architectural geometry (`2px`/`4px`/`6px` radii), compact fixed-height `<select>` controls (`.meridian-select`), zero decorative emojis/sparkles, single-source top-bar Research AI trigger on mobile (`< 1024px`) so floating triggers never overlap table rows, React `ErrorBoundary` wrapping route outlets, and strict unconditional React Hook ordering before early loading returns in `HistoricalChart`.
- **1-Command DX Quickstart & Smoke Runner:**
  - Added zero-dependency Node ESM scripts (`scripts/quickstart.mjs`, `scripts/smoke.mjs`), `start-meridian.ps1`, and root npm scripts (`npm run quickstart`, `npm run smoke`) leveraging Node's built-in `node:sqlite`, `fetch`, and `WebSocket` so first-time users and CI/local testers can bootstrap `.env`, verify/backfill 5-year 100-ticker + `^GSPC` history, launch backend + web, or execute a full end-to-end typecheck/test/PWA-build/REST/WebSocket verification suite in one command.

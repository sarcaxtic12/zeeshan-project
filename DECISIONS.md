# Meridian — Architecture & Product Decisions (`DECISIONS.md`)

This document records the architectural decision records (ADRs), engineering tradeoffs, compliance boundaries, and design system choices for **Meridian**.

- **Part I (Sections 1–11)** preserves the historical **V1** baseline decisions as archived context.
- **Part II (`ADR-V2-1` through `ADR-V2-6`)** records the authoritative **Meridian V2** transformation (`PROJECT_PROMPT_V2.md`), which **supersedes** V1 wherever the two differ.

---

# Part I — Historical V1 Architecture & Product Decisions (Archived Context)

## 1. Runtime & Persistence Strategy (`node:sqlite` Default + Postgres/TimescaleDB Swap)

- **Host environment finding:** The build/target Node environment is **Node.js v26.13.1** (npm `12.2.2`) on Windows. Native C++ addons (`better-sqlite3`, `canvas`) often fail or require local MSVC/Python toolchains across Windows and CI environments.
- **Decision:** Use Node's built-in **`node:sqlite`** (`DatabaseSync` with WAL mode and indexed schemas in `apps/backend/src/storage/sqlite.ts`) and an in-memory TTL + pub/sub cache (`MemoryCache` in `apps/backend/src/storage/cache.ts`) as the zero-configuration default so the entire platform boots immediately without external services.
- **Production scalability (V1 — Superseded by `ADR-V2-2`):** In V1, setting `DATABASE_URL` switched storage to `PostgresStorage` and `REDIS_URL` switched caching to `RedisCache`. Both were removed in V2 in favor of 100% single-file `node:sqlite` WAL for broken-laptop coexistence.

---

## 2. Monorepo & Cross-Target Module Resolution

- **Decision:** Structure Meridian as an npm workspaces monorepo (`packages/shared`, `apps/backend`, `apps/web`) with strict TypeScript (`tsconfig.base.json`).
- **Contract sharing:** `@meridian/shared` compiles TypeScript + JSON data to `packages/shared/dist/` (`NodeNext` ESM with `.d.ts` declarations and `.js` extension relative imports) so backend (`tsx` / Node ESM) and frontend (`Vite 6` + `Vitest 3`) consume a single source of truth for types, React prop contracts (`uiProps.ts`), financial math, and NYSE/NASDAQ market-hours logic.
- **Platform scope:** Pure responsive **Web App + Installable PWA**. Native mobile wrappers were removed.

---

## 3. Config-Driven Top 100 Universe & 13F Funds

- **Decision:** Keep equity and institutional coverage config-driven via JSON registries rather than hardcoded arrays:
  - `packages/shared/data/tickers.json`: **100 U.S.-listed equities** plus the **`^GSPC` (S&P 500)** benchmark (`isBenchmark: true`), each carrying its 10-digit SEC CIK, GICS sector/industry, company aliases for news entity matching, baseline fundamentals, and earnings date. *(In V2, `ADR-V2-3` narrows active background polling to the Top 12 Bellwethers + user's custom US/TSX/ETF tickers while keeping `tickers.json` for fast search/CIK/entity metadata lookup.)*
  - `packages/shared/data/funds.json`: **12 marquee 13F institutional managers** (Berkshire Hathaway, BlackRock, Vanguard, Bridgewater Associates, Citadel Advisors, Renaissance Technologies, Pershing Square, Coatue Management, Tiger Global, ARK Investment, Soros Fund Management, Point72) with verified SEC CIKs.

---

## 4. Pluggable Provider Adapters, Rate Limits & Graceful Degradation

- **Adapter isolation:** Market quotes/OHLCV, USD/CAD FX (`Bank of Canada Valet API`, `Open ER`, `Yahoo Finance`), news RSS via `fast-xml-parser`, and Smart Money (`SEC EDGAR` 13F-HR/Form 4/8-K) sit behind adapter interfaces (`apps/backend/src/adapters/`).
- **SEC EDGAR fair access:** All EDGAR requests pass through `TokenBucketRateLimiter` (`apps/backend/src/adapters/sec/rateLimiter.ts`) clamped to `<= 8 req/s` with retry/backoff and a configurable descriptive `SEC_EDGAR_USER_AGENT`.
- **Publisher copyright compliance:** News adapters ingest headlines, stripped snippets (capped at 280 characters), metadata, and canonical source links only; paywalled article bodies are never scraped.
- *(Note: V1's synthetic fallback adapters were permanently removed in V2 under `ADR-V2-1`.)*

---

## 5. Custom Precision SVG Charts vs. Off-the-Shelf Charting Libraries

- **Decision:** Build Meridian's financial visualizations (`HistoricalChart`, `Sparkline`, `BubbleMarketMap`) as custom responsive SVG components backed by `ResizeObserver` and `@meridian/shared` math helpers.
- **Rationale:** Custom vector SVG allows exact synchronization with CSS theme tokens, crisp rendering inside Liquid Glass Calm Reading Wells, candlesticks, volume bars, SMA50/200 lines, shaded peak-to-trough drawdown regions, and clickable Catalyst Event Bubbles on a unified coordinate system.

---

## 6. Projections, Sentiment & Compliance Disclosures (V1 — Superseded by `ADR-V2-1` & `ADR-V2-6`)

- In V1, `shortTerm.ts`, `longTerm.ts`, and `analyst.ts` generated heuristic short-term cones, Monte Carlo GBM bands, and fallback analyst targets. In V2, the entire `projections` module and synthetic analyst targets were permanently removed per owner preference in favor of real Catalyst Event Bubbles on 5-year Yahoo OHLCV charts and real SEC 8-K/Form 4/13F filings.

---

## 7. Server-Side Context-Aware Gemini AI Chatbot

- **Decision:** Proxy all AI requests through the backend (`apps/backend/src/ai/` and `POST /api/chat/stream` SSE) using the official `@google/genai` SDK so `GEMINI_API_KEY` never enters client bundles.
- *(In V2, `ADR-V2-4` adds `GeminiQuotaGovernor` to protect the Google Gemini Free Tier across 24/7 news triage, web chat, and Discord `/why` commands.)*

---

## 8. Standalone Installable PWA (Home Screen Web App)

- **Decision:** Ship Meridian exclusively as a responsive **Web App & Progressive Web App (`@meridian/web`)** using `vite-plugin-pwa`, Workbox offline asset caching, `viewport-fit=cover`, standalone Apple/Chrome home-screen meta tags, and a `beforeinstallprompt` installer hook.
- *(In V2, `ADR-V2-5` replaces fragile VAPID Web Push `sw-push.js` with the two-way Discord Bot Sentinel + private Tailscale Serve `:8443` HTTPS PWA.)*

---

## 9. UI/UX Design System, Themes & Accessibility (V1 — Superseded by `ADR-V2-6`)

- V1 used a dark-first fintech palette (`#090B0E` / `#0B0C0E`) with sharp `2px`/`4px` corners. Superseded in V2 by **Daylight Mist** (light-first default) and **Twilight Slate** (soft dark) powered by the custom native **Liquid Glass Mini-Engine**.

---

## 10. Guest-First Accounts & Multi-Device Sync (V1 — Superseded by `ADR-V2-2`)

- V1 provisioned `X-Client-Id` guest identities and optional `scrypt`/JWT email-password accounts. Removed in V2 in favor of a zero-account single-owner home server architecture.

---

## 11. Obsidian Carbon & Financial Broadsheet Design Overhaul + 1-Command DX Runner (V1 — Superseded by `ADR-V2-6`)

- V1's Obsidian Carbon design system (`DESIGN_GUIDE.md`) and two-process `quickstart.mjs` were replaced in V2 by the **Daylight Mist & Twilight Slate — Native Liquid Glass Design System** and single-process production server (`127.0.0.1:4100`).

---
---

# Part II — Meridian V2 Architectural Decision Records (Authoritative V2 Specification)

## ADR-V2-1: Strict Zero-Fake-Data Policy & Explicit `provenance` (`live` | `cached` | `unavailable`)

- **Context:** A ground-truth audit of V1 revealed multiple runtime fallbacks that silently fabricated data when paid API keys were absent or rate-limited:
  - `apps/backend/src/adapters/market/fallback.ts` generated synthetic Geometric Brownian Motion (GBM) OHLCV bars that contaminated `data/meridian.db` (causing chart closes like `AAPL $228` to diverge from live Yahoo quotes `$343`).
  - `apps/backend/src/adapters/news/fallback.ts` and `adapters/news/index.ts` (`supplementWithFallback = true`) mixed hardcoded fake news articles into live RSS feeds.
  - `apps/backend/src/adapters/sec/fallback.ts` and `adapters/sec/congress.ts` fabricated Form 4 insider trades, 13F institutional holdings (for 95 of 100 tickers and 9 of 12 funds), and Congressional STOCK Act disclosures.
  - `apps/backend/src/pipelines/projections/analyst.ts` invented fictional Wall Street analyst names and hash-derived price targets.
  - `apps/backend/src/adapters/news/social.ts` fabricated Reddit/StockTwits sentiment percentages via string hashing on HTTP 403/429.
- **Decision:**
  1. **Delete all runtime fake/fallback generators permanently:** Removed `adapters/market/{polygon,fallback}.ts`, `adapters/news/{marketaux,fallback}.ts`, `adapters/sec/{congress,fallback}.ts`, `pipelines/projections/*`, and `buildFallbackSocialBreakdowns`. Any unit-test mock data lives strictly inside `src/__tests__/` and is never imported by runtime modules.
  2. **Explicit Provenance Contract:** Every market quote, OHLCV history response, macro strip quote, news feed, triage log, and SEC smart-money payload carries explicit `provenance: 'live' | 'cached' | 'unavailable'` and `asOf: string` (ISO timestamp).
  3. **Honest Degradation:** When an upstream free feed is temporarily unreachable or rate-limited, Meridian serves the last verified SQLite snapshot labeled `provenance: 'cached'` with its real age (`Cached 12m ago`), or returns an empty collection with `provenance: 'unavailable'` and a calm retry prompt — never synthetic numbers.
  4. **Self-Healing Real 5Y OHLCV History:** Added a `data_source TEXT NOT NULL DEFAULT 'yahoo'` column to `ohlcv_daily` and updated `backfill.ts` (`--force` / `npm run backfill:force`) to automatically detect and purge legacy synthetic rows, replacing them with genuine 5-year daily bars from Yahoo Finance v8.

---

## ADR-V2-2: Broken-Laptop Ubuntu Coexistence (`127.0.0.1:4100`, `MemoryMax=350M`, `CPUQuota=40%`, `Nice=10`) & Single-Process `node:sqlite` WAL Architecture

- **Context:** Meridian V2 runs 24/7 on a repurposed broken laptop running Ubuntu Linux that is **already hosting another active project**. Running Docker containers, PostgreSQL/TimescaleDB, Redis, and a separate Vite dev server would consume `> 1 GB` RAM, risk port collisions (`3000`, `4000`, `5173`, `8080`), and starve the sibling project. Furthermore, as a personal single-owner server accessed over a private Tailscale tailnet, multi-user registration, password hashing, and JWT sessions add zero value.
- **Decision:**
  1. **Prune Enterprise & Multi-User Bloat:** Deleted `apps/backend/src/storage/postgres.ts` (1,387 lines), `apps/backend/db/schema.postgres.sql`, `docker-compose.yml`, `pg`, `ioredis`, `web-push`, `routes/user.ts`, `services/userService.ts`, `users` / `user_settings` / `push_subscriptions` / `congress_trades` tables, JWT auth, and `X-Client-Id` headers.
  2. **Single-Owner Global SQLite State:** Replaced `userService` with single-owner `ownerStateService.ts` and `routes/owner.ts` backed 100% by built-in `node:sqlite` in WAL mode (`./data/meridian.db`) + a bounded in-process LRU `MemoryCache` (capped at 2,000 entries). Watchlist, portfolio cost basis, settings, custom watch topics, noise blocklist, and alert rules synchronize globally across the owner's desktop browser, phone PWA, and Discord bot commands. An optional `SERVER_ACCESS_TOKEN` passphrase gate (`HttpOnly` cookie) is enabled *only* if the owner chooses to expose the server publicly outside Tailscale.
  3. **Single-Process Production Topology (`127.0.0.1:4100`):** In production (`NODE_ENV=production` or `SERVE_STATIC_WEB=true`), a single Node.js 22+ process (`node apps/backend/dist/index.js`) binds to loopback `127.0.0.1:4100` and serves the Express REST API (`/api/*`), WebSocket hub (`/ws`), built static PWA (`apps/web/dist` with SPA fallback), adaptive pollers, and `discord.js` Sentinel Bot within a `~120–240 MB` RAM footprint.
  4. **Hard `systemd` Coexistence Guardrails (`ops/meridian.service` & `ops/deploy-ubuntu.sh`):** The Ubuntu `systemd` unit enforces kernel cgroup limits (`MemoryHigh=300M`, `MemoryMax=350M`, `CPUQuota=40%`, `Nice=10`, `IOSchedulingClass=best-effort`, `OOMScoreAdjust=300`, `NODE_OPTIONS=--max-old-space-size=256`) so Meridian can never starve the sibling Ubuntu service.
  5. **Flash/SSD Wear Hygiene & Atomic Hot Backups:**
     - SQLite pragmas: `journal_mode = WAL`, `synchronous = NORMAL`, `temp_store = MEMORY`, `busy_timeout = 5000`, `cache_size = -16000` (~16 MB page cache cap).
     - Delta-only quote writes batched into a single `BEGIN IMMEDIATE ... COMMIT` transaction per polling tick.
     - Nightly `03:15 AM ET` maintenance cron runs `PRAGMA wal_checkpoint(TRUNCATE)`, `PRAGMA optimize`, prunes aged rows (60d general news, 14d `NOISE` triage logs, 90d alert events, 30d quota ledger), and executes an atomic live hot backup via `VACUUM INTO './data/backups/meridian-YYYY-MM-DD.db'` (retaining the latest 7 backups).

---

## ADR-V2-3: Focused Universe (Top 12 Bellwethers + Unlimited Custom US/TSX/ETF Tickers) & Adaptive 3-Regime Thermal-Safe Scheduler

- **Context:** V1 polled 101 individual Yahoo Finance symbols every 60 seconds 24/7 (`~6,060 requests/hour`), wasting residential bandwidth, keeping the laptop CPU warm overnight/weekends, and risking HTTP 429 IP blocks for 80+ stocks the owner neither owned nor tracked — while lacking support for Canadian TSX ETFs (`XEQT.TO`, `VFV.TO`) or custom US ETFs (`SPY`, `QQQ`).
- **Decision:**
  1. **Focused Active Universe:** Preload `TOP_12_BELLWETHERS` (`NVDA`, `AAPL`, `MSFT`, `AMZN`, `GOOGL`, `META`, `TSLA`, `AVGO`, `BRK-B`, `JPM`, `LLY`, `AMD`) and allow unlimited dynamic custom ticker additions (`POST /api/watchlist/add-custom` or Discord `/watch add <symbol>`) supporting any valid Yahoo Finance US equity, US ETF (`SPY`, `QQQ`), or Canadian TSX stock/ETF (`XEQT.TO`, `VFV.TO`, `SHOP.TO`, `RY.TO`). Adding a custom symbol immediately validates it against Yahoo v8, backfills 5-year daily OHLCV history, and registers it in the live news/anomaly sentinel.
  2. **Metadata Registry Preservation:** Retain `packages/shared/data/tickers.json` strictly as an instant search, CIK, and entity-alias lookup catalog (never for background polling of untracked stocks or fake pricing).
  3. **3-Regime Adaptive Thermal-Safe Scheduler (`scheduler.ts`):** Driven by `packages/shared/src/math/marketHours.ts`:
     - **Active Market Hours (Mon–Fri 09:30–16:00 ET):** Tracked universe quotes polled every `30–45s` with `120ms` jitter (or streamed via optional free Finnhub WebSocket); Tier-1 news/SEC 8-K/Executive Google News RSS polled every `30–45s` using HTTP conditional GETs (`ETag` / `If-Modified-Since` in `feed_etag_cache` → ~90% `304 Not Modified`).
     - **Pre / After-Hours (04:00–09:30 & 16:00–20:00 ET):** Quotes every `2–3 min`; Tier-1 news every `60s`; SEC Form 4 every `30 min`.
     - **Overnight & Weekends:** Equity quote polling **paused** (serves last real close); Tier-1 executive/breaking RSS continues every `3 min` with conditional GETs so weekend scandals, tariffs, or geopolitical shocks still trigger immediate Discord alerts at near-zero CPU cost.
     - **Lazy On-Demand 13F:** Institutional 13F filings are fetched from `data.sec.gov` lazily when a user opens a Stock or Fund page and cached for 24 hours in SQLite (`0` wasted background requests).

---

## ADR-V2-4: 3-Stage Zero-Cost Critical News Funnel, Entity Knowledge Graph (`entity-graph.json`), Live AI Analysis Pulse, & `GeminiQuotaGovernor`

- **Context:** The owner needs real-time dynamic alerts for breaking stock-moving catalysts — including C-suite governance/personal scandals (e.g., *"Jensen Huang faces governance inquiry"* where `"NVDA"` may not appear in the headline), material SEC 8-K filings, supply-chain shocks (`TSMC`, `ASML`), and sudden intraday price/volume anomalies — powered exclusively by the **$0 Google Gemini API Free Tier** without hitting HTTP 429 RPM/RPD lockouts or spamming Discord with clickbait.
- **Decision:**
  1. **Multi-Vector $0 Real-Time Ingestion:**
     - **Vector A (Dynamic Per-Ticker & Per-Executive Google News RSS):** Builds batched queries (`"Jensen Huang" OR "Nvidia" OR NVDA when:6h`) from Watchlist + Portfolio + `entity-graph.json` + `custom_watch_topics`.
     - **Vector B (Yahoo Finance Per-Ticker RSS):** Batched comma-separated headline feed for tracked symbols.
     - **Vector C (Real-Time SEC EDGAR 8-K Atom + Item Decoder):** Decodes material Item codes directly (`5.02` Officer Departure/Appointment, `4.02` Accounting Restatement, `1.05` Cybersecurity Incident → **Auto-CRITICAL**; `1.01`/`1.02` Material Agreement, `2.02` Earnings → **HIGH/CRITICAL**).
     - **Vector D (Tier-1 Financial Newswires):** CNBC, MarketWatch, GlobeNewswire, PR Newswire with `ETag`/`Last-Modified` caching.
     - **Vector E (Intraday Price/Volume Anomaly Trigger — `anomaly.ts`):** Tracks rolling 15-minute price deltas and relative volume across tracked tickers. A `>= ±2.5%` 15m move or `>= 3.0x` relative volume spike immediately triggers an out-of-band Google News + SEC 8-K check and, if uncorroborated, a single Gemini Free-Tier call with **Google Search Grounding** to explain the live move.
  2. **Entity Knowledge Graph (`packages/shared/data/entity-graph.json`):** Maps C-suite executives (`Jensen Huang → NVDA`, `Tim Cook → AAPL`, `Satya Nadella → MSFT`, `Lisa Su → AMD`, `Elon Musk → TSLA`, etc.), supply-chain nodes (`TSMC`, `CoWoS`, `ASML`, `SK Hynix`, `Foxconn`), and flagship products (`Blackwell`, `iPhone`, `Ozempic`) to affected tickers with sensitivity multipliers and match provenance (`matchedEntities: ["Jensen Huang (CEO -> NVDA)"]`).
  3. **3-Stage Zero-Cost Classification Funnel (`pipelines/news/triage/`):**
     - **Stage 0 (Hard Gate, Dedup & Self-Training Blocklist — 0 tokens):** Drops live-alert articles `> 2h` old, duplicates (`SimHash`/`Jaccard >= 0.70` over 12h), and `noise_blocklist` domain/regex matches (clickbait listicles plus patterns learned from the Discord `[False Alarm]` button).
     - **Stage 1 (Deterministic Local Pre-Scorer 0–100 — 0 tokens):** Scores Portfolio match (`+35`), Watchlist match (`+25`), C-suite Executive match (`+30`), Supply-Chain/Custom Topic (`+20`), High-Impact Catalyst Lexicon (`+35` for scandal/affair/resigns/subpoena/DOJ/guidance cut/restatement/breach/halted/buyout), SEC 8-K `5.02`/`4.02`/`1.05` (`+40`), and multi-source corroboration (`+25`), minus soft opinion markers (`-30`). Items scoring `< 40` are logged as `NOISE`/`LOW` with **0 Gemini calls**.
     - **Stage 2 (6-Second Micro-Batched Gemini Classifier):** Candidates scoring `>= 40` batch up to 6 items per single structured JSON call (`gemini-2.5-flash-lite` primary → `gemini-2.5-flash` fallback), consuming only **~15–40 Gemini calls/day**. Returns `severity`, `relevancyScore` (`0–100`), `surpriseFactor` (`genuine_surprise` | `developing` | `priced_in`), `timeHorizon` (`intraday` | `multi_day` | `structural`), `catalystType`, `impactDirection`, `confidence`, `affectedTickers`, and a crisp `<= 2`-sentence `whyItMatters`. If free-tier quota is temporarily exhausted, a heuristic safety net still dispatches Stage-1 `>= 75` or critical 8-K alerts tagged `[Heuristic Alert — AI quota cooling]`.
     - **Stage 3 (Cluster Cooldown & Escalation):** Suppresses repeat alerts on the same `cluster_key` for 4 hours unless severity escalates (`HIGH → CRITICAL`) or `>= 3` new Tier-1 sources corroborate with price movement; honors user mutes and quiet hours.
  4. **Live AI Analysis Pulse UX (`triage_pending` → `triage_complete`):**
     - Prioritizes Portfolio and Watchlist stories first.
     - As soon as a story passes Stage 1, the backend writes `analysis_status = 'pending'` in `news_triage_log` and broadcasts a WebSocket `triage_pending` frame. Open News Radar clients immediately display the card with a **circular Liquid Glass orbital spinner** (`Analyzing with Gemini...`).
     - When Stage 2 completes seconds later, `triage_complete` smoothly spring-morphs the spinner into scored intelligence badges (Severity, Impact, Relevancy %, Surprise Factor, Time Horizon, Source Count, Matched Entity). When the web app is closed, the background pipeline still triages and dispatches Discord alerts 24/7.
  5. **`GeminiQuotaGovernor` (`apps/backend/src/ai/quotaGovernor.ts`):** Persists every request and token count in SQLite (`gemini_quota_usage`) keyed by `America/Los_Angeles` date (matching Google AI Studio's midnight Pacific Time RPD reset) and a sliding 60-second RPM window (`GEMINI_MAX_RPM=10`), enforcing a **70/30 reservation rule** so interactive chat can never starve 24/7 critical news triage.

---

## ADR-V2-5: Two-Way `discord.js` Sentinel Bot & Private Tailscale Serve (`:8443`) Mobile PWA (Replacing VAPID Web Push)

- **Context:** Browser Web Push (VAPID `sw-push.js`) is fragile on iOS Safari and background-throttled Android browsers, and offers no two-way interaction. Meanwhile, exposing a home server over router port-forwarding is insecure and often blocked by ISP CGNAT, and port `:443` on the laptop's Tailscale node may already be used by the owner's other Ubuntu project.
- **Decision:**
  1. **In-Process `discord.js` v14 Sentinel Bot (`apps/backend/src/discord/`):** Runs inside the single backend process (~15 MB RAM, outbound WebSocket Gateway only — zero open firewall ports). Degrades gracefully with a single-line log if `DISCORD_BOT_TOKEN` is unset.
  2. **Multi-Channel Severity Routing & Customizable Alert Profiles:**
     - Routes to `#critical-alerts` (`CRITICAL` with `<@DISCORD_OWNER_USER_ID>` mobile push mention), `#watchlist-pulse` (`HIGH` watchlist/portfolio events & morning earnings/FOMC reminders), `#sec-filings` (SEC Form 4 cluster buys & 8-Ks), and `#server-health` (startup notice & problem-only hardware/feed/quota watchdog).
     - Owner can customize global sensitivity (`critical_only`, `high_signal` [default], `broad_pulse`, `custom` categories) plus per-stock watchlist overrides (`siren`, `normal`, `silent`).
  3. **Interactive Action Buttons & Slash Commands:**
     - Alert embeds include live USD/CAD price, 15m delta, owner's exact portfolio dollar exposure, matched entity, Gemini's 2-sentence explanation, one-tap PWA deep link, and 4 interactive buttons: `[🔍 Deep Dive (Gemini)]`, `[📈 5D Chart]` (pure SVG/PNG rasterized in `< 10ms` without headless Chrome), `[🔕 Mute Story 6h]`, and `[🚫 False Alarm (Train Filter)]` (auto-trains `noise_blocklist`).
     - Guild slash commands (`/quote`, `/why`, `/watch`, `/portfolio`, `/digest`, `/mute`, `/server`) mutate SQLite directly and broadcast `state_sync` WebSocket frames to update open Web UI tabs in real time.
  4. **Private Tailscale Serve on Dedicated Port `:8443`:**
     - `tailscale serve --bg --https=8443 http://127.0.0.1:4100` provisions an automatic Let's Encrypt TLS certificate (`https://<laptop>.<tailnet>.ts.net:8443`) required for iOS/Android Home-Screen PWA installation, avoids colliding with the other Ubuntu project on `:80`/`:443`, requires zero port-forwarding, and needs zero login screen inside the owner's private WireGuard tailnet.

---

## ADR-V2-6: Custom Native Liquid Glass Mini-Engine, Organic Circular/Bubble Geometry, & Daylight Mist Light-First Design

- **Context:** The owner requested a complete visual transformation away from V1's dark, high-contrast, boxy terminal look toward a calm, human-crafted, light-first aesthetic featuring a genuine native **Liquid Glass mini-engine** and **circular / bubble / capsule geometry**, while cutting low-signal clutter (projections, Congress trades, fake analysts).
- **Decision:**
  1. **Daylight Mist (Light-First Default) & Twilight Slate (Soft Dark):** Documented in [DESIGN_GUIDE.md](DESIGN_GUIDE.md). Uses pearl-alabaster mist (`#EDF2F7` → `#F6F8FB` → `#EAEFF5`), frosted pearl glass (`rgba(255,255,255,0.58)` / `0.74`), warm slate ink (`#182230`), Mineral Sage (`#15805B`), Terracotta Coral (`#C9423B`), Nordic Cerulean (`#2563A6`), and Warm Ochre Amber (`#B7721B`), paired with `Plus Jakarta Sans` and `JetBrains Mono` (`tabular-nums lining-nums`). Strictly bans `#000`/`#0B0C0E` pitch-black backgrounds, AI purple/cyan neon gradients, glowing shadows, and sharp `2px`/`4px` boxes.
  2. **Custom Native Liquid Glass Mini-Engine (`apps/web/src/engine/liquidGlass/`):**
     - Pure TypeScript physics and optical runtime: sub-stepped damped harmonic oscillator springs (`spring.ts`), singleton `LiquidGlassEngine` (`engine.ts`) running a single shared `rAF` loop with **zero per-frame React re-renders** and automatic `0%` CPU sleep when settled or `document.hidden === true`, pointer-relative Fresnel specular angle & droplet velocity squash-stretch (`optics.ts`), SVG optical filters (`GlassFilterDefs.tsx`: `#lg-refract-subtle`, `#lg-goo-droplet`, `#lg-specular-rim`), `0.25x` `AmbientMistCanvas`, WCAG AA `Calm Reading Well` isolation (`contrast.ts`), and an auto-stepping frame-budget quality governor (`qualityTier.ts`: `'auto' | 'ultra' | 'balanced' | 'reduced'`).
  3. **Organic Circular, Bubble & Capsule Component Library (`apps/web/src/components/glass/`):**
     - `BubbleMarketMap.tsx` replaces V1's boxy `SectorHeatmap.tsx` with a deterministic pure-TS circle-packed field of circular Liquid Glass bubbles (sqrt market-cap radius scaling, frosted Sage/Coral/Pearl tints, spring hover magnification).
     - `GlassPillDock.tsx` replaces the fixed sidebar with a floating desktop top capsule island and mobile bottom safe-area thumb pill bar featuring `useDropletMorph` liquid droplet sliding indicators.
     - `GlassOrb.tsx` renders true circular telemetry rings (Market Clock, USD/CAD toggle, Gemini Quota ring, Server Pulse bead, Portfolio allocation ring, Earnings/FOMC Countdown Orbs, and the Live AI Analysis orbital spinner).
     - `GlassVessel.tsx` (`rounded-[28px]` with optional inner `Calm Reading Well`), `GlassSegmentedPill.tsx`, `GlassSheet.tsx` (`rounded-[32px]`), `GlassBadge.tsx`, and `GlassButton.tsx`.
  4. **Focused High-Signal Feature Surface:** Added dual-currency `PortfolioPage.tsx` (`/api/portfolio`), Macro Pulse Strip (`/api/macro`), Earnings & Macro Countdown Calendar (`/api/calendar`), Live SEC 8-K Material Events (`/api/smart-money/8k`), and clickable Catalyst Event Bubbles on `HistoricalChart.tsx`, while permanently removing `projections`, `CongressTable`, and fake analyst targets.

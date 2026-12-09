# Meridian — Architecture & Product Decisions (`DECISIONS.md`)

This document records the architectural decision records (ADRs), engineering tradeoffs, compliance boundaries, and design system choices for **Meridian**.

- **Part I (Sections 1–11)** preserves the historical **V1** baseline decisions as archived context.
- **Part II (`ADR-V2-1` through `ADR-V2-9`)** records the authoritative **Meridian V2** transformation, which **supersedes** V1 wherever the two differ. *(Note: `ADR-V2-6` is superseded by `ADR-V2-7` and [`DESIGN.md`](./DESIGN.md).)*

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

> **[Updated / Superseded Note]:** Single-file `node:sqlite` WAL (`./data/meridian.db`), single-process port `4100`, and `labserver` cgroup limits remain active invariants. However, the pure single-owner/zero-account model was later extended with lightweight local SQLite waitlist accounts (`users`, `user_sessions`, `activity_logs`), env-configured `ADMIN_USERNAME`/`ADMIN_SECRET`, per-user `user_id` scoping (`DEFAULT_USER_ID = 'default'` LAN/Discord/smoke fallback), and a remote-only `SERVER_ACCESS_TOKEN` gate for Tailscale Funnel (still zero regular-user passwords, zero JWTs, and zero Postgres/Redis/Docker Compose). Production binds `0.0.0.0:4100` (local default `127.0.0.1:4100`), `createHotBackup()` now writes atomically via same-directory `.tmp` + `fsync` + `rename`, and schema evolution uses `PRAGMA user_version` (see `ADR-V2-9`).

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

> **[Updated / Superseded Note]:** Interactive Research AI Chat (`GEMINI_CHAT_MODEL`, `GEMINI_DAILY_CAP_CHAT`, `/api/chat/stream`, and the 70/30 chat/triage split) was removed in `v0.7.0`. `GeminiQuotaGovernor` now governs `triage` and `anomaly_search` buckets under `GEMINI_DAILY_CAP_TRIAGE` + `GEMINI_MAX_RPM` (including Stage-1/2 ticker disambiguation and fallback model calls), and every Gemini `generateContent()` call is bounded by a 15s `AbortController` timeout (`geminiTimeout.ts`). Stale `pending` triage rows are reconciled on startup, and `noise_blocklist` regex patterns are admin/LAN-gated and validated via `safeRegex.ts`.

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
     - As soon as a story passes Stage 1, the backend writes `analysis_status = 'pending'` in `news_triage_log` and broadcasts a WebSocket `triage_pending` frame. Open News Radar clients immediately display the card with a circular `GlassOrb` orbital spinner (`Analyzing with Gemini...`).
     - When Stage 2 completes seconds later, `triage_complete` transitions the spinner into scored `AppStatusBadge` intelligence badges (Severity, Impact, Relevancy %, Surprise Factor, Time Horizon, Source Count, Matched Entity). When the web app is closed, the background pipeline still triages and dispatches Discord alerts 24/7.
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

## ADR-V2-6: Custom Native Liquid Glass Mini-Engine, Organic Circular/Bubble Geometry, & Daylight Mist Light-First Design *(SUPERSEDED by `ADR-V2-7`)*

> **⚠️ SUPERSEDED:** The Liquid Glass Mini-Engine (`apps/web/src/engine/liquidGlass/`, JS springs, `useDropletMorph`, SVG optical filters, `AmbientMistCanvas`, and `DESIGN_GUIDE.md`) was **permanently deleted** and superseded by **`ADR-V2-7`** and **[`DESIGN.md`](./DESIGN.md)**. Do **not** reintroduce `backdrop-filter` on content surfaces, JS physics springs, or sliding droplets. The text below is preserved strictly as historical context.

- **Context:** The owner requested a complete visual transformation away from V1's dark, high-contrast, boxy terminal look toward a calm, human-crafted, light-first aesthetic featuring a genuine native **Liquid Glass mini-engine** and **circular / bubble / capsule geometry**, while cutting low-signal clutter (projections, Congress trades, fake analysts).
- **Decision (Historical — Superseded by `ADR-V2-7`):**
  1. **Daylight Mist (Light-First Default) & Twilight Slate (Soft Dark):** Originally documented in the now-deleted `DESIGN_GUIDE.md`. Replaced by the W3C DTCG 2025.10 OKLCH token pipeline in `tokens/*.tokens.json` and [`DESIGN.md`](./DESIGN.md).
  2. **Custom Native Liquid Glass Mini-Engine (`apps/web/src/engine/liquidGlass/` — Deleted):** Pure TypeScript spring/droplet/SVG-filter runtime. Deleted in favor of zero-JS-physics CSS transitions with `prefers-reduced-motion` support.
  3. **Organic Circular, Bubble & Capsule Component Library (`apps/web/src/components/glass/`):** Retained as thin compatibility wrappers delegating to canonical Flat 2D / Two-Layer primitives in `apps/web/src/design-system/`, alongside domain visualizations `GlassOrb` and `BubbleMarketMap`.
  4. **Focused High-Signal Feature Surface (Retained):** Dual-currency `PortfolioPage.tsx` (`/api/portfolio`), Macro Pulse Strip (`/api/macro`), Earnings & Macro Countdown Calendar (`/api/calendar`), Live SEC 8-K Material Events (`/api/smart-money/8k`), and clickable Catalyst Event Bubbles on `HistoricalChart.tsx`, while permanently removing `projections`, `CongressTable`, and fake analyst targets.

---

## ADR-V2-7: Pill-First Financial Workstation, Two-Layer Elevation, & 100% Component-Level UI Uniformity

> **[Updated / Superseded Note]:** `.control-toolbar-surface` evolved from `blur(12px) saturate(140%)` to airy `blur(18px) saturate(175%)` (`0.50` alpha, `0.54` OLED) while keeping automatic opaque fallbacks; themes expanded from 3 to 7 WCAG modes (`daylight`, `sand`, `twilight`, `midnight`, `emerald`, `obsidian`, `oled` + `system`) verified across **294/294** WCAG 2.2 AA & APCA contrast pairs (`scripts/check-contrast.mjs`); scoped `motion/react` (`LazyMotion` + synchronous `domDrag`) is permitted strictly for pointer-driven pill gestures (`SlidingPillTrack`) and `RouteTransition` (still zero custom rAF physics/droplets); and `apps/web/src/pages/` migrated to `apps/web/src/features/` (see [`DESIGN.md`](./DESIGN.md)).

- **Context:** While `ADR-V2-6` introduced the calm Daylight Mist aesthetic, the JS-driven Liquid Glass mini-engine (rAF spring loops, DOM-measured sliding droplets, SVG specular filters, ambient mist canvas, and content-layer `backdrop-filter`) caused unnecessary GPU/battery overhead on mobile PWAs and degraded legibility on dense financial tables. Meanwhile, feature pages accumulated inconsistent hand-rolled `<button aria-pressed>` toggles and custom segmented `<div>`s alongside early primitives, and new accessibility/theme preferences (`oled`, high contrast, colorblind-safe blue/orange, spacing density, reduced motion) needed first-class backend/SQLite persistence.
- **Decision:**
  1. **Strict Two-Layer Elevation Boundary ([`DESIGN.md`](./DESIGN.md)):**
     - **Content Layer (`[data-layer="content"]`):** 100% opaque Flat 2D surfaces (`FlatDataCard`, tables, charts, `.lg-reading-well`, `AppSheet`, `AppSnackbarHost`, `EmptyState`, `InlineError`, auth/unlock gates) with **zero `backdrop-filter`**.
     - **Control Layer (`[data-layer="control"]` / `.control-toolbar-surface`):** Subtle `backdrop-filter: blur(12px) saturate(140%)` strictly on floating navigation docks (`AppFloatingToolbar` inside `GlassPillDock`), with automatic 100% opaque fallback under `prefers-reduced-transparency: reduce`, `[data-contrast="high"]`, and `forced-colors: active`.
     - **Permanent Bans:** Zero JS physics/spring loops, zero sliding droplet overlays, zero hardcoded `#hex` or raw Tailwind palette classes in non-test TS/TSX, zero `transition-all`, zero arbitrary `rounded-[...]`, and zero sub-12px typography.
  2. **W3C DTCG 2025.10 OKLCH Token Pipeline & 7-Mode Contrast Gate:**
     - Source tokens in `tokens/*.tokens.json` (`primitive`, `semantic.{light,dark,oled,high-contrast,cvd,density}`, `component.pill`) compile via `npm run tokens:build` (`scripts/build-tokens.mjs`) to `apps/web/src/styles/tokens.generated.css` and `apps/web/src/design-system/tokens.ts`.
     - `npm run tokens:check` (`scripts/check-contrast.mjs`) enforces WCAG 2.2 AA and APCA Lc contrast across all 7 mode matrices (`light`, `dark`, `oled`, `light_hc`, `dark_hc`, `light_cvd`, `dark_cvd`).
  3. **3-Tier Geometry Hierarchy (Anti-Pill-Soup):**
     - Tier 1 Capsule Controls (`--radius-pill` / `rounded-full`), Tier 2 Opaque Containers & Sheets (`--radius-card` 16px, `--radius-well` 8px, `--radius-sheet` 28px), Tier 3 Static Status Badges (`--radius-badge` 4px default via `AppStatusBadge`, `>= 12px` text floor).
  4. **100% Component-Level UI Uniformity (`apps/web/src/design-system/`):**
     - Every interactive switch, segmented selector, tab strip, toggle pill, status badge, card, sheet, snackbar, empty state, and inline error across all pages and components uses canonical design-system primitives (`AppPillSwitch` with `card | inline` variants, `AppPillSegmentedControl`, `AppPillTabs`, `AppPillButton` with `active` + `activeTone`, `AppStatusBadge`, `FlatDataCard`, `AppFloatingToolbar`, `AppSheet`, `AppSnackbarHost`/`useSnackbar` 6s Undo, `EmptyState`, `InlineError`) or their thin `Glass*` compatibility wrappers (`apps/web/src/components/glass/`).
     - Zero raw `<input type="checkbox">`, zero raw `<input type="radio">`, zero hand-rolled `<button aria-pressed>`, and zero custom segmented toggle `<div>`s exist outside `apps/web/src/design-system/`.
  5. **End-to-End Theme & Accessibility Persistence:**
     - `ThemeMode` (`'daylight' | 'twilight' | 'oled' | 'system'`), `ContrastLevel` (`'standard' | 'high'`), `ColorblindPalette` (`'default' | 'blue_orange'`), `InformationDensity` (`'compact' | 'comfortable' | 'spacious'`), and `reducedMotionOverride` are typed in `packages/shared/src/types/user.ts`, validated by `settingsPatchSchema` in `apps/backend/src/routes/owner.ts`, persisted per-user in SQLite `app_settings`, synced in realtime via WebSocket `state_sync` (`domain: 'settings'`), and applied pre-paint via `apps/web/index.html` + `apps/web/src/hooks/useTheme.ts`.
  6. **Automated Quality Gates:**
     - `npm run lint:ui` (`scripts/lint-ui-tokens.mjs` + Stylelint + 98-pair contrast check) and `npm run test:e2e` (Playwright across `desktop-1440`, `desktop-1024`, `mobile-390`, `daylight`/`twilight`, 200% zoom, and chaos-data checks) run in CI and the Definition of Done.

---

## ADR-V2-8: Automated Release Notes Pipeline, Interactive PWA Update UX, & Mandatory Major Version Gate

> **[Updated / Superseded Note]:** `applyUpdate()` in `usePwaUpdate.ts` was upgraded from clearing only `/workbox-precache/i` to `purgeAllPwaCaches()` (clearing all `CacheStorage` buckets + unregistering stale Service Workers when no waiting worker exists, while preserving `HttpOnly` cookies and `localStorage`). Additionally, `usePwaUpdate()` + the mandatory-update hard lock and an outer `ErrorBoundary` were hoisted from `AppShell.tsx` to `App.tsx` so `UnlockPage`, `LoginPage`, and `AccessStatusPage` are also protected, and `ReleaseNotesMarkdown.tsx` lazy-loads `react-markdown` + `remark-gfm`.

- **Context:** Installed mobile PWAs (especially Firefox Android and Samsung Internet) aggressively cache assets and can remain stuck on stale frontends across deployments. Silently reloading mid-session risks interrupting active form edits or portfolio lookups, while querying the GitHub Releases API at runtime from the server or browser would fail or require managing a Personal Access Token (PAT) for a private repository. At the same time, breaking major releases or `[force-update]` security releases must prevent stale clients from calling incompatible APIs.
- **Decision:**
  1. **Zero-PAT Automated Release Manifest (`packages/shared/data/releases.json` + `scripts/auto-version.mjs`):**
     - `scripts/auto-version.mjs` categorizes Conventional Commits since the previous `v*` tag (`categorizeCommitsForReleaseNotes`) into `breaking`, `features`, `fixes`, and `other`, builds structured `ReleaseEntry` records + clean Markdown, detects mandatory updates (`detectForceUpdate` on `major`, `--force-update` CLI / CI `workflow_dispatch` `force_update`, `[force-update]`, `BREAKING CHANGE`, `BREAKING-CHANGE`, or `!:`), updates `packages/shared/src/version.ts` (`APP_MIN_SUPPORTED_VERSION`) and `packages/shared/data/releases.json` (capped at 25 entries), and emits the exact same `markdown` to `GITHUB_OUTPUT` `notes` so GitHub Releases and in-app notes stay verbatim-identical with zero runtime GitHub API calls or PATs.
  2. **Public Uncached Release Endpoint (`GET /api/release`):**
     - Exposed publicly in `apps/backend/src/app.ts` (exempt from `SERVER_ACCESS_TOKEN` unlock & session/approval gates, `Cache-Control: no-store, no-cache, must-revalidate, max-age=0`, Workbox `NetworkOnly`) so even locked or logged-out clients can verify version compatibility and read release notes via `getReleaseInfo()`. `GET /api/health` also exposes `releaseType` and `minSupportedVersion`.
  3. **Interactive Minor/Patch UX vs. Non-Dismissible Major Hard-Lock (`usePwaUpdate.ts`, `UpdatePromptModal.tsx`, `AppShell.tsx`):**
     - **Minor/Patch Updates:** Surfaces a compact `UpdatePromptModal` (`AppSheet` `size="sm"`) expandable to `size="xl"` (`"Read more"` + `.lg-reading-well` `react-markdown` + collapsible `"Earlier releases"`). Users can click `"Update Now"` or `"Maybe later"` (snoozes modal for 15 minutes via `SNOOZE_DURATION_MS` and re-surfaces on next `visibilitychange` → `'visible'` resume), while a persistent compact `"Update"` `AppPillButton` remains accessible in both the desktop `GlassPillDock` (`rightSlot`) and mobile top header.
     - **Mandatory Major Updates (`isMandatoryUpdate()`):** Triggered whenever `serverMajor > clientMajor` or `compareSemver(clientVersion, minSupportedVersion) < 0` (set on `major` releases or `[force-update]` / `BREAKING CHANGE`). `AppShell.tsx` hard-locks the workspace (omitting `<Outlet />` and navigation chrome) and renders only the non-dismissible `UpdatePromptModal` (`closeOnBackdrop={false}`, `closeOnEscape={false}`, `showCloseButton={false}`, no `"Maybe later"`).
     - **Cookie-Safe Cache Clearing:** Applying an update clears **only** `/workbox-precache/i` caches (never `HttpOnly` auth/unlock cookies or `localStorage`) and confirms completion post-reload with a `"Updated to v<version>"` gain snackbar.

---

## ADR-V2-9: Tier 1–2 Security Hardening, Multi-User Realtime/Cache Isolation & Mechanical Architecture Fitness Gates

- **Context:** Extending Meridian V2 from a single-owner localhost dashboard to a Tailscale Funnel multi-user app with a root host-helper daemon exposed privilege-escalation, cross-user leakage, ReDoS, supply-chain, and lifecycle gaps that prose governance alone did not catch.
- **Decision:**
  1. **Root-Owned Host-Helper Allowlist & Validated Deploy Wrapper (`ops/`):**
     - Install `meridian-host-helper.mjs` as root-owned `0755` under `/usr/local/libexec/meridian/` running under `/usr/bin/node` with `ProtectHome=true`, verify `/usr/local/bin/dell-bios-fan-control` is root-owned and non-group/world-writable, and restrict `service_control` to `meridian.service` (plus optional root-owned `MERIDIAN_ALLOWED_SERVICES`) always intersected with a hard critical-unit denylist (`sshd`, `ssh`, `pihole-FTL`, `tailscaled`, `meridian-host-helper`, `NetworkManager`, `networking`, `docker`, `smbd`, `systemd-*`).
     - Replace wildcard runner sudoers with root-owned `/usr/local/sbin/meridian-install-unit` (`ops/meridian-install-unit.sh`) validating unit path/non-root user/hardening/cgroup caps, and enforce `Nice=10` + `MemoryMax=300M` on the runner via a systemd coexistence drop-in.
  2. **Supply-Chain Reproducibility & Non-Regression CI/Deploy (`.github/workflows/ci.yml`, `ops/deploy-ubuntu.sh`, `scripts/auto-version.mjs`):**
     - Regenerate a cross-platform `package-lock.json` containing Linux/Windows/macOS native optional deps (`@rollup/*`, `@esbuild/*`, `@resvg/*`) so CI and production deploy run reproducible `npm ci --include=dev --no-audit --no-fund` without deleting the lockfile.
     - Eliminate GitHub Actions heredoc injection via `env:`-passed `RELEASE_NOTES` + randomized `GITHUB_OUTPUT` delimiters, gate `release` and `deploy` on `[ci, visual-e2e]`, verify live `/api/health` `.version`, and fail `deploy-ubuntu.sh` non-zero on failed health probes.
  3. **Per-User Backend/Frontend Isolation & Strict Security Boundaries:**
     - Admin-gate `POST /api/server/backup` (omitting absolute host `path`), guard `/api/noise-blocklist` and `/api/triage/*` mutations with `requireAdminOrDirectLanOwner` + ReDoS-safe regex validation (`safeRegex.ts`), scope `search` topics and `triage` watchlist filtering by `req.user?.id ?? DEFAULT_USER_ID`, route user-scoped `state_sync` (incl. `'alerts'`) and `alert` frames strictly via `RealtimeHub.broadcastToUser(userId, msg)`, pin `*.ts.net` CORS/WS origins strictly to `PUBLIC_BASE_URL` when configured, and fail-closed Discord interactions on `DISCORD_OWNER_USER_ID`.
     - Clear singleton TanStack `queryClient` (`apps/web/src/lib/queryClient.ts`) on all auth transitions, enforce `NO_LOCAL_CACHE_PREFIXES` in `lib/api.ts` matching Workbox `NetworkOnly`, isolate the 1 Hz market clock into `useMarketClock.ts` + `MarketStatusClockPill`, store `AppSheet` `onClose` in a ref, enforce `safeExternalHref()`, and remove all hardcoded FX/timing/marketCap fallbacks.
  4. **Mechanical Architecture Fitness Gate (`scripts/lint-arch.mjs` & `npm run lint:arch`):**
     - Added a zero-dependency Node ESM fitness gate with ratcheted baseline (`scripts/lint-arch-baseline.json`) and unit tests (`scripts/lint-arch.test.mjs`) enforcing backend route-to-adapter boundaries, `process.env` DI discipline, safe dynamic `RegExp` bans, web cross-feature deep-import bans across all shared folders, secret scanning, and hardcoded user-home path bans in CI and the Definition of Done.

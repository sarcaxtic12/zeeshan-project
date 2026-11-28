# Meridian V2 — Exhaustive AI Project Handbook & Living Architecture Reference

> **Current App Version:** `v0.2.1` (auto-bumped by CI/CD on every push to `master`)
> **Last Updated:** `2026-11-28`
> **Repository:** `https://github.com/sarcaxtic12/zeeshan-project.git` (Private, default branch: `master`)
> **Production Server:** `labserver` (`ssh lab` / `ssh -p 4422 hyder@10.0.0.180`, LAN URL `http://10.0.0.180:4100`)

---

## 0. MANDATORY INSTRUCTIONS FOR EVERY AI READING THIS DOCUMENT

Read these three rules **before** touching a single file:

1. **STILL INSPECT THE ACTUAL PROJECT FILES BEFORE WORKING:**
   This handbook is designed to give you an instant, comprehensive head start so you can trace bugs and understand the entire system immediately. **However, you MUST still read the relevant source files directly before editing or making claims about code** — verify exact line-level implementation, discover anything added or nuanced outside this summary, and never guess file contents when you can read them.
2. **AUTO-UPDATE THIS HANDBOOK ON EVERY SINGLE CHANGE (NON-NEGOTIABLE):**
   **Every single time you make a change to this project — no matter how small the fix, how many prompts deep into a conversation you are, or whether the user reminded you — you MUST update `AI_PROJECT_HANDBOOK.md` before finishing your response.**
   - Update any affected sections (routes, functions, files, hooks, DB tables, env vars, CI/CD steps, server config, known gotchas, or version/date header).
   - Append a concise entry to **Section 11 (Living Change Log)** at the bottom of this file.
   - This keeps the document permanently accurate as the handoff source of truth for the next AI session.
3. **NEVER VIOLATE THESE HARD PROJECT INVARIANTS:**
   - **$0/month Operational Budget:** Free data feeds only (Yahoo Finance v8, Bank of Canada Valet FX, SEC EDGAR, Google News RSS, PR Newswire RSS) + Gemini API Free Tier only. Never add paid APIs or cloud databases.
   - **Strict Zero-Fake-Data Policy:** Zero synthetic OHLCV generators, zero mock quotes, zero fake news headlines, zero fake analysts, zero fake Congress trades. If a live feed fails, fall back strictly to real cached SQLite data marked `provenance: 'cached'` or honestly display `unavailable` / `—`.
   - **Single-Owner Architecture:** No multi-user accounts, no login/register pages, no JWTs, no Postgres/Redis/Docker-compose bloat. One SQLite WAL file (`./data/meridian.db`) + one optional single-passphrase gate (`SERVER_ACCESS_TOKEN`).
   - **Flat 2D Pill UI (Zero Liquid Glass Bloat):** The old `engine/liquidGlass` (blur, specular rims, JS springs, droplet morphing, ambient mist canvas) was **intentionally deleted** because it caused stutter, overlap, and toggle glitches. Keep all UI primitives flat 2D, pill-shaped, fast, zero `backdrop-filter`, zero JS physics loops.
   - **Ubuntu Laptop Coexistence:** `labserver` runs other services (notably `pihole-FTL` on ports `53/80/443`, Docker, Samba). Keep Meridian strictly on port `4100` (never `80/443`), capped at `MemoryMax=350M`, `CPUQuota=40%`, `Nice=10`, `--max-old-space-size=256`.
   - **Never Commit Secrets:** Never write API keys, tokens, or passwords into `AI_PROJECT_HANDBOOK.md` or any tracked file. `.env` is gitignored.

---

## 1. High-Level System Overview & Why It Is Built This Way

**Meridian V2** is a personal, single-owner, self-hosted market intelligence & critical news server designed to run 24/7 on a repurposed Ubuntu laptop (`labserver`) and be accessed from Windows desktop and Android phone on home Wi-Fi (or via optional Tailscale HTTPS outside the home).

### Why Single-Process Architecture?
Instead of running separate Nginx, Redis, Postgres, frontend server, and worker containers (which burn RAM and complicate recovery after power loss), Meridian runs as **one lean Node.js 22+ process** (`apps/backend/dist/index.js`):
- Serves **REST API** (`/api/*`), **WebSocket realtime hub** (`/ws`), and **SSE fallback** (`/api/stream`).
- Serves the **pre-built Vite PWA frontend** (`apps/web/dist`) directly from Express (`SERVE_STATIC_WEB=true`).
- Persists all market caches, triage logs, portfolio holdings, watchlists, alerts, settings, and Gemini quota counters in **one local SQLite WAL file** using Node 22+'s built-in `node:sqlite` (`DatabaseSync` — zero native C++ `better-sqlite3` build pain).
- Runs an **adaptive 3-regime background scheduler** (live market / extended hours / closed) and an optional **2-way Discord Sentinel bot** (`discord.js` v14 + `@resvg/resvg-js` PNG charts).

---

## 2. Monorepo Workspace Map

Root uses npm workspaces (`package.json`, Node `>= 22.0.0`, npm `>= 10.0.0`):

| Workspace / Folder | Package Name | Purpose |
|---|---|---|
| `packages/shared/` | `@meridian/shared` | Shared TypeScript types, financial/portfolio/anomaly math, US market hours logic, curated static JSON reference data (`tickers.json`, `funds.json`, `entity-graph.json`, `macro-symbols.json`, `macro-calendar.json`), and auto-generated `src/version.ts`. |
| `apps/backend/` | `@meridian/backend` | Express REST API, WebSocket/SSE hub, `node:sqlite` WAL storage, in-memory cache, free market/FX/RSS/SEC adapters, 3-stage Critical News Funnel, Gemini quota governor & Research AI chat, optional Discord bot, backfill/backup CLI scripts. |
| `apps/web/` | `@meridian/web` | React 18 + Vite 6 + Tailwind CSS + `vite-plugin-pwa` frontend. Flat 2D pill-shaped UI, dual USD/CAD pricing, interactive SVG charts, Bubble Market Map, Research AI slide-over sheet, Command Palette (`Ctrl/Cmd+K`). |
| `scripts/` | — | `auto-version.mjs` (automatic semantic versioner for CI/CD), `smoke.mjs` (E2E backend smoke test), `quickstart.mjs`. |
| `ops/` | — | `deploy-ubuntu.sh` (idempotent Ubuntu build/backup/systemd reload script), `meridian.service` (systemd unit with coexistence resource caps), `setup-github-runner.sh` (GitHub self-hosted runner + scoped sudoers bootstrap), `ecosystem.config.cjs`, `install-windows-task.ps1`. |
| `.github/workflows/` | — | `ci.yml` — full 3-stage CI/CD pipeline (`ci` → `release` auto-version → `deploy` on `labserver`). |

---

## 3. Shared Layer Deep Dive (`packages/shared`)

Entry point: `packages/shared/src/index.ts` (MUST be built first via `npm run build -w @meridian/shared` before backend/web typecheck or build whenever shared types/data change!).

### Key Files & Functions
- **`packages/shared/src/version.ts`** *(AUTO-MANAGED by `scripts/auto-version.mjs`)*:
  Exports `APP_VERSION`, `APP_BUILD_SHA`, `APP_RELEASE_TYPE` (`'major' | 'minor' | 'patch' | 'initial'`), `APP_RELEASED_AT`. Consumed by backend `/api/health`, `/api/server/health`, and frontend `SettingsPage.tsx`.
- **`packages/shared/src/index.ts`**:
  - `TOP_12_BELLWETHERS`: `['NVDA','AAPL','MSFT','AMZN','GOOGL','META','TSLA','AVGO','BRK-B','JPM','LLY','AMD']`
  - `normalizeTickerSymbol(symbol)`: Uppercases and normalizes US share-class dots (`BRK.B` → `BRK-B`) while preserving `.TO` Canadian TSX suffixes (`XEQT.TO`, `VFV.TO`, `SHOP.TO`). **Bug-tracing note:** Always normalize tickers through this before DB/map lookups.
  - `getTickerProfile(symbol)`, `getFundProfileById(id)`, `getMacroSymbol(symbol)`, `getEntitiesForTicker(symbol)`: O(1) indexed lookups over static reference JSONs.
  - `DEFAULT_APP_SETTINGS`: Canonical defaults (`theme: 'daylight'`, `primaryCurrency: 'CAD'`, `defaultChartRange: '1Y'`, Discord categories, quiet hours, anomaly thresholds).
- **`packages/shared/src/math/financial.ts`**:
  - Dual-currency conversion (`convertUsdToCad`, `convertCadToUsd`), `calcSma`, `calcMaxDrawdown`, `calcTopDrawdowns`, `calcTotalReturn`, `calcVolatility`, `computePortfolioPositionMetrics`, `computePortfolioSummary` (used identically on backend AND live client-side portfolio recalculation!), and rolling anomaly z-score / relative-volume helpers.
- **`packages/shared/src/math/marketHours.ts`**:
  - `getMarketStatus(date)`: Computes America/New_York NYSE/Nasdaq session (`open` | `pre` | `after` | `closed`), US holidays, and exact `countdownSec` to next session transition. Drives both the backend adaptive scheduler and the frontend header clock.
- **`packages/shared/data/*.json`** *(curated reference metadata — NOT fake market prices)*:
  - `entity-graph.json`: 57 C-suite executives (e.g., Jensen Huang → NVDA), 13 supply-chain nodes (TSMC, ASML, CoWoS, SK Hynix, Foxconn), 17 products, 12 regulatory/macro nodes. Powers Command Palette executive search and News Stage-1 local entity scoring.
  - `tickers.json` (tracked equity profiles + `^GSPC` benchmark), `funds.json` (13F institutional fund CIKs), `macro-symbols.json` (SPX, IXIC, DJI, TSX, US10Y, VIX, GOLD, WTI, DXY, BTC), `macro-calendar.json` (FOMC/CPI/macro event dates).
- **Type modules (`packages/shared/src/types/*.ts`)**:
  `market.ts`, `news.ts`, `smartMoney.ts`, `chat.ts`, `user.ts` (`AppSettings`, `ServerHealthMetrics`, `GeminiQuotaStatus`, `PortfolioSummary`, `WatchlistItem`, `AlertRule`, `AlertEvent`, `CustomWatchTopic`, `NoiseBlocklistEntry`), `ws.ts` (`WsServerMessage`, `WsClientMessage`, `StateSyncDomain`), `uiProps.ts`, `calendar.ts`.

---

## 4. Backend Deep Dive (`apps/backend`)

### 4.1 Startup Lifecycle (`apps/backend/src/index.ts` & `apps/backend/src/app.ts`)
1. `config.ts` loads `.env` (from repo root and cwd) into typed `AppConfig` via `loadConfig()`.
2. `createApp({ config })` initializes:
   - `SqliteStorage(config.sqlitePath)` → `.init()` (WAL mode, creates all 23 tables, drops deprecated V1 tables, seeds defaults).
   - `MemoryCache` (`storage/cache.ts`).
   - `RealtimeHub` (`realtime/hub.ts`) with `WebSocketServer({ noServer: true })`.
   - `GeminiQuotaGovernor` (`ai/quotaGovernor.ts`).
   - External adapters: Market (Yahoo v8 + optional Finnhub), FX (Bank of Canada Valet → Open ER → Yahoo FX), News (Google News RSS + PR Newswire RSS + optional Finnhub), SEC EDGAR (rate-limited to <= 10 req/s).
   - Services: `OwnerStateService`, `MarketService`, `CalendarService`, `NewsService`, `TriagePipeline`, `SmartMoneyService`, `ChatService`, `DiscordBotService`.
   - Express middleware: `helmet` (CSP configured for Vite PWA), `cors`, `express.json`, rate limiting, optional `createAccessGateMiddleware(cfg)` (ONLY active when `SERVER_ACCESS_TOKEN` is set!).
   - Mounts all REST routers + `/api/health` + `/api/stream` (SSE) + static `apps/web/dist` SPA fallback (when `SERVE_STATIC_WEB !== 'false'`).
3. `index.ts` attaches HTTP `upgrade` handler strictly for pathname `/ws`, binds `server.listen(config.port, config.host)`, starts optional Discord bot (non-blocking), calls `created.bootstrap()` (seeds initial quotes, macro, news, SEC feeds), and launches `created.startSchedulers()`.
4. Graceful shutdown on `SIGINT` / `SIGTERM`: stops scheduler, closes WS/Discord/SQLite cleanly with a 3s force-exit timeout.

### 4.2 Environment Variables (`apps/backend/src/config.ts`)
Never commit `.env`. Key variables:
- **Core Server:** `NODE_ENV` (`production` on `labserver`), `HOST` (`0.0.0.0` on `labserver`, default `127.0.0.1`), `PORT` (`4100` on `labserver`, `4000` in local Windows `.env`), `SERVE_STATIC_WEB` (`true`), `SQLITE_PATH` (`./data/meridian.db`), `CORS_ORIGIN`, `PUBLIC_BASE_URL` (optional Tailscale HTTPS URL for Discord deep links), `SERVER_ACCESS_TOKEN` (optional single-passphrase gate).
- **Gemini AI Free Tier:** `GEMINI_API_KEY` (if blank, AI chat & Stage-2 Gemini triage degrade gracefully without faking output), `GEMINI_TRIAGE_MODEL` (default `gemini-2.5-flash-lite`), `GEMINI_CHAT_MODEL` / `GEMINI_MODEL_FAST` (default `gemini-2.5-flash`), `GEMINI_MODEL_DEEP`, `GEMINI_DAILY_CAP_TRIAGE` (default `400`), `GEMINI_DAILY_CAP_CHAT` (default `150`), `GEMINI_MAX_RPM` (default `10`).
- **Optional Free Feeds:** `SEC_EDGAR_USER_AGENT` (required by SEC EDGAR polite-access policy, e.g. `Name email@domain.com`), `FINNHUB_API_KEY` (optional free supplement).
- **Optional 2-Way Discord Sentinel Bot:** `DISCORD_BOT_TOKEN` (bot stays completely disabled if blank), `DISCORD_GUILD_ID`, `DISCORD_OWNER_USER_ID`, `DISCORD_CHANNEL_CRITICAL`, `DISCORD_CHANNEL_WATCHLIST`, `DISCORD_CHANNEL_FILINGS`, `DISCORD_CHANNEL_HEALTH`.

### 4.3 SQLite WAL Storage (`apps/backend/src/storage/sqlite.ts`)
Uses Node 22+ built-in `node:sqlite` (`DatabaseSync`) with PRAGMAs:
`journal_mode = WAL`, `synchronous = NORMAL`, `foreign_keys = ON`, `temp_store = MEMORY`, `busy_timeout = 5000`, `cache_size = -16000` (~16 MB cap).

All **23 tables**:
- **Market & FX:** `companies`, `ohlcv_daily`, `quotes`, `fx_rates`, `macro_quotes`, `calendar_events`
- **News & Critical Triage:** `news_articles`, `sentiment_snapshots`, `news_triage_log`, `alert_cooldowns`, `noise_blocklist`, `feed_etag_cache`
- **Smart Money (SEC EDGAR):** `funds`, `institutional_holdings`, `insider_trades`, `sec_8k_events`
- **Single-Owner State:** `app_settings`, `watchlist`, `portfolio_positions`, `custom_watch_topics`, `alert_rules`, `alert_events`
- **AI Quota:** `gemini_quota_usage`

Key storage methods to know when debugging:
- `createHotBackup()`: Executes atomic `VACUUM INTO` into `./data/backups/` without locking readers.
- `runNightlyMaintenance()`: Prunes stale caches/logs and checkpoints WAL.
- `DEFAULT_NOISE_BLOCKLIST`: Pre-seeded clickbait/spam domains (`fool.com`, `zacks.com`, `investorplace.com`, `tipranks.com`, `benzinga.com/opinion`) and title regexes (`should you buy`, `jim cramer says`, etc.).

### 4.4 Data Adapters & Pipelines (`apps/backend/src/adapters/` & `pipelines/`)
- **Market Data (`adapters/market/yahoo.ts`, `finnhub.ts`, `index.ts`):**
  - Primary: Yahoo Finance v8 HTTP JSON API (no key needed) for live quotes, intraday/5Y OHLCV bars, and global macro symbols (`^GSPC`, `^IXIC`, `^DJI`, `^GSPTSE`, `^TNX`, `^VIX`, `GC=F`, `CL=F`, `DX-Y.NYB`, `BTC-USD`).
  - Backfill: `pipelines/market/backfill.ts` (CLI: `npm run backfill` / `npm run backfill:force`).
  - Anomaly detection: `pipelines/market/anomaly.ts` detects sudden intraday % moves / relative volume spikes against `app_settings` thresholds and broadcasts `anomaly` WS frames.
- **FX (`adapters/fx/bankOfCanada.ts`, `openEr.ts`, `yahooFx.ts`):**
  - Waterfall: Bank of Canada Valet API (official USD/CAD) → Open Exchange Rates free endpoint → Yahoo FX → last-known real cached SQLite rate.
- **Adaptive 3-Regime Scheduler (`pipelines/market/scheduler.ts`):**
  - `startMarketScheduler()` runs a lightweight supervisor heartbeat (`10s`), dynamically adjusting quote, FX, news, and smart-money polling intervals based on `getMarketStatus(now).session` (`open` vs `pre`/`after` vs `closed`) to keep laptop CPU/RAM tiny.
- **3-Stage Critical News Funnel (`pipelines/news/triage/`):**
  - Ingestion: `adapters/news/rss.ts` (Google News RSS + PR Newswire RSS, using ETag/Last-Modified caching in `feed_etag_cache`).
  - **Stage 1 (`preScorer.ts` + `dedup.ts`):** Zero-token local filter: checks `noise_blocklist`, matches `ENTITY_GRAPH` (executives, supply chain, products, regulatory) + user `watchlist` + `custom_watch_topics`, computes `localScore`, deduplicates clusters.
  - **Live Pending Pulse:** High-signal candidates immediately broadcast `triage_pending` over WebSocket so the UI shows an active spinner card.
  - **Stage 2 (`geminiTriage.ts` + `ai/quotaGovernor.ts`):** Calls `gemini-2.5-flash-lite` (strict JSON schema) for `severity` (`CRITICAL|HIGH|MEDIUM|LOW`), `catalystType`, `relevancyScore`, `impactDirection`, `surpriseFactor`, `whyItMatters`, `marketImpactHypothesis`. Broadcasts `triage_complete` over WebSocket (morphing the card live in the browser!).
  - **Stage 3 (`cooldown.ts`):** Applies dedup cooldowns + owner's `discordAlertProfile` / category toggles / Quiet Hours before dispatching Discord embeds.
- **Smart Money (`adapters/sec/edgar.ts`, `rateLimiter.ts`, `pipelines/smart-money/`):**
  - Fetches real public SEC Form 8-K material filings, Form 4 insider trades (detects **cluster buys** in `notable.ts`), and lazy on-demand 13F institutional holdings (24h SQLite cache). Rate-limited strictly to comply with SEC EDGAR guidelines.
- **Gemini Quota Governor & Chat (`apps/backend/src/ai/`):**
  - `quotaGovernor.ts`: Tracks daily usage by Pacific Time (`America/Los_Angeles`) date in `gemini_quota_usage` + sliding 60s RPM window. Protects the 70% Triage budget by pausing Chat (`chatPausedForTriageProtection`) if free-tier headroom runs low.
  - `service.ts` + `tools.ts` + `prompt.ts`: Context-aware Research AI streaming over SSE (`POST /api/chat/stream`) with tool-calling into live Meridian quotes, news, portfolio, and SEC filings.

### 4.5 Complete Backend REST API Reference
Base URL: same-origin in production (`http://10.0.0.180:4100`).

| Router File | Mount | Endpoints |
|---|---|---|
| `app.ts` | `/` | `GET /api/health` *(returns `ok`, `version`, `buildSha`, `releasedAt`, `uptimeSec`, `db`, `cache`, `wsClients`, `marketStatus`)*, `GET /api/stream` *(SSE fallback)* |
| `routes/server.ts` | `/api/server` | `GET /health` *(full `ServerHealthMetrics` incl. `appVersion`, `buildSha`, RSS RAM, SQLite size, feed freshness, quota)*, `GET /quota`, `POST /backup` *(atomic `VACUUM INTO`)* |
| `routes/market.ts` | `/api/market` | `GET /status`, `GET /fx`, `GET /tickers`, `GET /tickers/:symbol`, `GET /tickers/:symbol/history?range=...`, `GET /compare?symbols=...&range=...`, `GET /overview`, `GET /earnings` |
| `routes/macro.ts` | `/api/macro` | `GET /` *(global macro pulse + live USD/CAD FX)* |
| `routes/calendar.ts` | `/api/calendar` | `GET /` *(upcoming earnings & macro countdown events)* |
| `routes/news.ts` | `/api` | `GET /news`, `GET /news/counts`, `GET /news/sentiment/:symbol`, `GET /sentiment/:symbol`, `GET /news/:id` |
| `routes/triage.ts` | `/api/triage` | `GET /feed`, `POST /:id/feedback` *(helpful / noise — trains `noise_blocklist`!)*, `POST /test-discord` |
| `routes/smartMoney.ts` | `/api/smart-money` | `GET /tickers/:symbol`, `GET /8k`, `GET /funds`, `GET /funds/:fundId`, `GET /insiders`, `GET /alerts` |
| `routes/chat.ts` | `/api/chat` | `POST /stream` *(SSE token/tool/citation stream)*, `POST /suggestions` |
| `routes/search.ts` | `/api/search` | `GET /?q=...` *(tickers, executives, funds, custom watch topics)* |
| `routes/owner.ts` | `/api` | `GET /unlock/status`, `POST /unlock`, `POST /unlock/logout`, `GET /settings`, `PUT /settings`, `GET /watchlist`, `PUT /watchlist`, `POST /watchlist/add-custom`, `DELETE /watchlist/:symbol`, `GET /portfolio`, `PUT /portfolio/:symbol`, `DELETE /portfolio/:symbol`, `GET /topics`, `POST /topics`, `DELETE /topics/:id`, `GET /noise-blocklist`, `POST /noise-blocklist`, `DELETE /noise-blocklist/:id`, `GET /alerts`, `POST /alerts`, `DELETE /alerts/:id`, `POST /alerts/events/:id/read` *(read `owner.ts` to confirm exact tail routes)* |

### 4.6 Realtime WebSocket (`/ws`) & Event Bus (`apps/backend/src/realtime/hub.ts`)
Server pushes typed `WsServerMessage` frames (`packages/shared/src/types/ws.ts`):
`quote`, `fx`, `macro`, `news`, `triage_pending`, `triage_complete`, `anomaly`, `alert`, `state_sync` (`domain: 'watchlist' | 'portfolio' | 'settings' | 'topics' | 'calendar' | 'noise_blocklist'`), `quota_update`, `market_status`, `server_health`, `heartbeat`.
Client sends `WsClientMessage`: `subscribe`, `unsubscribe`, `ping`.
When Discord commands or REST mutations modify owner state, `ownerStateService.ts` emits `state_sync` so open browser tabs refresh immediately.

### 4.7 Optional 2-Way Discord Sentinel Bot (`apps/backend/src/discord/`)
- `bot.ts`: Initializes `discord.js` v14 client only if `DISCORD_BOT_TOKEN` is set; gracefully logs disabled notice otherwise.
- `commands.ts`: Slash commands (`/quote`, `/why`, `/portfolio`, `/watchlist`, `/alerts`, `/health`, etc.).
- `embeds.ts`: Rich Discord embeds with dual USD/CAD pricing, portfolio exposure, and 4 interactive buttons.
- `interactions.ts`: Handles button clicks (e.g., Mark Noise → adds to SQLite `noise_blocklist` + broadcasts `state_sync` to web UI).
- `chartRenderer.ts`: Server-side SVG → PNG chart rasterization using `@resvg/resvg-js`.
- `watchdog.ts`: Monitors Discord connection & backend health.

---

## 5. Frontend Deep Dive (`apps/web`)

### 5.1 Flat 2D Pill UI Design System (IMPORTANT!)
- **Liquid Glass is GONE:** `apps/web/src/engine/liquidGlass/` was completely deleted. Do **NOT** reintroduce `backdrop-filter` / `backdrop-blur`, specular rim/sheen overlays, JS spring physics (`useLiquidSpring`), DOM-measured sliding droplets (`useDropletMorph`), or `AmbientMistCanvas`.
- **Tokens (`apps/web/src/styles/tokens.css` & `apps/web/index.html`):**
  - Clean solid 2D Light theme (`[data-theme='daylight']` / `.light`: `#f1f5f9` canvas, `#ffffff` surface, `#cbd5e1` border, `#0f172a` text, `#2563eb` accent) and Soft Dark theme (`[data-theme='twilight']` / `.dark`: `#141923` canvas, `#1c2331` surface, `#2d3748` border, `#e2e8f0` text, `#3b82f6` accent).
  - Legacy `--glass-*` CSS variable names are kept purely as aliases to solid flat `--bg-*` / `--border-*` tokens so older utility references never break.
  - Inline `<script>` in `apps/web/index.html` applies saved `meridian:theme` before React mounts to prevent light/dark flash on reload.
- **Flat 2D Primitives (`apps/web/src/components/glass/*`):**
  Component names were kept for import compatibility, but every component is a **lightweight, flat 2D pill primitive** with zero blur/physics:
  - `GlassVessel.tsx`: Flat 2D card (`rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]`) with optional `readingWell` (`data-testid="calm-reading-well"`).
  - `GlassButton.tsx`: Flat 2D pill button (`rounded-full`) with instant CSS hover/active feedback.
  - `GlassSegmentedPill.tsx`: Flat 2D pill tab group (`role="tablist"` / `role="tab"`, Arrow key navigation). Active tab directly uses `bg-[var(--accent)] text-[var(--accent-fg)] font-semibold` (no sliding droplet DOM measurement).
  - `GlassPillDock.tsx`: Responsive sticky desktop top pill bar (`justify-start lg:justify-center`, compact padding at `md`/`lg` so zero overlap at `1024px–1440px+`) + fixed mobile bottom safe-area thumb pill bar.
  - `GlassOrb.tsx`: Flat 2D circular pill with optional SVG radial progress arc and loading spinner (`lg-orbital-spin`). Uses `text-[9px]` when `diameter <= 36` so `100%` fits cleanly inside the ring.
  - `GlassSheet.tsx`: Flat 2D modal/drawer over solid semi-transparent scrim (`bg-[var(--glass-scrim)]`, zero blur), Escape/backdrop close.
  - `GlassBadge.tsx`: Flat 2D semantic pill badges (`severity`, `impact`, `relevancy`, `surprise`, `provenance`, `entity`).
  - `BubbleMarketMap.tsx`: Deterministic circle-packing solver (`computePackedBubbles`, zero D3, zero overlap) rendering flat 2D circles with `All` / `Watchlist` / `Sector` modes and hover inspection pill (no neighbor-repulsion jitter, no blur).

### 5.2 Frontend Routes (`apps/web/src/App.tsx`)
| Route | Page Component | Key Features |
|---|---|---|
| `/` | `MarketOverviewPage.tsx` | Global Macro & Cross-Asset Pulse (with live USD/CAD FX), Live AI Critical Triage Radar, Personal Portfolio & Exposure summary, `BubbleMarketMap` ("Market Cap Bubble Map"), Upcoming Earnings & Macro Countdown Orbs, Tracked Equities table with Universe filter (`Focused` / `Watchlist` / `All`). |
| `/stock/:symbol` | `StockDetailPage.tsx` | Hero dual-currency price + 52W bounds, `HistoricalChart` (`1D`, `5D`, `1M`, `6M`, `YTD`, `1Y`, `5Y`, `MAX`, Line/Candlestick, SMA 50/200, Drawdowns, deduplicated Catalyst markers, Compare symbols), `PositionCalculator` (Shares/Amount + USD/CAD), Entity Graph watch, tabs (`Overview`, `News`, `SEC 8-K`, `Smart Money`). |
| `/news` | `NewsPage.tsx` | Live AI Critical Triage Radar (`triage_pending` spinner → `triage_complete` live morphing), severity & catalyst pill filters, raw verified RSS feed, Helpful / Noise feedback buttons that train `noise_blocklist`. |
| `/portfolio` | `PortfolioPage.tsx` | Local SQLite holdings manager, live client-side dual USD/CAD P&L recalculation via `computePortfolioSummary`, Add/Edit position sheet (`GlassSheet`). |
| `/smart-money` | `SmartMoneyPage.tsx` | Tabs: `SEC 8-K` material filings, `Insiders` (Form 4 with `clusterOnly` toggle), `13F Funds` directory. |
| `/funds/:fundId` & `/smart-money/funds/:fundId` | `FundProfilePage.tsx` | Individual 13F institutional fund holdings table & `FundPortfolioChart`. |
| `/watchlist` | `WatchlistAlertsPage.tsx` | Drag-and-drop (`@dnd-kit`) sortable watchlist, add custom US/TSX tickers, per-stock Discord sensitivity pills (`Siren` / `Normal` / `Silent`), custom Watch Topics, price/catalyst alert rules & unread event inbox. |
| `/settings` | `SettingsPage.tsx` | Live `v{APP_VERSION}` badge (`data-testid="app-version-badge"`), Light/Dark/System theme cards, Reduce motion toggle, Dual Currency & Chart Preferences, Discord Sentinel Profile & Category toggles + Quiet Hours + Test Alert, Noise Blocklist manager, Ubuntu Server Health & Gemini Quota orbs + Hot SQLite Backup, PWA Install guide, Backend URL override & offline cache clear. |

### 5.3 Frontend State & Hooks Architecture (CRITICAL FOR BUG TRACING!)
- **`apps/web/src/hooks/useTheme.ts`** *(Single Source of Truth for ALL App & Discord Settings)*:
  - Module-level external store subscribed via `useSyncExternalStore`, persisted to `localStorage` (`meridian:theme`, `meridian:primaryCurrency`, `meridian:appSettings`) and synced with `/api/settings`.
  - **CRITICAL DESIGN:**
    - `useTheme()` **MUST return a `useMemo`-wrapped object** so consumer hooks never re-trigger `useEffect` on every render.
    - `updateSettings(patch)` sends **ONLY the minimal `patch`** (not the full stale settings object) via `PUT /api/settings`, updates local state optimistically, and records `lastLocalMutationAt` to ignore stale in-flight `GET /api/settings` responses for 3 seconds (preventing toggle snap-backs!).
    - `SettingsPage.tsx` MUST NOT duplicate settings into local `useState` — all toggles go directly through `useTheme().updateSettings(patch)`.
    - Keeps `<meta name="theme-color">` at `#EDF2F7` (daylight) / `#191F2B` (twilight) (asserted by `core.test.tsx`).
- **`apps/web/src/hooks/useOwnerSettings.ts`**:
  - Destructures stable `{ settings, syncFromServer, updateSettings }` from `useTheme()` (NEVER put the whole `themeHook` object into `useCallback`/`useEffect` deps or it causes infinite re-fetch loops!).
- **`apps/web/src/hooks/useLiveQuotes.ts`**:
  - Singleton external store (`useSyncExternalStore`) managing live `quotesBySymbol`, `fx`, `macroQuotes`, `marketStatus`, `quotaStatus`, `serverHealthSummary`, `liveTriageItems`, `flashBySymbol`, `pendingNewsCount`.
  - Auto-connects WebSocket (`/ws`) with exponential backoff, falling back to SSE (`/api/stream`) and HTTP polling if WS drops.
  - Exposes pub-sub listeners: `onRealtimeAlert`, `onRealtimeNews`, `onRealtimeTriage`, `onRealtimeAnomaly`, `onRealtimeStateSync`, `onRealtimeQuota`.
- **`apps/web/src/lib/api.ts`**:
  - Typed HTTP client (`apiGet`, `apiPost`, `apiPut`, `apiDelete`, `streamChat`) with offline `localStorage` fallback caching (`clearApiCache()`) and optional custom backend URL override (`getApiBaseUrlOverride()`).
- **`apps/web/src/lib/contextBus.tsx`**:
  - Tracks current screen context (`route`, `activeSymbol`, `chartRange`, `quote`, `portfolioSummary`, `quotaRemaining`) and feeds it into `ChatWidget.tsx` so the Research AI always knows what the user is looking at, plus handles citation deep-link navigation.
- **PWA Service Worker (`vite-plugin-pwa`, `apps/web/vite.config.ts`):**
  - Generates `dist/sw.js` precaching built assets. **Bug-tracing note:** After deploying a new frontend build, an already-open browser tab may briefly serve cached assets from the old Service Worker until reloaded once.

---

## 6. CI/CD Pipeline & Automatic Semantic Versioning

### 6.1 Automatic Semantic Versioning (`scripts/auto-version.mjs`)
Every push to `master`/`main` automatically calculates and bumps the version across:
- `package.json`
- `packages/shared/package.json`
- `apps/backend/package.json`
- `apps/web/package.json`
- `packages/shared/src/version.ts`

**Classification Rules (`classifyBumpLevel()` — tested in `packages/shared/src/__tests__/autoVersion.test.ts`):**
1. **`major` (`X.0.0`)**:
   - Any commit since last `v*` tag has `BREAKING CHANGE`, `BREAKING-CHANGE`, `!:`, or `[major]`, **OR**
   - Massive architectural overhaul (`>= 40` files changed AND `>= 2000` lines changed, excluding `package-lock.json`).
2. **`minor` (`0.X.0`)**:
   - Any commit starts with `feat:` / `feat(...):` or contains `[minor]`, **OR**
   - New files added under `apps/web/src/pages/`, `apps/backend/src/(routes|pipelines|discord)/`, or `packages/shared/src/`, **OR**
   - Substantial update (`>= 10` files changed OR `>= 350` lines changed).
3. **`patch` (`0.0.X`)**:
   - Everything else (bug fixes, styling/UI tweaks, refactors, CI/docs/tests).

Supports CLI flags: `--dry-run`, `--level <major|minor|patch>`, `--set <x.y.z>`, `--github-output`.

### 6.2 GitHub Actions 3-Stage Pipeline (`.github/workflows/ci.yml`)
Triggers on `push` to `master`/`main`, `pull_request`, and manual `workflow_dispatch` (with optional `bump_level` override and `skip_deploy` toggle).
Uses `concurrency: group: meridian-${{ github.ref }}` (`cancel-in-progress: false` on `master` so deploys serialize cleanly).
Skips commits containing `[skip ci]` or starting with `chore(release):` to prevent infinite release loops!

1. **Job 1 — `ci` (`ubuntu-latest`, Node 24):**
   - Bypasses `npm/cli#4828` (Windows-generated lockfile omitting Linux optional native binaries like `@rollup/rollup-linux-x64-gnu` & `@resvg/resvg-js-linux-x64-gnu`) by running:
     `rm -f package-lock.json && npm install --no-package-lock --include=dev --no-audit --no-fund`
   - Runs: `npm run build -w @meridian/shared` → `npm run typecheck` → `npm run build` → `npm run test` → `npm run smoke`.
2. **Job 2 — `release` (`ubuntu-latest`, `needs: ci`, `permissions: contents: write`):**
   - Full checkout (`fetch-depth: 0`), runs `node scripts/auto-version.mjs --github-output`.
   - Commits the 5 version files as `github-actions[bot]` with `chore(release): vX.Y.Z (<bump>) [skip ci]`, tags `vX.Y.Z`, pushes branch + tag, and creates a GitHub Release via `gh release create`.
3. **Job 3 — `deploy` (`runs-on: [self-hosted, meridian-laptop]`, `needs: [ci, release]`):**
   - Runs on `labserver` with `PATH="$HOME/.local/node/bin:/usr/local/bin:/usr/bin:/bin:$PATH"`.
   - `cd ~/meridian` → `git fetch origin master --tags` → `git checkout master` → `git reset --hard origin/master` (pulls the newly version-bumped commit!).
   - Executes `./ops/deploy-ubuntu.sh --no-pull` (atomic SQLite backup → Linux dep install + `git checkout -- package-lock.json` → builds shared/backend/web → installs/restarts `meridian.service` → probes `http://0.0.0.0:4100/api/health`).
   - Verifies live `/api/health` JSON and writes it to `$GITHUB_STEP_SUMMARY`.

### 6.3 Developer Git Workflow on Windows
Because GitHub Actions pushes a `chore(release): vX.Y.Z [skip ci]` commit back to `origin/master` after every push:
- **ALWAYS run `git pull --ff-only origin master` before committing/pushing new work** from Windows so local history stays fast-forward aligned with the latest auto-bumped version.

---

## 7. Production Home Server (`labserver`) Operations Guide

### 7.1 Server Identity & Specs
- **Hostname:** `labserver` (Ubuntu Linux `6.8.x` `x86_64`)
- **Resources:** 7.7 GB RAM (~6.9 GB available), 8 GB swap, 137 GB root disk (~122 GB free)
- **LAN IP:** `10.0.0.180` (`wlp2s0`, home subnet `10.0.0.0/24`)
- **Coexisting Services on `labserver`:** `pihole-FTL` (ports `53`, `80`, `443`), `dockerd` (`~/projects/*`), `smbd`/`nmbd` (`139`, `445`), SSH on port `4422`. **Never touch ports 53/80/443/4422 or `~/projects/*`!**

### 7.2 How to Contact `labserver` from Windows
- **SSH Config (`~/.ssh/config` on Windows):**
  ```sshconfig
  Host lab
      HostName 10.0.0.180
      User hyder
      Port 4422
  ```
- **Passwordless SSH Key Auth:** Windows `~/.ssh/id_ed25519.pub` is already installed in `hyder@10.0.0.180:~/.ssh/authorized_keys`. You can run non-interactive commands immediately via `ssh -o BatchMode=yes lab "..."`.
- **CRITICAL WINDOWS POWERSHELL SSH TIP:**
  Windows PowerShell 5.1 mangles inner double-quotes and sends `\r\n` (CRLF) in heredocs! For any multi-line or quoted bash script sent over SSH from Windows, **ALWAYS base64-encode LF-normalized UTF-8**:
  ```powershell
  $s = @'
  # bash commands here
  '@ -replace "`r`n", "`n"
  $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($s))
  ssh -o BatchMode=yes lab "echo $b64 | base64 -d | bash"
  ```
- **Sudo on `labserver`:** General `sudo` requires `hyder`'s password (interactive `ssh -t lab "sudo ..."`). However, `/etc/sudoers.d/meridian-deploy` grants **scoped passwordless sudo** strictly for:
  - `/usr/bin/install -m 0644 * /etc/systemd/system/meridian.service`
  - `/usr/bin/systemctl` (and `/bin/systemctl`) `daemon-reload`, `enable meridian.service`, `restart meridian.service`

### 7.3 Key Paths & Runtimes on `labserver`
- **Node.js 22 LTS:** `/home/hyder/.local/node/bin/node` (`v22.14.0`) & `npm` (`10.9.2`). **IMPORTANT:** `node` is NOT in `/usr/bin`! Non-interactive SSH shells must prepend `export PATH="$HOME/.local/node/bin:$PATH"`.
- **Meridian Repo:** `/home/hyder/meridian` (cloned via SSH `git@github.com:sarcaxtic12/zeeshan-project.git` using read-only deploy key `~/.ssh/meridian_deploy_ed25519` configured in `~/.ssh/config`).
- **Production `.env`:** `/home/hyder/meridian/.env` (`chmod 600`, `HOST=0.0.0.0`, `PORT=4100`, `NODE_ENV=production`, `SERVE_STATIC_WEB=true`, `SQLITE_PATH=./data/meridian.db`, plus `SEC_EDGAR_USER_AGENT` / Gemini vars).
- **SQLite Database & Backups:** `/home/hyder/meridian/data/meridian.db` and `/home/hyder/meridian/data/backups/meridian-deploy-*.db` (auto-pruned to newest 7 backups by `deploy-ubuntu.sh`).
- **GitHub Actions Self-Hosted Runner:** `/home/hyder/actions-runner` (v2.338.2, name `labserver-meridian`, labels `self-hosted,Linux,X64,meridian-laptop`).

### 7.4 Systemd Services, Power-Loss Auto-Recovery & Networking
- **Meridian Service:** `/etc/systemd/system/meridian.service` — `enabled`, `WantedBy=multi-user.target`, `After=network-online.target`, `Restart=on-failure`, `RestartSec=5`, `MemoryHigh=300M`, `MemoryMax=350M`, `CPUQuota=40%`, `Nice=10`.
- **GitHub Runner Service:** `/etc/systemd/system/actions.runner.sarcaxtic12-zeeshan-project.labserver-meridian.service` — `enabled`, runs as `hyder` (~1.5 MB idle RAM).
- **Sudden Power Loss Behavior:** Once Ubuntu boots back up, **both** services auto-start without login, and SQLite WAL mode protects `./data/meridian.db` from corruption. *(Hardware note: automatic power-on after full battery drain depends on BIOS "Restore on AC Power Loss → Power On".)*
- **Home LAN Access (Windows & Android):**
  - URL: `http://10.0.0.180:4100`
  - Requires UFW LAN rule on `labserver`: `sudo ufw allow from 10.0.0.0/24 to any port 4100 proto tcp`
  - Android Chrome: open `http://10.0.0.180:4100` → `⋮` → **Add to Home screen**.
  - Optional future upgrades: DHCP static reservation for `10.0.0.180`, Pi-hole Local DNS (`meridian.home`), or Tailscale Serve (`tailscale serve --bg --https=8443 http://127.0.0.1:4100`) for encrypted off-network PWA access.

### 7.5 Quick Server Diagnostics & Operations Commands
```bash
# Check live health & version on labserver
curl -fsS http://127.0.0.1:4100/api/health

# Service status & live logs
systemctl status meridian.service --no-pager
journalctl -u meridian.service -n 80 --no-pager

# GitHub runner status
systemctl status actions.runner.sarcaxtic12-zeeshan-project.labserver-meridian.service --no-pager

# Manual in-place redeploy on labserver (without triggering GitHub)
cd ~/meridian && ./ops/deploy-ubuntu.sh
```

---

## 8. Bug-Tracing & Debugging Playbook

| Symptom | Most Likely Root Cause | Exact Files & Functions to Inspect |
|---|---|---|
| **A toggle/setting in UI glitches or snaps back after clicking** | Duplicate local `useState`, double-PUT race, or non-memoized hook dependency loop | `apps/web/src/hooks/useTheme.ts` (`updateSettings`, `lastLocalMutationAt`, `useMemo`), `apps/web/src/hooks/useOwnerSettings.ts`, `apps/web/src/pages/SettingsPage.tsx`, `apps/backend/src/routes/owner.ts` (`PUT /settings`) |
| **Desktop header items overlap or clip at 1024–1280px** | Unbounded flex slot or missing responsive hide classes | `apps/web/src/components/glass/GlassPillDock.tsx`, `apps/web/src/components/layout/AppShell.tsx` |
| **Browser still shows old UI/CSS after a successful deploy** | Vite PWA Service Worker (`dist/sw.js`) cached old `index.html`/assets on first visit | Hard reload (`Ctrl+Shift+R`) or unregister SW in DevTools → Application → Service Workers |
| **Windows/Android gets connection timeout on `http://10.0.0.180:4100`** | UFW firewall on `labserver` blocking port `4100`, or `HOST=127.0.0.1` instead of `0.0.0.0` | Check `ss -tln \| grep 4100`, `~/meridian/.env` (`HOST=0.0.0.0`), and `sudo ufw status` |
| **CI or `labserver` fails with `Cannot find module @rollup/rollup-linux-x64-gnu` (or `@resvg/resvg-js-*`)** | `npm/cli#4828` Windows-generated `package-lock.json` missing Linux optional deps | Ensure `.github/workflows/ci.yml` and `ops/deploy-ubuntu.sh` run `rm -f package-lock.json && npm install --no-package-lock --include=dev` |
| **Quotes, charts, or FX show `—` or `Cached`** | Upstream Yahoo v8 or Bank of Canada timeout/rate-limit (zero fake data fallback by design) | `apps/backend/src/adapters/market/yahoo.ts`, `apps/backend/src/adapters/fx/bankOfCanada.ts`, `apps/backend/src/pipelines/market/service.ts`, `GET /api/server/health` (`feeds`) |
| **AI Chat or Stage-2 News Triage not analyzing** | `GEMINI_API_KEY` missing in `.env`, or daily free-tier quota reached / 70-30 triage guard active | `apps/backend/src/ai/quotaGovernor.ts`, `apps/backend/src/ai/gemini.ts`, `GET /api/server/quota` |
| **Discord alerts not sending** | `DISCORD_BOT_TOKEN` blank (disabled by design), Quiet Hours active, or category/profile filtered | `apps/backend/src/discord/bot.ts`, `apps/backend/src/pipelines/news/triage/cooldown.ts`, `SettingsPage.tsx` |
| **`git push` rejected (`non-fast-forward`) from Windows** | GitHub Actions pushed a `chore(release): vX.Y.Z` commit to `origin/master` | Run `git pull --rebase origin master` (or `git pull --ff-only origin master`) then push |
| **PowerShell command fails on `&&` or `\|\|`** | Windows PowerShell 5.1 does not support `&&`/`\|\|` operators | Use `; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }` |

---

## 9. Local Development, Testing & Verification Commands

**Windows PowerShell 5.1 (workspace root `d:\Documents\Projects\zeeshan project`):**
```powershell
# Always pull latest auto-bumped release commit first
git pull --ff-only origin master

# Build shared contracts first, then typecheck, build, and run all 92 tests
npm run build -w @meridian/shared
npm run typecheck
npm run build
npm run test

# Run E2E smoke test
npm run smoke

# Preview what next automatic version bump would be (no file writes)
node scripts/auto-version.mjs --dry-run

# Run local dev server (hot-reload backend + Vite web)
npm run dev

# Or run single-process production mode locally
npm run start:server
```

**Test Suites (92 total passing as of `v0.2.1`):**
- `@meridian/shared` (20 tests): `financial.test.ts` (16), `autoVersion.test.ts` (4)
- `@meridian/backend` (43 tests): `market.test.ts` (8), `news.test.ts` (15), `smartMoney.test.ts` (9), `chat.test.ts` (4), `v2Core.test.ts` (7)
- `@meridian/web` (29 tests): `core.test.tsx` (13), `charts.test.tsx` (10), `chat.test.tsx` (3), `liquidGlass.test.tsx` (3 — tests flat 2D pill primitives & asserts zero blur/droplet/specular classes)

---

## 10. GitHub CLI Quick Checks (Windows `gh` already authenticated as `sarcaxtic12`)

```powershell
gh run list -R sarcaxtic12/zeeshan-project --limit 5
gh release list -R sarcaxtic12/zeeshan-project --limit 5
gh api repos/sarcaxtic12/zeeshan-project/actions/runners --jq '.runners[] | {name, status, labels: [.labels[].name]}'
```

---

## 11. Living Change Log (Every AI MUST Append Here on Every Change)

- **`2026-11-28` (`v0.2.2`):**
  - Updated `apps/backend/src/app.ts`: allowed RFC-1918 private LAN IPs (`10.x.x.x`, `192.168.x.x`, `172.16-31.x.x`) and `.local`/`.lan`/`.home` origins in `isOriginAllowed()`, and disabled `hsts` and `crossOriginOpenerPolicy` in `helmet()` so mobile browsers accessing `http://10.0.0.180:4100` over home LAN are never forced onto HTTPS or blocked by CORS on `PUT`/`POST` mutations.
  - Hardened `.github/workflows/ci.yml` and `scripts/auto-version.mjs` against rapid back-to-back pushes: release job now verifies `HEAD == origin/<branch>` before committing and pushes branch commit BEFORE creating/pushing the git tag (preventing orphaned tags on non-fast-forward rejections); `auto-version.mjs` excludes `*.md` docs from code diff line counts and always bumps strictly above the highest existing `v*` tag.
- **`2026-11-28` (`v0.2.1`):**
  - Deleted entire `apps/web/src/engine/liquidGlass/` (11 files) and converted all UI tokens, primitives (`components/glass/*`), charts (`HistoricalChart.tsx`), and all 8 pages to a fast, flat 2D pill-shaped UI with zero `backdrop-filter`, zero JS springs, and zero sliding droplets.
  - Fixed `SettingsPage.tsx` duplicate state & double-PUT races, memoized `useTheme.ts` with minimal `PUT /api/settings` patches, fixed `useOwnerSettings.ts` re-fetch loop, and fixed desktop top header spacing/overlap (`1024px–1440px`) + `gemini-quota-orb` sizing (`34px`).
  - Added automatic semantic versioning (`scripts/auto-version.mjs`, `packages/shared/src/version.ts`, `autoVersion.test.ts`), exposed `version`/`buildSha`/`releasedAt` on `/api/health` and `/api/server/health`, and added live version badge to `SettingsPage.tsx`.
  - Replaced local stubbed `discord.js` & `@resvg/resvg-js` packages with real npm packages (`discord.js@^14.21.0`, `@resvg/resvg-js@2.6.2`) and added Linux `npm/cli#4828` workaround in `.github/workflows/ci.yml` and `ops/deploy-ubuntu.sh`.
  - Provisioned `labserver` (`hyder@10.0.0.180:4422`): installed Node `v22.14.0` in `~/.local/node`, registered read-only GitHub deploy key, cloned to `~/meridian`, configured production `.env` (`HOST=0.0.0.0`, `PORT=4100`), installed & started GitHub Actions self-hosted runner (`v2.338.2`, `labserver-meridian`) + scoped `/etc/sudoers.d/meridian-deploy`, and verified first end-to-end CI → Auto-Version (`v0.2.1`) → Live Laptop Deploy.
  - Created this living `AI_PROJECT_HANDBOOK.md`.

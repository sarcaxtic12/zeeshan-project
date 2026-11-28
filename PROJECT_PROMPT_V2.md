> [!WARNING] Partially outdated: the Liquid Glass engine (blur, springs, droplets, `engine/liquidGlass/`) described here was removed in `v0.2.1`. The UI is flat 2D pills. See `AI_PROJECT_HANDBOOK.md` §0.2 and §5.1 for the authoritative state.

# MERIDIAN V2 — Personal Market Intelligence Server, Dynamic Critical-News Discord Sentinel & Liquid Glass Web App

> **Master Architectural Specification, Complete Codebase Context Guide & Implementation Blueprint**
>
> **Target Audience:** An autonomous AI software engineer / designer taking over the existing `Meridian` repository (`d:\Documents\Projects\zeeshan project`, baseline commit `5c75442`) to execute the V2 transformation end-to-end.
>
> **Core Mission:** Transform Meridian from a generic multi-user dark trading dashboard (with enterprise cloud bloat and several faked paid-API placeholders) into a **\$0/month, single-owner, Sentinel-first personal market intelligence server + calm mobile PWA** running 24/7 on a **repurposed broken Ubuntu laptop (coexisting politely alongside another existing project)**, featuring:
> 1. **Focused Universe (Top 12 Bellwethers + Unlimited Custom Tickers):** Preloads the Top 12 mega-cap bellwethers (`NVDA`, `AAPL`, `MSFT`, `AMZN`, `GOOGL`, `META`, `TSLA`, `AVGO`, `BRK-B`, `JPM`, `LLY`, `AMD`) **plus** any custom ticker the owner adds to their Watchlist or Portfolio — including **Canadian TSX stocks/ETFs** (`XEQT.TO`, `VFV.TO`, `SHOP.TO`, `RY.TO`) and US ETFs (`SPY`, `QQQ`). No wasted polling on 100 unused stocks.
> 2. **100% Real, \$0 Free Data (Strict Zero-Fake-Data Policy):** Zero fabricated headlines, analyst targets, social percentages, volatility projections, or placeholder filings.
> 3. **Dynamic, Event-Driven Critical News & Live AI Analysis Pulse → Two-Way Discord Bot:** Powered exclusively by the **Google Gemini API Free Tier** — catches breaking catalysts (e.g., *"Jensen Huang executive scandal/affairs affecting NVDA"*, SEC 8-K material filings, supply-chain shocks, sudden intraday anomalies) dynamically 24/7. Prioritizes the owner's tracked tickers/portfolio first; when the user is viewing the live News Radar, newly arrived stories appear immediately with a **circular Liquid Glass AI-analyzing spinner** that morphs smoothly into scored intelligence badges (Severity, Impact, Relevancy %, Surprise Factor, Time Horizon, Corroboration) the moment Gemini finishes. Full customizable alert sensitivity (from *Critical Siren Only* to *High-Signal* to *Broad Pulse*, plus per-stock overrides).
> 4. **Zero Account System & Ubuntu Coexistence Architecture:** Single-file `node:sqlite` WAL database, single Node.js process (`<= 250 MB` RAM, `systemd` resource-capped at `MemoryMax=350M` / `CPUQuota=40%` / `Nice=10` so it never starves the other Ubuntu project), private **Tailscale HTTPS** (`tailscale serve`) for zero-login mobile Home Screen PWA access.
> 5. **Calm & Luminous Editorial "Liquid Glass" UI:** Built on a **custom native Liquid Glass mini-engine** (real damped spring physics, optical SVG refraction/specular rim lensing, liquid droplet pill morphing, adaptive contrast, GPU quality tiering) with **organic circular / bubble / capsule geometry** in a serene **Light-First "Daylight Mist"** aesthetic + soft **Twilight Slate** dark toggle (Apple iOS 26 / Apple Weather / Wealthsimple calm editorial feel).

---

## TABLE OF CONTENTS

1. [Section 1 — Ground-Truth Audit of V1 Codebase & Complete File-by-File Context Guide](#section-1--ground-truth-audit-of-v1-codebase--complete-file-by-file-context-guide)
2. [Section 2 — Hard Constraints, Non-Negotiable Rules & Zero-Fake-Data Policy](#section-2--hard-constraints-non-negotiable-rules--zero-fake-data-policy)
3. [Section 3 — Broken-Laptop Home-Server Architecture & SQLite Database Specification](#section-3--broken-laptop-home-server-architecture--sqlite-database-specification)
4. [Section 4 — Dynamic Event-Driven Critical News Intelligence & $0 Gemini Free-Tier Pipeline](#section-4--dynamic-event-driven-critical-news-intelligence--0-gemini-free-tier-pipeline)
5. [Section 5 — Two-Way Discord Bot Sentinel Specification (`discord.js`)](#section-5--two-way-discord-bot-sentinel-specification-discordjs)
6. [Section 6 — $0 Investing.com-Grade Feature Set & High-Value Upgrades](#section-6--0-investingcom-grade-feature-set--high-value-upgrades)
7. [Section 7 — Custom Native "Liquid Glass" Mini-Engine & Organic Bubble UI Design System](#section-7--custom-native-liquid-glass-mini-engine--organic-bubble-ui-design-system)
8. [Section 8 — Complete V2 API, WebSocket, Shared Contract & Environment Specification](#section-8--complete-v2-api-websocket-shared-contract--environment-specification)
9. [Section 9 — Phased Implementation Roadmap, Verification Suite & Acceptance Criteria](#section-9--phased-implementation-roadmap-verification-suite--acceptance-criteria)

---

# Section 1 — Ground-Truth Audit of V1 Codebase & Complete File-by-File Context Guide

This section gives the implementing AI **complete ground-truth context** on what exists in the repository right now (baseline git commit `5c75442`, branch `master`), how all modules wire together, which parts are **genuinely real and free**, which parts are **secretly faked or broken**, and the exact disposition (**KEEP**, **REFACTOR**, **DELETE**, or **ADD**) for every file in the workspace.

## 1.1 Current Tech Stack & Workspace Layout (V1)

- **Monorepo:** npm workspaces (`package.json`) with Node `>=22.0.0` (uses Node 22 built-in `node:sqlite` `DatabaseSync` — zero C++ native addon build required on Windows/Linux!).
  - `packages/shared` (`@meridian/shared`): Shared TypeScript types, financial math (`financial.ts`), NYSE/NASDAQ ET market-hours calendar (`marketHours.ts`), static Top 100 S&P/Nasdaq tickers (`data/tickers.json`), and 12 notable institutional funds (`data/funds.json`).
  - `apps/backend` (`@meridian/backend`): Express 4 + `ws` WebSocket + SSE (`/api/stream`) + `node:sqlite` (plus unused 1,387-line PostgreSQL adapter & Redis adapter) + `@google/genai` Gemini AI server proxy + data adapters & schedulers.
  - `apps/web` (`@meridian/web`): React 18 + Vite 6 + Tailwind CSS 3 + TanStack Query 5 + TanStack Virtual + React Router 6 + `@dnd-kit` + `lucide-react` + `vite-plugin-pwa` (installable PWA; Capacitor/Android was already cleanly removed in V1).

## 1.2 Brutally Honest Audit: What Is Real vs. Faked vs. Bloat in V1

| Feature / Subsystem | Current Status in V1 | Ground-Truth Audit & Evidence | V2 Action |
|---|---|---|---|
| **Live Stock Quotes (USD)** | **REAL & FREE** (needs throttling fix) | `apps/backend/src/adapters/market/yahoo.ts` hits Yahoo Finance v8 Chart JSON (`query1.finance.yahoo.com/v8/finance/chart/{SYM}`). **Bug/Risk:** `scheduler.ts` fires **101 individual requests every 60 seconds (~6,060 req/hr)** from a home IP, risking Yahoo 429 IP bans and laptop CPU wakeups overnight/weekends. | **REFACTOR** to adaptive tiered polling (Watchlist + Portfolio fast tier; Top 100 staggered every 3–5 min; overnight/weekend sleep; optional free Finnhub WebSocket for 50 live tickers). |
| **Live USD/CAD Exchange Rate** | **REAL & FREE** | `apps/backend/src/adapters/fx/index.ts` chains **Bank of Canada Valet API (`FXUSDCAD`)** → Open ER-API → Yahoo `USDCAD=X`. Fast, official, $0. | **KEEP** (already great). |
| **5-Year Historical OHLCV Charts** | **REAL ADAPTER, CORRUPTED LOCAL DB** | `yahoo.ts` `fetchDailyHistory` is 100% real & free. **CRITICAL BUG in V1:** The existing `data/meridian.db` was seeded offline with **synthetic Geometric Brownian Motion (GBM) bars** from `adapters/market/fallback.ts`. Because `backfill.ts:43-49` skips any ticker with `>=1250` bars `<=5` days old, the DB still serves fake chart history (e.g., `AAPL` live quote `$343` vs. fake chart close `$228`). | **REFACTOR & FIX:** Delete synthetic chart generator for production, force real Yahoo 5Y backfill (`--force`), track `data_source` column (`yahoo` vs never synthetic), and auto-heal price divergence. |
| **RSS Financial News** | **REAL BUT CONTAMINATED BY FAKE FALLBACK** | `apps/backend/src/adapters/news/rss.ts` parses 6 real feeds (`CNBC`, `CNBC Markets`, `Yahoo Finance`, `MarketWatch`, `SEC EDGAR 8-K Atom`, `GlobeNewswire`) using `fast-xml-parser`. **CRITICAL BUG:** `adapters/news/index.ts:45` sets `supplementWithFallback = true` by default, silently mixing **fake hardcoded fallback articles** into live feeds! Also lacks `ETag`/`If-Modified-Since` conditional GETs and lacks executive/ticker **Google News RSS** + **Yahoo per-ticker RSS**, so it would completely miss stories like *"Jensen Huang affair/scandal"* unless CNBC happened to run it. | **MAJOR UPGRADE:** Disable fake fallback permanently. Add conditional GETs (`304 Not Modified`), per-ticker & per-executive **Google News RSS**, **Yahoo per-ticker RSS**, **PR Newswire**, decoded **SEC 8-K Item codes**, **Price/Volume Anomaly trigger**, and the **3-Stage Critical News → Gemini → Discord** pipeline. |
| **SEC Form 4 Insiders & 13F Institutions** | **PARTIALLY REAL (5% REAL, 95% FAKE!)** | `apps/backend/src/adapters/sec/edgar.ts` + `rateLimiter.ts` genuinely parse free `data.sec.gov` Form 4 XML and 13F-HR infotables (`<=8 req/s`). **HOWEVER**, `adapters/sec/index.ts:57-58` only fetches live EDGAR for **5 hardcoded tickers** (`NVDA, AAPL, MSFT, AMZN, META`) and **3 hardcoded funds** (`berkshire-hathaway, pershing-square, coatue`), filling the remaining 95 stocks & 9 funds with **100% fabricated fake trades/holdings** from `adapters/sec/fallback.ts`! | **REFACTOR:** Delete fake SEC fallback data completely. Fetch real SEC Form 4 + real-time 8-K for Watchlist/Portfolio + Top movers; fetch real 13F lazily on-demand (cached 24h in SQLite) whenever the user opens a stock or fund page. |
| **Gemini AI Chatbot** | **REAL & FREE (NEEDS QUOTA GUARD)** | `apps/backend/src/ai/{gemini,tools,prompt,service}.ts` implements real `@google/genai` streaming with 10 function-calling tools, screen context, and Google Search grounding toggle. Works on free `GEMINI_API_KEY`. **Missing:** No free-tier RPM/RPD quota budgeter — if background news triage + web chat share one free key, heavy chat or a news storm can exhaust daily RPD limits and trigger 429s. | **REFACTOR:** Add persistent `GeminiQuotaGovernor` (SQLite-backed RPM + RPD tracker reserving 70% for Critical News Triage, 30% for Chat/Discord `/why`), upgrade tools to expose Portfolio + Macro + Critical News Triage, and strip fake analyst/congress tools. |
| **Financial Math, Market Clock & SVG Charts** | **100% REAL** | `packages/shared/src/math/{financial,marketHours}.ts` and `apps/web/src/components/charts/HistoricalChart.tsx` compute true returns, CAGR, peak-to-trough drawdowns, SMA50/200, annualized volatility, and NYSE/NASDAQ holiday hours. | **KEEP & ELEVATE:** Add catalyst event bubble annotations on `HistoricalChart` and wrap in Liquid Glass vessels (keeping inner SVG plot razor-sharp). |
| **Wall Street Analyst Targets & Ratings** | **100% FAKE WITHOUT PAID API** | `apps/backend/src/pipelines/projections/analyst.ts` literally hardcodes 12 fictional analyst names (`Goldman Sachs — Toshiya Hari`, `Wedbush — Daniel Ives`, etc.) and invents price targets from a deterministic string hash whenever `FINNHUB_API_KEY` / `FMP_API_KEY` is missing! | **DELETE FAKE GENERATOR:** Never invent analyst targets. Only display analyst ratings if an optional free Finnhub `/stock/recommendation` call returns real data; otherwise omit the section cleanly. |
| **Congressional STOCK Act Trades** | **100% FAKE WITHOUT PAID API** | `apps/backend/src/adapters/sec/congress.ts` relies on paid `QUIVER_API_KEY`/`FMP_API_KEY` (legacy public S3 buckets are dead) and silently falls back to 100% fabricated trades. Even when real, 30–45 day disclosure lag makes it low utility for real-time tracking. | **DELETE COMPLETELY** (adapter, DB table, route, frontend table, search section, chat tool). |
| **Social Sentiment (Reddit / StockTwits)** | **95% FAKE IN PRACTICE** | `apps/backend/src/adapters/news/social.ts` hits unauthenticated StockTwits & Reddit `.json` endpoints that frequently return Cloudflare 403 / 429 on residential IPs, silently falling back to `buildFallbackSocialBreakdowns` (**100% fake hash-generated percentages**). | **DELETE FAKE FALLBACK:** Compute real News Sentiment from verified articles & Gemini triage; optionally ingest real Bluesky Jetstream WebSocket / Reddit RSS mentions *only* when live (if 0 live mentions, show "No live social feed" — never fake numbers). |
| **Short-Term Trajectory Cone** | **HEURISTIC GIMMICK** | `apps/backend/src/pipelines/projections/shortTerm.ts` extrapolates 1–5 day prices from momentum + lexicon sentiment (looks like a misleading "crystal ball"). `longTerm.ts` (Monte Carlo GBM historical volatility bands) is mathematically honest if clearly labeled as historical volatility distribution. | **DELETE `shortTerm.ts`** (replace with real **Catalyst Timeline** on the chart). Keep `longTerm.ts` as an opt-in **"Statistical Volatility Cone (GBM)"** toggle, never marketed as a forecast. |
| **Multi-User Accounts, JWT & `X-Client-Id`** | **UNNEEDED BLOAT** | `users` table, `scrypt` hashing, JWT signing, `/api/user/register`, `/api/user/login`, `/api/user/me`, `X-Client-Id` headers, and login/register forms in `SettingsPage.tsx`. Unnecessary friction for a personal broken-laptop home server. | **DELETE COMPLETELY.** Convert to single-owner local server state (`app_settings`, `watchlist`, `portfolio_positions`, `alert_rules`). Add optional simple `SERVER_ACCESS_TOKEN` gate *only* if user exposes the server publicly via Cloudflare Tunnel. |
| **PostgreSQL / TimescaleDB / Redis / Docker** | **ENTERPRISE BLOAT** | `storage/postgres.ts` (1,387 lines!), `db/schema.postgres.sql`, `pg`, `ioredis`, `RedisCache`, `docker-compose.yml`. Heavy RAM/disk overhead that kills an old broken laptop. | **DELETE COMPLETELY.** Standardize 100% on `node:sqlite` (WAL mode) + lightweight bounded in-process `MemoryCache`. |
| **Browser Web Push (VAPID)** | **FRAGILE / SUPERSEDED** | `web-push`, `push_subscriptions` table, `sw-push.js`. Unreliable on iOS Safari / Android background throttling and requires VAPID key setup. | **DELETE COMPLETELY.** Replaced by the **Discord Bot** (100% reliable native mobile push on iOS/Android, rich embeds, interactive buttons, slash commands, $0). |
| **UI Aesthetic (V1)** | **WRONG VIBE FOR USER** | V1 uses `#0B0C0E` obsidian carbon dark background, sharp `2px`/`4px` square borders, stark high-contrast terminal grid, and square treemap heatmap. User explicitly wants a **calm, human, professional, non-dark/non-contrasty Light-First aesthetic** with a **custom Liquid Glass mini-engine** and **circular/bubble/pill geometry**. | **FULL UI REDESIGN:** Build custom `apps/web/src/engine/liquidGlass/` mini-engine + `Daylight Mist` (default light) & `Twilight Slate` (soft dark) themes + `BubbleMarketMap` & circular/pill Liquid Glass components. |

---

## 1.3 Complete V1 Codebase Map & File-by-File Disposition Matrix

Every tracked file currently in `d:\Documents\Projects\zeeshan project` is cataloged below so the implementing AI knows the exact structure before touching a single line of code.

### Root Directory Files
| File Path | Current Role in V1 | V2 Disposition |
|---|---|---|
| `package.json` | Root workspace scripts (`dev`, `build`, `typecheck`, `test`, `backfill`, `quickstart`, `smoke`) | **REFACTOR** — add `start:server` (single-process prod server serving built PWA + API + Discord bot), `backup:db`, `backfill:force`. |
| `.env.example` | Lists 18 env vars including paid APIs (`FINNHUB`, `POLYGON`, `FMP`, `TWELVE_DATA`, `MARKETAUX`, `QUIVER`), Postgres, Redis, VAPID, JWT | **REFACTOR** — simplify drastically to $0-only vars (`GEMINI_API_KEY`, `DISCORD_BOT_TOKEN`, `DISCORD_GUILD_ID`, channel IDs, `DISCORD_OWNER_USER_ID`, `SEC_EDGAR_USER_AGENT`, `SQLITE_PATH`, optional free `FINNHUB_API_KEY`, optional `SERVER_ACCESS_TOKEN`). |
| `docker-compose.yml` | TimescaleDB + Redis Docker stack | **DELETE** — not used on broken-laptop single-process SQLite architecture. |
| `PROJECT_PROMPT.md` | Original V1 prompt | **KEEP (ARCHIVE)** — do not edit; V2 spec lives in `PROJECT_PROMPT_V2.md`. |
| `DESIGN_GUIDE.md` | V1 "Obsidian Carbon" dark terminal design system | **REFACTOR** — replace with V2 **Liquid Glass & Daylight Mist Design System** documentation. |
| `DECISIONS.md` | V1 architectural decision log | **UPDATE** — append V2 ADRs (Zero-Fake-Data Policy, Broken-Laptop SQLite-Only, 3-Stage Critical News Funnel, Discord Bot over Web Push, Liquid Glass Mini-Engine). |
| `README.md` | V1 setup guide | **REFACTOR** — rewrite with Broken-Laptop 24/7 Setup Guide (Windows + Linux lid-closed headless steps, Discord Bot token creation, Gemini free key, Tailscale/Cloudflare Tunnel phone PWA install). |
| `start-meridian.ps1` | Windows quick-launcher running `npm run dev` | **REFACTOR** — support `-Mode prod` (single-process `node apps/backend/dist/index.js` serving built PWA + API + Discord Bot) and `-Mode dev`. |
| `scripts/quickstart.mjs` | Interactive bootstrap & launch helper | **REFACTOR** — add Discord Bot connectivity check, Gemini key check, and `--force` real Yahoo backfill check. |
| `scripts/smoke.mjs` | 5-step smoke test (`typecheck`, `test`, `build`, live HTTP/WS check) | **REFACTOR** — add zero-fake-data check, single-process static PWA serving check, and critical-news triage dry-run check. |
| `.github/workflows/ci.yml` | GitHub Actions typecheck/test/build | **KEEP** — ensure it passes with V2 tests. |
| `tsconfig.base.json` | Shared TS compiler config | **KEEP**. |

### `packages/shared/` (`@meridian/shared`)
| File Path | Current Role in V1 | V2 Disposition |
|---|---|---|
| `data/tickers.json` | 100 S&P/Nasdaq companies + `^GSPC` benchmark (symbol, name, sector, industry, CIK, aliases, baselinePrice, marketCapBillions, etc.) | **KEEP & AUGMENT** — keep clean metadata, stop using `baselinePrice` for synthetic prices; add `macro-symbols.json` for free Investing.com macro strip (`^GSPC`, `^IXIC`, `^DJI`, `^GSPTSE`, `^TNX`, `^VIX`, `GC=F`, `CL=F`, `DX-Y.NYB`, `BTC-USD`). |
| `data/funds.json` | 12 institutional 13F funds with real SEC CIKs (`berkshire-hathaway`, `pershing-square`, `coatue`, etc.) | **KEEP** — used for lazy on-demand real SEC 13F lookups. |
| `data/entity-graph.json` *(NEW)* | — | **ADD** — maps C-suite executives (e.g., `Jensen Huang → NVDA`, `Tim Cook → AAPL`, `Satya Nadella → MSFT`, `Elon Musk → TSLA`, `Lisa Su → AMD`, `Mark Zuckerberg → META`, `Sundar Pichai → GOOGL`, `Andy Jassy → AMZN`, `Jamie Dimon → JPM`, etc.), key supply-chain nodes (`TSMC`, `ASML`, `CoWoS`, `Foxconn`, `HBM`, `SK Hynix`), products (`Blackwell`, `Hopper`, `iPhone`, `Azure`, `FSD`, `Ozempic`), and regulatory/macro phrases (`export controls`, `DOJ antitrust`, `FTC`, `FOMC`, `CPI`, `tariff`) to affected tickers + severity boosts. |
| `src/math/financial.ts` | Pure functions: returns, CAGR, max drawdown, SMA, volatility, dual USD/CAD conversion | **KEEP & EXPAND** — add portfolio P&L math (`unrealizedGainUsd`, `unrealizedGainCad`, `costBasis`, `dayChangeDollar`, `portfolioWeightPct`) and rolling z-score / relative-volume anomaly math. |
| `src/math/marketHours.ts` | NYSE/NASDAQ Eastern Time open/pre/after/closed + holiday schedule | **KEEP** — also drives broken-laptop adaptive scheduler sleep/wake tiers! |
| `src/types/market.ts` | `CompanyProfile`, `Quote`, `OhlcvBar`, `FxRate`, `MarketStatus`, etc. | **REFACTOR** — add `MacroQuote`, `DataProvenance` (`live` \| `cached` \| `unavailable`), `PriceAnomalyEvent`. |
| `src/types/news.ts` | `NewsArticle`, `NewsCluster`, `SentimentResponse`, `ImpactTag` | **REFACTOR** — add `CriticalSeverity` (`CRITICAL` \| `HIGH` \| `MEDIUM` \| `NOISE`), `TriageResult`, `CatalystType` (`executive_conduct` \| `sec_8k_material` \| `earnings_shock` \| `regulatory_legal` \| `supply_chain` \| `ma_deal` \| `macro_shock` \| `price_anomaly` \| `product_launch`), `NewsTriageRecord`. |
| `src/types/smartMoney.ts` | `InstitutionalHolding`, `InsiderTrade`, `CongressTrade`, `FundProfile` | **REFACTOR** — remove `CongressTrade`; add `Sec8kFilingEvent` (parsed Item codes `1.01`, `1.05`, `2.02`, `4.02`, `5.02`, etc.). |
| `src/types/projections.ts` | `ShortTermTrajectory`, `LongTermProjection`, `AnalystConsensus` | **REFACTOR** — remove fake `ShortTermTrajectory` & fabricated analyst shapes; keep `VolatilityCone` (renamed from `LongTermProjection` for clarity) and optional `RealAnalystConsensus | null`. |
| `src/types/user.ts` | `AuthUser`, `UserSettings`, `WatchlistItem`, `AlertRule`, `AlertEvent`, `PushSubscription` | **REFACTOR** — remove `AuthUser` & `PushSubscription`; replace with single-owner `AppSettings` (includes `theme: 'daylight' | 'twilight' | 'system'`, `glassQuality: 'auto' | 'ultra' | 'balanced' | 'reduced'`, `discordAlertLevel`, `quietHoursEt`, `customWatchTopics`), `PortfolioPosition`, `WatchlistItem`, `AlertRule`, `AlertEvent`, `ServerHealthMetrics`, `GeminiQuotaStatus`. |
| `src/types/chat.ts` | `ChatRequest`, `ScreenContextSnapshot`, `ChatStreamEvent` | **REFACTOR** — include `portfolioSummary`, `macroSummary`, `criticalAlertsSummary`, and `quotaRemaining` in `ScreenContextSnapshot`. |
| `src/types/ws.ts` | WebSocket frames (`quote`, `fx`, `news`, `alert`, `heartbeat`) | **REFACTOR** — add `macro`, `critical_triage`, `anomaly`, `server_health`, `quota_update` frames. |
| `src/types/uiProps.ts` | Shared UI prop helpers | **REFACTOR** — align with V2 Liquid Glass props. |
| `src/__tests__/financial.test.ts` | Unit tests for financial math & market hours | **KEEP & EXPAND** — add portfolio P&L & anomaly detection tests. |

### `apps/backend/` (`@meridian/backend`)
| File Path | Current Role in V1 | V2 Disposition |
|---|---|---|
| `src/index.ts` | HTTP server + WS `/ws` upgrade + bootstrap + scheduler + graceful shutdown | **REFACTOR** — also boots the Discord Bot (if `DISCORD_BOT_TOKEN` configured), mounts static built PWA (`apps/web/dist`) in single-process production mode, starts SQLite backup/prune timer, and cleanly disconnects Discord client on `SIGINT`/`SIGTERM`. |
| `src/app.ts` | Express app wiring all services & routes (`/api/*`), CORS, helmet, rateLimit | **REFACTOR** — remove `user` auth routes & `congress` search; add `/api/settings`, `/api/watchlist`, `/api/portfolio`, `/api/alerts`, `/api/triage`, `/api/macro`, `/api/server/health`, `/api/entities`, optional single-token middleware when `SERVER_ACCESS_TOKEN` is set, and SPA fallback serving `apps/web/dist/index.html`. |
| `src/config.ts` | Loads `.env` into `AppConfig` | **REFACTOR** — remove `databaseUrl`, `redisUrl`, `push` (VAPID), `auth.jwtSecret`, paid API keys (`polygon`, `fmp`, `twelveData`, `marketaux`, `quiver`); add `discord`, `geminiQuota`, `serverOps`, `triage`, and optional `serverAccessToken`. |
| `src/types/container.ts` | Dependency injection interfaces (`StorageAdapter`, `CacheAdapter`, services) | **REFACTOR** — remove multi-user/push/congress methods; add `TriageService`, `DiscordBotService`, `QuotaGovernor`, `PortfolioService`, `MacroService`, `AnomalyDetector`. |
| `src/storage/sqlite.ts` | `node:sqlite` WAL storage implementation (1,448 lines, 17 tables) | **REFACTOR** — drop `users`, `user_settings`, `congress_trades`, `push_subscriptions`; add V2 tables (`app_settings`, `watchlist`, `portfolio_positions`, `entity_graph_custom`, `news_triage_log`, `alert_cooldowns`, `noise_blocklist`, `gemini_quota_usage`, `macro_quotes`, `sec_8k_events`, `feed_etag_cache`); add rolling `.backup` and 90-day retention pruning + `PRAGMA optimize`. |
| `src/storage/postgres.ts` | 1,387-line Postgres/TimescaleDB adapter | **DELETE**. |
| `db/schema.postgres.sql` | Postgres SQL schema | **DELETE**. |
| `src/storage/cache.ts` | `MemoryCache` + `RedisCache` (`ioredis`) | **REFACTOR** — remove `RedisCache` & `ioredis`; keep bounded LRU `MemoryCache` with hard memory ceiling (e.g., max 2,000 entries) to protect laptop RAM. |
| `src/storage/index.ts` | Factory switching Postgres vs SQLite | **REFACTOR** — always instantiate `SqliteStorage` + `MemoryCache`. |
| `src/realtime/hub.ts` | WebSocket (`/ws`) + SSE (`/api/stream`) fan-out hub | **KEEP & EXPAND** — broadcast `macro`, `critical_triage`, `anomaly`, and `quota_update` events. |
| `src/adapters/fx/*` | `bankOfCanada.ts`, `openEr.ts`, `yahooFx.ts`, `index.ts`, `types.ts` | **KEEP** — rock-solid $0 USD/CAD pipeline. |
| `src/adapters/market/yahoo.ts` | Yahoo Finance v8 Chart JSON (quotes + 5Y daily history) | **REFACTOR** — add intraday 5m/15m quote delta tracking, macro symbol support (`^GSPC`, `^VIX`, `^TNX`, `GC=F`, `CL=F`, `DX-Y.NYB`, `BTC-USD`), exponential backoff on HTTP 429, and request pacing. |
| `src/adapters/market/finnhub.ts` | Optional Finnhub REST adapter | **REFACTOR** — optionally support Finnhub **Free-Tier WebSocket** (`wss://ws.finnhub.io`, up to 50 US tickers in real time!) + optional `/stock/recommendation` when free `FINNHUB_API_KEY` is provided. |
| `src/adapters/market/polygon.ts` | Paid Polygon adapter | **DELETE** (paid-only). |
| `src/adapters/market/fallback.ts` | Synthetic GBM bars & fake quotes | **DELETE** (strict Zero-Fake-Data Policy; move any test fixtures exclusively into `src/__tests__/fixtures/`). |
| `src/adapters/news/rss.ts` | 6 fixed RSS/Atom feeds via `fast-xml-parser` | **MAJOR REFACTOR** — add `ETag` & `If-Modified-Since` persistence (`304 Not Modified` bandwidth/CPU saver), add **PR Newswire** + **SEC 8-K Item Decoder**, add **Dynamic Google News RSS builder** (builds targeted queries per watchlist/portfolio company + its C-suite executives from `entity-graph.json`, e.g., `"Jensen Huang" OR "Nvidia" when:6h`), add **Yahoo Finance per-ticker RSS** (`https://feeds.finance.yahoo.com/rss/2.0/headline?s=NVDA,AAPL,...`). |
| `src/adapters/news/finnhubNews.ts` | Optional Finnhub company news | **KEEP (OPTIONAL FREE TIER)** — works on Finnhub free key if provided; never required. |
| `src/adapters/news/marketaux.ts` | Paid/tightly-capped Marketaux adapter | **DELETE**. |
| `src/adapters/news/social.ts` | StockTwits/Reddit with fake hash fallback | **REFACTOR / SIMPLIFY** — delete `buildFallbackSocialBreakdowns` completely. Optional live Bluesky Jetstream WebSocket keyword watcher or Reddit RSS *only* when enabled; never fabricate scores. |
| `src/adapters/news/fallback.ts` | Hardcoded fake news headlines | **DELETE** (move test fixtures to `__tests__/`). |
| `src/adapters/news/index.ts` | Aggregates news adapters (had `supplementWithFallback = true` bug!) | **REFACTOR** — strictly live feeds only; feed outputs directly into the new **Event-Driven Critical Triage Pipeline**. |
| `src/adapters/sec/edgar.ts` & `rateLimiter.ts` | Real SEC EDGAR Form 4 & 13F XML parser + `<=8 req/s` limiter | **REFACTOR & EXPAND** — add **SEC 8-K Material Event Parser** (extracts exact Item numbers `1.01`, `1.02`, `1.05` Cybersecurity, `2.02` Earnings, `4.02` Accounting Restatement, `5.02` CEO/CFO Departure, `7.01`, `8.01` + filing summary link). Make 13F lazy on-demand for all 100 tickers & 12 funds (no hardcoded 5-ticker cap!). |
| `src/adapters/sec/congress.ts` | Fake/paid congressional trades | **DELETE**. |
| `src/adapters/sec/fallback.ts` | Fake Form 4, 13F, Congress trades | **DELETE**. |
| `src/pipelines/market/scheduler.ts` | Fixed 60s loop hitting all 101 stocks 24/7 | **MAJOR REFACTOR** — replace with **Adaptive Market-Hours & Thermal-Safe Scheduler** (see Section 3.3). |
| `src/pipelines/market/backfill.ts` | 5Y OHLCV history backfill | **REFACTOR** — enforce real Yahoo data only, add `--force` & corrupted-synthetic-bar detection (auto-replaces legacy synthetic rows in `meridian.db`). |
| `src/pipelines/market/anomaly.ts` *(NEW)* | — | **ADD** — tracks rolling 5m/15m price deltas and relative volume ratios; fires `PriceAnomalyEvent` (`>=2.5%` move in 15m or `>=3.0x` relative volume) straight into the Critical News & Gemini Search Grounding sweep! |
| `src/pipelines/news/triage/*` *(NEW)* | — | **ADD** — the **3-Stage Zero-Cost Critical News Funnel**: `dedup.ts` (Stage 0 URL/SimHash/freshness), `preScorer.ts` (Stage 1 deterministic score + Entity Graph + Noise Blocklist), `geminiTriage.ts` (Stage 2 micro-batched Gemini Free-Tier structured JSON classifier + heuristic fallback), `cooldown.ts` (cluster anti-spam & escalation). |
| `src/pipelines/news/tagger.ts` & `sentiment.ts` & `dedup.ts` | Keyword ticker tagging, lexicon sentiment, Jaccard clustering | **REFACTOR** — integrate `entity-graph.json` so executive names (`Jensen Huang`), products (`Blackwell`), and supply-chain nodes (`TSMC`) map cleanly to tickers with match provenance (`matchedEntity: "Jensen Huang (CEO)"`). |
| `src/pipelines/projections/analyst.ts` & `shortTerm.ts` | Fake Wall Street analysts & heuristic trajectory cone | **DELETE `shortTerm.ts`**. Replace `analyst.ts` with tiny optional live-only Finnhub free recommendation lookup (returns `null` if unavailable — zero fake names/targets). |
| `src/pipelines/projections/longTerm.ts` | Monte Carlo GBM historical volatility bands | **KEEP & RENAME** to `volatilityCone.ts` — explicitly labeled as statistical historical volatility envelope (not a prediction). |
| `src/ai/gemini.ts`, `tools.ts`, `prompt.ts`, `service.ts` | Gemini `@google/genai` client, 10 function tools, system prompt, SSE streaming | **REFACTOR** — add `src/ai/quotaGovernor.ts` (persisted RPM/RPD free-tier quota guard shared by News Triage + Web Chat + Discord `/why`), update tools (add `get_portfolio`, `get_macro_pulse`, `get_critical_alerts`, `get_sec_8k_filings`; remove fake `congress`/`analyst` tools), default to `gemini-2.5-flash-lite` for triage and `gemini-2.5-flash` for interactive chat (free tier friendly). |
| `src/discord/*` *(NEW)* | — | **ADD** — full two-way `discord.js` bot: `bot.ts`, `embeds.ts`, `commands.ts` (`/quote`, `/why`, `/watch`, `/portfolio`, `/digest`, `/mute`, `/server`), `interactions.ts` (`[Deep Dive]`, `[5D Chart PNG]`, `[Mute 6h]`, `[False Alarm — Train Filter]`), `chartRenderer.ts` (lightweight pure-SVG-to-PNG or crisp sparkline image generator without heavy headless Chrome!), `watchdog.ts` (broken-laptop health heartbeat). |
| `src/services/userService.ts` | Multi-user auth, scrypt, JWT, per-user watchlist/alerts, Web Push | **REFACTOR / SPLIT** into clean single-owner `src/services/ownerStateService.ts` (settings, watchlist, portfolio positions, alert rules, noise blocklist, custom watch topics) — **zero auth, zero JWT, zero `web-push`**. |
| `src/routes/*` | `market.ts`, `news.ts`, `smartMoney.ts`, `projections.ts`, `chat.ts`, `search.ts`, `user.ts` | **REFACTOR** — replace `user.ts` with `owner.ts` (`/api/settings`, `/api/watchlist`, `/api/portfolio`, `/api/alerts`, `/api/noise-blocklist`, `/api/topics`); add `triage.ts` (`/api/triage/feed`, `/api/triage/:id/feedback`), `macro.ts` (`/api/macro`), and `server.ts` (`/api/server/health`, `/api/server/quota`, `/api/server/backup`). Remove congress endpoints from `smartMoney.ts` and `search.ts`. |

### `apps/web/` (`@meridian/web`)
| File Path | Current Role in V1 | V2 Disposition |
|---|---|---|
| `src/styles/tokens.css`, `tailwind.config.ts` | Dark Obsidian Carbon `#0B0C0E` tokens, sharp `2px`/`4px` radii | **COMPLETE REWRITE** — V2 **Daylight Mist** (light-first default) + **Twilight Slate** (soft dark) palette, organic continuous-curvature radii (`24px`, `32px`, `9999px`), specular glass variables, typography (`Plus Jakarta Sans` / `Inter` + `JetBrains Mono` tabular numerals). |
| `src/engine/liquidGlass/*` *(NEW)* | — | **ADD** — the **Custom Native Liquid Glass Mini-Engine**: `spring.ts`, `engine.ts`, `optics.ts`, `contrast.ts`, `qualityTier.ts`, `GlassFilterDefs.tsx`, `AmbientMistCanvas.tsx`, `useLiquidSpring.ts`, `useSpecularSurface.ts`, `useDropletMorph.ts`. |
| `src/components/glass/*` *(NEW)* | — | **ADD** — `GlassVessel.tsx`, `GlassOrb.tsx`, `GlassPillDock.tsx`, `GlassSegmentedPill.tsx`, `GlassSheet.tsx`, `GlassBadge.tsx`, `GlassButton.tsx`, `BubbleMarketMap.tsx` (circular physics-packed market bubbles!). |
| `src/components/layout/AppShell.tsx` | Fixed dark left sidebar + dark top bar | **REWRITE** — floating translucent `GlassPillDock` (top desktop floating island + bottom mobile thumb pill dock), compact live circular telemetry orbs (Market Clock ring, USD/CAD orb, Gemini Quota orb, Server Pulse orb), clean breathability. |
| `src/components/layout/CommandPalette.tsx` | `Cmd/Ctrl+K` search modal | **REFACTOR** — render as floating `GlassSheet` lens searching tickers, macro symbols, funds, executives (`"Jensen Huang"` → jumps to NVDA!), and recent critical alerts (remove politicians). |
| `src/components/charts/SectorHeatmap.tsx` | Square boxy treemap | **DELETE / REPLACE** with `BubbleMarketMap.tsx` (interactive circular force-packed market-cap bubbles grouped by sector with spring hover magnification & smooth zoom). |
| `src/components/charts/HistoricalChart.tsx` | Real SVG OHLCV chart with SMA50/200 & drawdown shading | **KEEP & ENHANCE** — keep inner SVG razor-sharp inside a `GlassVessel`; add **Catalyst Event Bubbles** (SEC 8-K, Insider Buy, Critical News markers on timeline) and optional Volatility Cone overlay; use calm Daylight Mist / Twilight Slate palette. |
| `src/components/charts/ShortTermTrajectoryChart.tsx` | Heuristic 1-5D crystal-ball cone | **DELETE**. |
| `src/components/charts/LongTermProjectionChart.tsx` | 3M/6M/12M GBM bands | **REFACTOR** into opt-in `VolatilityConeChart.tsx` with honest statistical framing. |
| `src/components/smartMoney/CongressTable.tsx` | Fake congressional trade table | **DELETE**. |
| `src/pages/MarketOverviewPage.tsx` | Dark movers + square heatmap + indices | **REWRITE** — Investing.com-grade **Personal Command Center**: Free Macro Pulse Pill Strip (`S&P 500`, `Nasdaq`, `TSX`, `US10Y`, `VIX`, `Gold`, `Oil`, `BTC`, `USD/CAD`), **Critical Triage Radar** (live AI-scored alerts), **Personal Portfolio Orb & Summary**, interactive **`BubbleMarketMap`**, and Watchlist / Top Movers pill capsules. |
| `src/pages/StockDetailPage.tsx` | Stock detail + tabs (Chart, News, Smart Money, Projections) | **REFACTOR** — Liquid Glass hero header with live USD+CAD + **Your Position P&L Pill** (if owned), Catalyst-Annotated `HistoricalChart`, **Entity & Executive Watch Pill** (shows tracked execs/suppliers for this stock), verified News & Triage timeline, Real SEC Form 4 / 8-K / Lazy 13F tab, opt-in Statistical Volatility Cone. Remove fake Analyst Targets & fake Short-Term Trajectory. |
| `src/pages/NewsPage.tsx` | Flat RSS news feed | **REFACTOR** — dual-view **Critical Intelligence Radar** (filterable by `CRITICAL` / `HIGH` / `ALL`, catalyst tag, Watchlist-only) showing AI "Why It Matters" pills, matched entity badges (`Jensen Huang → NVDA`), source count orbs, and one-click `[Mute Story]` / `[Mark Noise]` buttons that sync with the Discord bot filter! |
| `src/pages/PortfolioPage.tsx` *(NEW)* | — | **ADD** — Personal Portfolio & Cost-Basis Tracker (add/edit/remove shares + avg cost in USD or CAD, circular allocation bubble ring, daily & total P&L, portfolio risk concentration, Discord alert exposure toggle). |
| `src/pages/SmartMoneyPage.tsx` & `FundProfilePage.tsx` | Insiders + Institutions + Fake Congress | **REFACTOR** — Real SEC EDGAR only: Live **SEC 8-K Material Events** feed + **Form 4 Insider Cluster Buys** + **On-Demand 13F Institutional Funds**. Remove Congress tab entirely. |
| `src/pages/WatchlistAlertsPage.tsx` | Watchlist + alert rules + Web Push toggle | **REFACTOR** — Watchlist capsules + Custom Alert Rules (Price, % Anomaly, Executive/Keyword Watch Topics) + **Discord Alert Routing & Test Ping** (remove Web Push). |
| `src/pages/SettingsPage.tsx` | Theme, Currency, Account Login/Register form, Web Push | **REFACTOR** — **DELETE Account Login/Register completely!** Replace with: Appearance (`Daylight Mist` / `Twilight Slate` / `System`, Liquid Glass Quality Tier), Primary Currency (`USD`/`CAD`), **Discord Sentinel Controls** (quiet hours, severity routing, test ping, noise blocklist editor), **Broken-Laptop Server Health & Diagnostics** (CPU/RAM/uptime, SQLite size, one-click backup, live **Gemini Free-Tier Quota Ring**, data feed freshness timestamps). |
| `src/lib/api.ts` | REST client with `X-Client-Id` & `Authorization: Bearer` JWT | **REFACTOR** — strip multi-user `clientId` & JWT; keep offline `localStorage` fallback cache; optionally attach `X-Meridian-Token` only if the owner enabled a remote-access passphrase. |
| `public/sw-push.js` | Web Push service worker | **DELETE** (keep standard `vite-plugin-pwa` offline asset caching & home-screen manifest). |

---

# Section 2 — Hard Constraints, Non-Negotiable Rules & Zero-Fake-Data Policy

Every architectural and design decision in V2 **MUST** obey these six laws:

1. **Strictly $0 / Month Operating Cost:**
   - **AI:** Only the **Google Gemini API Free Tier** (via Google AI Studio `GEMINI_API_KEY`). No OpenAI, Anthropic, Perplexity, or paid Vertex billing required.
   - **Market & Macro Data:** Only $0 free public feeds (Yahoo Finance v8 chart JSON, Bank of Canada Valet API, Open ER-API, SEC EDGAR `data.sec.gov`, Google News RSS, Yahoo per-ticker RSS, CNBC/MarketWatch/GlobeNewswire/PR Newswire RSS, optional free-tier Finnhub WebSocket/REST).
   - **Notifications & Hosting:** Self-hosted on the user's **old broken laptop** (`$0`) + free **Discord Bot** (`$0`) + optional free **Tailscale** or **Cloudflare Tunnel** (`$0`) for remote phone access.
2. **Strict Zero-Fake-Data Policy (Ironclad):**
   - **NEVER** fabricate, synthesize, hash-generate, or silently backfill fake news headlines, fake stock OHLCV bars, fake analyst targets, fake social sentiment scores, or fake SEC/institutional filings in runtime code.
   - Every data payload returned by the API must include explicit `provenance: 'live' | 'cached' | 'unavailable'` and `asOf: ISOString`.
   - If an upstream free feed is temporarily unreachable or rate-limited, serve the **last real cached SQLite snapshot** clearly stamped with its real timestamp (`Cached 12m ago`), or render a calm, honest empty state (`"Live SEC 13F data unavailable right now — tap to retry"`). Never lie to the user with synthetic numbers.
   - Test fixtures belong **exclusively** inside `src/__tests__/` and must never be imported by production runtime modules.
3. **Zero Account System:**
   - No user registration, no login screens, no passwords, no JWTs, no `users` table, no `X-Client-Id` guest isolation.
   - Meridian V2 belongs to **one owner** running their own server on their own laptop. Watchlist, portfolio, settings, alert rules, and Discord preferences are shared globally across the owner's laptop browser, phone PWA, and Discord bot commands.
   - *(Optional Security Note)*: If the user exposes the web UI to the public internet via Cloudflare Tunnel (rather than private Tailscale VPN), setting `SERVER_ACCESS_TOKEN=<secret>` in `.env` enables a minimal single-passphrase lock screen (`Cookie: meridian_unlock`, `HttpOnly`, `SameSite=Lax`) — still zero user accounts! If unset (LAN / Tailscale), the app opens immediately with zero friction.
4. **Dynamic, Event-Driven Alerts (NOT Scheduled Digests):**
   - Critical alerts must fire **dynamically within seconds/minutes of breaking** (driven by fast conditional RSS + SEC 8-K Atom + live price/volume anomaly detection), not wait for a 9 AM / 5 PM cron summary.
   - An optional `/digest` Discord slash command can generate an on-demand catch-up summary whenever the user asks, but alerts themselves are strictly real-time event-driven.
5. **Broken-Laptop Hardware Respect:**
   - Single Node.js production process (`<= 250 MB` RSS RAM target, `< 5%` idle CPU).
   - No Docker, no Postgres, no Redis, no headless Chrome/Puppeteer running on the laptop, no 24/7 Vite dev server.
   - Adaptive polling sleeps aggressively overnight and on weekends to minimize laptop heat, fan noise, SSD/HDD wear, and residential IP request volume.
6. **Human-Designed Liquid Glass & Organic Geometry (Anti-AI-Slop Mandate):**
   - **No** stark `#000000`/`#0B0C0E` pitch-black high-contrast terminal boxes.
   - **No** generic AI neon purple/magenta/electric-cyan glowing gradients or rainbow animated borders.
   - **Light-First "Daylight Mist"** default theme + calm **"Twilight Slate"** dark mode.
   - **Circles, orbs, pills, capsules, and continuous-curvature squircles** everywhere — sharp `2px`/`4px` rectangles are banned.
   - A genuine custom **Liquid Glass mini-engine** (`apps/web/src/engine/liquidGlass/`) driving physical spring inertia, SVG optical edge lensing, pointer-tracked Fresnel highlights, and liquid droplet morphing while keeping financial charts and numerals 100% crisp and legible.

---

# Section 3 — Broken-Laptop Home-Server Architecture & SQLite Database Specification

## 3.1 Single-Process Home-Server Topology

Instead of running two Node processes (`tsx watch` + `vite`) plus Docker containers, V2 compiles cleanly to a **single ultra-lean Node.js 22+ production process**:

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                REPURPOSED BROKEN LAPTOP (Windows or Linux)              │
│                Single Process: node apps/backend/dist/index.js          │
│                Target Footprint: ~120–240 MB RAM | <5% avg CPU          │
│                                                                         │
│  ┌─────────────────────┐  ┌─────────────────────┐  ┌─────────────────┐  │
│  │ Express 4 + Static  │  │ Event-Driven Engine │  │ Discord.js Bot  │  │
│  │ • /api/* REST       │  │ • Adaptive Poller   │  │ • Rich Alerts   │  │
│  │ • /ws Live Quotes   │  │ • Conditional RSS   │  │ • Action Buttons│  │
│  │ • apps/web/dist PWA │  │ • SEC 8-K / Form 4  │  │ • Slash Cmds    │  │
│  │   (one port :4000)  │  │ • Anomaly Detector  │  │ • Watchdog Ping │  │
│  └──────────┬──────────┘  │ • 3-Stage AI Triage │  └────────┬────────┘  │
│             │             └──────────┬──────────┘           │           │
│             └────────────────────────┼──────────────────────┘           │
│                                      ▼                                  │
│         ┌─────────────────────────────────────────────────────┐         │
│         │  Single-File node:sqlite (WAL Mode) + Bounded LRU   │         │
│         │  ./data/meridian.db  (+ rolling ./data/backups/)    │         │
│         └─────────────────────────────────────────────────────┘         │
└───────────────┬─────────────────────────────────────────┬───────────────┘
                │                                         │
                ▼ (Zero Port-Forwarding!)                 ▼ (Outbound HTTPS/WSS)
   ┌─────────────────────────┐              ┌─────────────────────────────┐
   │ Phone Home-Screen PWA   │              │ Discord API + Free Feeds    │
   │ via Tailscale HTTPS or  │              │ • Gemini API Free Tier      │
   │ Cloudflare Tunnel       │              │ • Yahoo / BoC / SEC / RSS   │
   └─────────────────────────┘              └─────────────────────────────┘
```

### Why Single-Port Static Serving Matters on a Broken Laptop
- When `NODE_ENV=production` (or whenever `apps/web/dist/index.html` exists and `SERVE_STATIC_WEB !== 'false'`), Express serves `apps/web/dist` with immutable caching on `/assets/*` and SPA history fallback for client routes (`/`, `/stock/:symbol`, `/news`, `/portfolio`, `/smart-money`, `/watchlist`, `/settings`), while `/api/*` and `/ws` resolve directly on the same origin.
- **Benefits:** Saves ~200–400 MB RAM (no Vite dev server running 24/7), eliminates CORS headaches over Tailscale/Cloudflare Tunnel, and makes phone PWA installation seamless over a single HTTPS URL (`https://meridian.<your-tailnet>.ts.net` or `https://meridian.yourdomain.com`).

## 3.2 Broken-Laptop Resilience, Storage Hygiene & Power Runbook

The implementing AI must include both **in-app server ops** and a clear **Broken-Laptop Setup Guide in `README.md`**:

1. **SQLite Flash/Disk Wear Protection & Reliability:**
   - Keep `PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA temp_store = MEMORY; PRAGMA busy_timeout = 5000; PRAGMA cache_size = -16000;` (caps SQLite page cache at ~16 MB RAM).
   - **No unnecessary disk writes:** In `MarketService`, only `UPSERT` `quotes` when price/volume/timestamp actually changed, and batch writes inside a single `BEGIN IMMEDIATE ... COMMIT` transaction per polling cycle (turns 100 fsyncs into 1!).
   - **Nightly Maintenance Cron (03:15 AM ET):**
     - `PRAGMA wal_checkpoint(TRUNCATE);` (prevents unbounded `-wal` growth).
     - `PRAGMA optimize;`
     - **Retention Pruning:** Delete `news_articles` older than 60 days (unless linked to a `CRITICAL` triage record kept for 1 year), `alert_events` older than 90 days, `news_triage_log` `NOISE` rows older than 14 days, `fx_rates` older than 365 days, and `gemini_quota_usage` older than 30 days.
     - **Rolling Hot Backup:** Copy `meridian.db` safely using SQLite `VACUUM INTO './data/backups/meridian-YYYY-MM-DD.db'` (atomic, safe while server is running!) and retain the last **7 daily backups**, automatically deleting older files.
2. **Ubuntu Coexistence, Process Supervision & Crash Recovery:**
   - The repurposed broken laptop is **already running Ubuntu Linux and hosting another active project**. Meridian V2 MUST be a polite, isolated neighbor:
     - **Non-Conflicting Port & Loopback Binding:** Bind to `127.0.0.1` on a configurable `PORT` (default `4100`, avoiding `3000`/`4000`/`8080` conflicts with the existing Ubuntu service).
     - **First-Class `systemd` Service (`ops/meridian.service`):**
       - Hard resource guardrails so Meridian can never starve the other Ubuntu project: `MemoryMax=350M`, `CPUQuota=40%`, `Nice=10`, `Environment=NODE_OPTIONS=--max-old-space-size=256`.
       - Clean `Restart=on-failure`, `RestartSec=5`, `StandardOutput=journal` (`journalctl -u meridian -f`).
     - **One-Command Ubuntu Deploy Helper (`ops/deploy-ubuntu.sh`):** Pulls, builds `shared` + `backend` + `web`, runs `--force` backfill if needed, and restarts `meridian.service`.
   - **Broken-Laptop Lid-Closed Power Tips (documented in `README.md`):**
     - Ubuntu (`systemd-logind`): `HandleLidSwitch=ignore` & `HandleLidSwitchExternalPower=ignore` in `/etc/systemd/logind.conf`, turn off broken screen backlight (`setterm --blank 1` or `vbetool dpms off`), and set battery charge threshold to 60% if supported (`/sys/class/power_supply/BAT0/charge_control_end_threshold`) to prevent 24/7 AC battery swelling.
   - **Private Remote Phone PWA Access via Tailscale (Zero Port-Forwarding, Zero Login Screen!):**
     - Owner uses **Tailscale** (free private WireGuard mesh VPN on the Ubuntu laptop + phone).
     - Expose Meridian on a dedicated Tailscale HTTPS port so it never collides with the other Ubuntu project:
       `tailscale serve --bg --https=8443 http://127.0.0.1:4100`
     - Automatically provides a trusted HTTPS certificate (`https://<laptop-name>.<tailnet>.ts.net:8443`) required for iOS Safari / Android Chrome **"Add to Home Screen" PWA** installation.
     - Store `PUBLIC_BASE_URL=https://<laptop-name>.<tailnet>.ts.net:8443` in `.env` so every Discord alert embed includes a one-tap deep link (`Open in Meridian PWA →`) straight to the affected stock/triage card!
     - Because Tailscale is a private encrypted tailnet, **zero login screen or passphrase prompt is needed**!
3. **Discord Server Health Watchdog (`apps/backend/src/discord/watchdog.ts`):**
   - On startup, posts a subtle status embed to `#server-health` (`Meridian V2 Online — DB 18.4 MB, 100 tickers synced, Gemini Free Quota 0/RPD`).
   - Tracks memory RSS (`process.memoryUsage().rss`), event loop lag, DB size, last successful quote/RSS/SEC tick, and consecutive upstream failures.
   - **Only pings on problems** (never spams daily OKs unless requested via `/server`):
     - RAM exceeds `350 MB` sustained for 5 minutes.
     - No successful quote or news fetch for `>20 minutes` during active market hours (indicates Wi-Fi drop or IP block).
     - Unhandled rejection / restart loop detected.

## 3.3 Adaptive Market-Hours & Thermal-Safe Polling Schedule (Top 12 + Custom Universe)

Replace V1's brute-force 60-second loop across 101 tickers with a **Focused Universe + 3-Regime Adaptive Scheduler** driven by `packages/shared/src/math/marketHours.ts`.

**Active Tracked Universe (~15–35 tickers total instead of 101!):**
- **Preloaded Top 12 Bellwethers:** `NVDA`, `AAPL`, `MSFT`, `AMZN`, `GOOGL`, `META`, `TSLA`, `AVGO`, `BRK-B`, `JPM`, `LLY`, `AMD`.
- **Dynamic Custom Watchlist & Portfolio Tickers:** Owner can add **any valid Yahoo Finance symbol** on the fly from the Web UI or Discord `/watch add` — including US stocks, US ETFs (`SPY`, `QQQ`), and **Canadian TSX stocks/ETFs** (`XEQT.TO`, `VFV.TO`, `SHOP.TO`, `RY.TO`, `TD.TO`). Adding a new symbol immediately fetches its real Yahoo metadata + 5-year OHLCV history and registers it in the dynamic news/entity watcher!

| Stream | Active Market Hours (Mon–Fri 09:30–16:00 ET) | Pre / After-Hours (04:00–09:30 & 16:00–20:00 ET) | Overnight & Weekends | Free-Tier & Ubuntu Coexistence Rationale |
|---|---|---|---|---|
| **Active Tracked Universe** (Top 12 + Owner's Watchlist & Portfolio — typically 15–35 tickers) | **Every 30–45s** (paced with 120ms jitter; or real-time via optional free **Finnhub WebSocket** if key set) | **Every 2–3 min** | **Paused** (uses last real close) | Cuts Yahoo requests by **~75–85%** vs V1 while giving *faster* anomaly detection on every stock you actually care about! |
| **USD/CAD FX (BoC / Open ER / Yahoo)** | **Every 15 min** | **Every 30 min** | **Every 4 hours** | Official Bank of Canada rate; negligible CPU. |
| **Tier-1 Breaking News + SEC 8-K Atom + Tracked-Ticker & Executive Google News RSS** | **Every 30–45s** (with HTTP `ETag`/`If-Modified-Since` → 90% are tiny `304 Not Modified`!) | **Every 60s** | **Every 3 min** (scandals, geopolitics, tariffs, and weekend exec news still break on weekends!) | **24/7 dynamic critical-news coverage** prioritizing tracked tickers/portfolio first with near-zero CPU/bandwidth. |
| **Tier-2 Broad Market RSS** (CNBC, MarketWatch, Yahoo General, GlobeNewswire, PR Newswire) | **Every 90s** (conditional GET) | **Every 3 min** | **Every 10 min** | Catches broad macro/market news after tracked tickers. |
| **SEC Form 4 Insiders & Earnings Dates** (Tracked Universe) | **Every 15 min** (earnings dates synced 1×/day) | **Every 30 min** | **Every 6 hours** | Form 4 filings drop mainly 16:00–22:00 ET. |
| **SEC 13F Institutional** | **Lazy on-demand** (when user opens a Stock or Fund page, cached 24h in SQLite) | Same | Same | Zero wasted background requests. |

## 3.4 Complete V2 SQLite Schema (`apps/backend/src/storage/sqlite.ts`)

Drop V1 tables: `users`, `user_settings`, `congress_trades`, `push_subscriptions`.
Retain & refine core market tables (`companies`, `ohlcv_daily`, `quotes`, `fx_rates`, `news_articles`, `sentiment_snapshots`, `funds`, `institutional_holdings`, `insider_trades`).
Add/replace with the following V2 tables:

```sql
-- 1. Single-owner global configuration (replaces users + user_settings)
CREATE TABLE IF NOT EXISTS app_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  theme TEXT NOT NULL DEFAULT 'daylight',         -- 'daylight' | 'twilight' | 'system'
  glass_quality TEXT NOT NULL DEFAULT 'auto',     -- 'auto' | 'ultra' | 'balanced' | 'reduced'
  primary_currency TEXT NOT NULL DEFAULT 'CAD',   -- 'USD' | 'CAD'
  default_chart_range TEXT NOT NULL DEFAULT '1Y',
  show_moving_averages INTEGER NOT NULL DEFAULT 1,
  show_drawdowns INTEGER NOT NULL DEFAULT 0,
  show_catalyst_markers INTEGER NOT NULL DEFAULT 1,
  -- Customizable Discord Alert Sensitivity (default: High-Signal; customizable from Critical-Only to Broad Pulse)
  discord_alert_profile TEXT NOT NULL DEFAULT 'high_signal', -- 'critical_only' | 'high_signal' | 'broad_pulse' | 'custom'
  discord_categories_json TEXT NOT NULL DEFAULT '{"executive":true,"sec_8k":true,"anomaly":true,"supply_chain":true,"macro":true,"insiders":true,"earnings":true}',
  quiet_hours_enabled INTEGER NOT NULL DEFAULT 0,
  quiet_hours_start_et TEXT NOT NULL DEFAULT '23:00',
  quiet_hours_end_et TEXT NOT NULL DEFAULT '07:00',
  quiet_hours_allow_critical INTEGER NOT NULL DEFAULT 1,
  anomaly_pct_threshold REAL NOT NULL DEFAULT 2.5,
  anomaly_rel_vol_threshold REAL NOT NULL DEFAULT 3.0,
  updated_at TEXT NOT NULL
);

-- 2. Single-owner watchlist (supports Top 12 + ANY custom US/TSX/ETF ticker, with per-stock sensitivity!)
CREATE TABLE IF NOT EXISTS watchlist (
  symbol TEXT PRIMARY KEY,                        -- e.g., 'NVDA', 'XEQT.TO', 'VFV.TO', 'SPY'
  sort_order INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  is_custom INTEGER NOT NULL DEFAULT 0,           -- 1 if dynamically added beyond Top 12
  alert_sensitivity TEXT NOT NULL DEFAULT 'normal', -- 'siren' (CRITICAL+HIGH) | 'normal' (CRITICAL) | 'silent' (Web only)
  added_at TEXT NOT NULL
);

-- 3. Personal Portfolio & Cost Basis Tracker (USD or CAD native)
CREATE TABLE IF NOT EXISTS portfolio_positions (
  id TEXT PRIMARY KEY,
  symbol TEXT NOT NULL UNIQUE,
  shares REAL NOT NULL CHECK (shares >= 0),
  avg_cost REAL NOT NULL CHECK (avg_cost >= 0),
  cost_currency TEXT NOT NULL DEFAULT 'USD',      -- 'USD' | 'CAD'
  notes TEXT,
  updated_at TEXT NOT NULL
);

-- 4. Custom owner watch topics & extra executives (merged at runtime with entity-graph.json)
CREATE TABLE IF NOT EXISTS custom_watch_topics (
  id TEXT PRIMARY KEY,
  query TEXT NOT NULL,                            -- e.g., "Jensen Huang", "TSMC Arizona", "AI chip tariffs"
  linked_tickers TEXT NOT NULL DEFAULT '[]',      -- JSON string[] e.g., ["NVDA", "AMD"]
  severity_boost INTEGER NOT NULL DEFAULT 20,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

-- 5. Single-owner alert rules & history (no user_id!)
CREATE TABLE IF NOT EXISTS alert_rules (
  id TEXT PRIMARY KEY,
  symbol TEXT NOT NULL,
  type TEXT NOT NULL, -- 'price_above' | 'price_below' | 'pct_move' | 'critical_news' | 'sec_8k' | 'insider_cluster' | 'price_anomaly'
  threshold REAL,
  enabled INTEGER NOT NULL DEFAULT 1,
  notify_discord INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS alert_events (
  id TEXT PRIMARY KEY,
  rule_id TEXT,
  triage_id TEXT,
  symbol TEXT NOT NULL,
  severity TEXT NOT NULL,                         -- 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'INFO'
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  discord_message_id TEXT,
  discord_channel_id TEXT,
  is_read INTEGER NOT NULL DEFAULT 0,
  triggered_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_alert_events_triggered_desc ON alert_events (triggered_at DESC);

-- 6. AI Critical News Triage Log (audit trail + Live AI Analysis Pulse Radar + Discord escalation)
CREATE TABLE IF NOT EXISTS news_triage_log (
  id TEXT PRIMARY KEY,
  cluster_key TEXT NOT NULL,                      -- SimHash / normalized story fingerprint
  article_id TEXT NOT NULL,
  headline TEXT NOT NULL,
  source TEXT NOT NULL,
  url TEXT NOT NULL,
  analysis_status TEXT NOT NULL DEFAULT 'pending', -- 'pending' (live spinner in UI) | 'complete' | 'failed'
  stage_reached INTEGER NOT NULL,                 -- 0=dedup, 1=local_scorer, 2=gemini_ai, 3=heuristic_fallback
  local_score INTEGER NOT NULL,                   -- 0-100 deterministic score
  severity TEXT NOT NULL,                         -- 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'NOISE'
  relevancy_score INTEGER NOT NULL DEFAULT 0,     -- 0-100 personalized relevancy to owner's tracked tickers/portfolio
  surprise_factor TEXT NOT NULL DEFAULT 'unknown', -- 'genuine_surprise' | 'developing' | 'priced_in' | 'unknown'
  time_horizon TEXT NOT NULL DEFAULT 'unknown',   -- 'intraday' | 'multi_day' | 'structural' | 'unknown'
  source_count INTEGER NOT NULL DEFAULT 1,        -- Number of independent corroborating outlets
  catalyst_type TEXT NOT NULL,
  impact_direction TEXT NOT NULL,                 -- 'bullish' | 'bearish' | 'mixed' | 'uncertain'
  confidence REAL NOT NULL,
  affected_tickers TEXT NOT NULL DEFAULT '[]',    -- JSON string[]
  matched_entities TEXT NOT NULL DEFAULT '[]',    -- JSON string[] e.g., ["Jensen Huang (CEO -> NVDA)"]
  why_it_matters TEXT,                            -- 1-2 sentence Gemini explanation
  price_context_json TEXT,                        -- Snapshot of ticker price/delta at alert time
  model_used TEXT,                                -- e.g., 'gemini-2.5-flash-lite' | 'heuristic'
  dispatched_to_discord INTEGER NOT NULL DEFAULT 0,
  user_feedback TEXT,                             -- NULL | 'useful' | 'false_alarm' | 'muted'
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_triage_severity_created ON news_triage_log (severity, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_triage_cluster_key ON news_triage_log (cluster_key);

-- 7. Story Cooldowns & Mutes (prevents Discord alert storms)
CREATE TABLE IF NOT EXISTS alert_cooldowns (
  cluster_key TEXT PRIMARY KEY,
  last_severity TEXT NOT NULL,
  last_sent_at TEXT NOT NULL,
  muted_until TEXT,                               -- Set when user clicks [Mute Story 6h]
  source_count INTEGER NOT NULL DEFAULT 1
);

-- 8. Self-Training Noise & Clickbait Blocklist (populated by defaults + Discord [False Alarm] button!)
CREATE TABLE IF NOT EXISTS noise_blocklist (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,                             -- 'domain' | 'title_regex' | 'source'
  pattern TEXT NOT NULL UNIQUE,
  reason TEXT,
  hit_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

-- 9. Persistent Gemini Free-Tier Quota Ledger (prevents 429 burnout!)
CREATE TABLE IF NOT EXISTS gemini_quota_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date_pt TEXT NOT NULL,                          -- YYYY-MM-DD in America/Los_Angeles (Google resets RPD at midnight PT!)
  minute_bucket TEXT NOT NULL,                    -- YYYY-MM-DDTHH:MM UTC
  bucket TEXT NOT NULL,                           -- 'triage' | 'chat' | 'discord_cmd' | 'anomaly_search'
  model TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 1,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  had_rate_limit_error INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_quota_date_model ON gemini_quota_usage (date_pt, model);

-- 10. Macro Pulse Strip Quotes (Investing.com-style global market bar)
CREATE TABLE IF NOT EXISTS macro_quotes (
  symbol TEXT PRIMARY KEY,                        -- '^GSPC', '^IXIC', '^DJI', '^GSPTSE', '^TNX', '^VIX', 'GC=F', 'CL=F', 'DX-Y.NYB', 'BTC-USD'
  label TEXT NOT NULL,
  category TEXT NOT NULL,                         -- 'index' | 'yield' | 'volatility' | 'commodity' | 'fx' | 'crypto'
  price REAL NOT NULL,
  change REAL NOT NULL,
  change_pct REAL NOT NULL,
  unit TEXT NOT NULL DEFAULT 'pts',               -- 'pts' | '%' | 'USD'
  provenance TEXT NOT NULL DEFAULT 'live',
  updated_at TEXT NOT NULL
);

-- 11. Parsed SEC Form 8-K Material Events
CREATE TABLE IF NOT EXISTS sec_8k_events (
  id TEXT PRIMARY KEY,                            -- Accession number
  symbol TEXT NOT NULL,
  cik TEXT NOT NULL,
  company_name TEXT NOT NULL,
  item_codes TEXT NOT NULL DEFAULT '[]',          -- JSON e.g., ["5.02", "2.02"]
  item_labels TEXT NOT NULL DEFAULT '[]',         -- JSON e.g., ["Departure/Election of Officers", "Results of Operations"]
  severity TEXT NOT NULL,                         -- 'CRITICAL' | 'HIGH' | 'MEDIUM'
  filing_date TEXT NOT NULL,
  accepted_at TEXT NOT NULL,
  edgar_url TEXT NOT NULL,
  summary TEXT
);
CREATE INDEX IF NOT EXISTS idx_sec_8k_symbol_date ON sec_8k_events (symbol, accepted_at DESC);

-- 12. HTTP Conditional GET Cache (ETag / Last-Modified for 304 Not Modified)
CREATE TABLE IF NOT EXISTS feed_etag_cache (
  feed_url TEXT PRIMARY KEY,
  etag TEXT,
  last_modified TEXT,
  last_checked_at TEXT NOT NULL,
  consecutive_errors INTEGER NOT NULL DEFAULT 0
);

-- 13. Earnings & Macro Event Countdown Calendar (Tracked tickers earnings + FOMC/CPI/Jobs dates)
CREATE TABLE IF NOT EXISTS calendar_events (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,                             -- 'earnings' | 'fomc' | 'cpi' | 'jobs' | 'boc_rate' | 'gdp'
  symbol TEXT,                                    -- NULL for macro events, ticker for earnings
  title TEXT NOT NULL,                            -- e.g., 'NVDA Q3 Earnings Release', 'FOMC Rate Decision'
  event_date TEXT NOT NULL,                       -- YYYY-MM-DD
  event_time_et TEXT,                             -- e.g., 'AMC' (After Market Close) | 'BMO' | '14:00 ET'
  importance TEXT NOT NULL DEFAULT 'HIGH',        -- 'CRITICAL' | 'HIGH' | 'MEDIUM'
  source TEXT NOT NULL,                           -- 'yahoo' | 'static_fed_schedule'
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_calendar_event_date ON calendar_events (event_date ASC);
```

*(Also add a `data_source TEXT NOT NULL DEFAULT 'yahoo'` column to `ohlcv_daily` so any legacy synthetic bars from V1 can be detected and purged cleanly on startup/backfill!)*

---

# Section 4 — Dynamic Event-Driven Critical News Intelligence & $0 Gemini Free-Tier Pipeline

This is the **flagship engineering feature** of Meridian V2. The user's exact example is:
> *"Critical news such as Jensen Huang's affairs affecting the stocks — that sort of critical news I'd want my server to ping me and notify me of as it comes in from the news through a Discord bot running on my broken laptop as a server... not a scheduled thing, but rather dynamic... I only have Gemini API for free and realistically don't want to pay for anything."*

## 4.1 Why Naïve "Send Every Headline to Gemini" Fails — And How V2 Solves It

If you blindly send every incoming RSS headline (~1,500–4,000 headlines/day across feeds) one-by-one to Gemini, you will immediately blow through Google AI Studio's free-tier **Requests Per Minute (RPM)** and **Requests Per Day (RPD)** ceilings, suffer HTTP 429 lockouts, and spam Discord with clickbait (*"3 AI Stocks Better Than Nvidia"*).

Meridian V2 solves this cleanly at **$0.00/month** with **four coordinated innovations**:

1. **Multi-Vector $0 Real-Time Ingestion (Catches Mainstream, Executive, Regulatory & Filing News):**
   - **Vector A — Dynamic Per-Ticker & Per-Executive Google News RSS (`$0`, no API key):**
     - Standard financial feeds (Yahoo/MarketWatch) often lag on breaking personal/executive scandals, legal filings, or geopolitical news (*"Jensen Huang..."*, *"Elon Musk DOJ..."*, *"TSMC earthquake..."*).
     - V2 dynamically generates compact batched Google News RSS URLs from the owner's **Watchlist + Portfolio + `entity-graph.json` + `custom_watch_topics`**, e.g.:
       `https://news.google.com/rss/search?q=(%22Jensen+Huang%22+OR+%22Nvidia%22+OR+NVDA)+when:6h&hl=en-US&gl=US&ceid=US:en`
     - Group 3–4 related tickers/executives per Google News RSS URL (so 20 watched stocks = only 5–6 lightweight RSS URLs, polled every 45–60s with `ETag`/`If-Modified-Since` conditional GETs!).
     - Google News aggregates **Reuters, Bloomberg, WSJ, FT, AP, NYT, CNBC, TechCrunch, The Information, SemiAnalysis, and mainstream tabloids/investigations** in real time for **$0**!
   - **Vector B — Yahoo Finance Per-Ticker RSS (`$0`):**
     - `https://feeds.finance.yahoo.com/rss/2.0/headline?s=NVDA,AAPL,MSFT,...&region=US&lang=en-US` (accepts comma-separated batches of up to 20 symbols in a single HTTP request!).
   - **Vector C — Real-Time SEC EDGAR 8-K Atom Feed + Item Code Decoder (`$0`, official primary source):**
     - Polls `https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=8-K&...&output=atom` every 30–45s with conditional GETs.
     - Automatically decodes SEC 8-K Item numbers directly from the filing summary/index:
       - `Item 5.02` = CEO / CFO / Director Departure or Appointment → **Auto-CRITICAL**
       - `Item 4.02` = Non-Reliance on Previously Issued Financial Statements (Accounting Scandal/Restatement) → **Auto-CRITICAL**
       - `Item 1.05` = Material Cybersecurity Incident (Breach/Ransomware) → **Auto-CRITICAL**
       - `Item 1.01 / 1.02` = Material Definitive Agreement / Termination (Major M&A, Contract Loss) → **Auto-HIGH/CRITICAL**
       - `Item 2.02` = Results of Operations / Earnings Release → **HIGH**
       - `Item 2.06` = Material Impairments → **HIGH**
       - `Item 8.01` = Other Material Events → **Pre-scored by headline/summary**
     - **Zero Gemini tokens needed** to recognize that an `Item 4.02` or `Item 5.02` on a watched stock is `CRITICAL` — Gemini only writes the 2-sentence plain-English summary!
   - **Vector D — Tier-1 Financial Newswires (`$0`):**
     - CNBC Breaking, CNBC Markets, MarketWatch Top Stories, GlobeNewswire, PR Newswire (all with `ETag`/`If-Modified-Since` conditional GETs so unchanged feeds cost ~200 bytes and 0ms XML parsing).
   - **Vector E — Dynamic Intraday Price & Volume Anomaly Trigger (THE SECRET WEAPON, `$0`):**
     - Often a stock plunges `-4%` in 8 minutes on a leaked rumor or breaking headline *before* RSS feeds even syndicate it.
     - `apps/backend/src/pipelines/market/anomaly.ts` maintains a rolling 15-minute ring buffer of quotes for Watchlist + Portfolio + Top 25 mega-caps.
     - The instant a watched stock moves `>= ±2.5%` within 15 minutes (or `>= ±4.0%` intraday swing) OR spikes to `>= 3.0x` normal relative volume:
       1. Immediately fires an **out-of-band targeted Google News RSS + SEC 8-K check** for that exact ticker & its executives.
       2. If RSS still shows nothing yet, uses **1 single Gemini Free-Tier call with Google Search Grounding (`googleSearch: {}`)**: *"NVDA just moved -3.8% in 10 minutes on 3.4x volume. Find the breaking reason right now in 2 sentences with source links."*
       3. Fires an immediate Discord **`CRITICAL` Price Anomaly Alert** explaining *why* the stock is moving live!

2. **Executive, Product & Supply-Chain Entity Knowledge Graph (`packages/shared/data/entity-graph.json`):**
   - Plain ticker regex (`$NVDA`) fails when a breaking headline reads:
     - *"Report: Jensen Huang faces board governance inquiry over undisclosed personal relationship"* (Notice: neither `NVDA` nor `Nvidia` might appear in the headline!)
     - *"Major earthquake halts TSMC CoWoS packaging lines in Hsinchu"* (Directly hits `NVDA`, `AMD`, `AAPL`, `AVGO`!)
     - *"US Commerce Department weighs new export curbs on advanced EUV lithography tools"* (Directly hits `ASML`, `NVDA`, `AMD`, `INTC`!)
   - `packages/shared/data/entity-graph.json` ships pre-populated for the Top 50+ companies + macro/supply-chain nodes:
     ```json
     {
       "executives": [
         { "name": "Jensen Huang", "aliases": ["Jen-Hsun Huang"], "role": "CEO", "tickers": ["NVDA"], "sensitivity": 1.0 },
         { "name": "Tim Cook", "aliases": [], "role": "CEO", "tickers": ["AAPL"], "sensitivity": 1.0 },
         { "name": "Satya Nadella", "aliases": [], "role": "CEO", "tickers": ["MSFT"], "sensitivity": 1.0 },
         { "name": "Lisa Su", "aliases": [], "role": "CEO", "tickers": ["AMD"], "sensitivity": 1.0 },
         { "name": "Elon Musk", "aliases": [], "role": "CEO", "tickers": ["TSLA"], "sensitivity": 1.0 },
         { "name": "Mark Zuckerberg", "aliases": [], "role": "CEO", "tickers": ["META"], "sensitivity": 1.0 },
         { "name": "Sundar Pichai", "aliases": [], "role": "CEO", "tickers": ["GOOGL"], "sensitivity": 1.0 },
         { "name": "Andy Jassy", "aliases": [], "role": "CEO", "tickers": ["AMZN"], "sensitivity": 1.0 },
         { "name": "Sam Altman", "aliases": [], "role": "Partner/AI Bellwether", "tickers": ["MSFT", "NVDA"], "sensitivity": 0.75 }
       ],
       "supplyChain": [
         { "entity": "TSMC", "aliases": ["Taiwan Semiconductor", "CoWoS"], "tickers": ["NVDA", "AAPL", "AMD", "AVGO", "QCOM"], "sensitivity": 0.9 },
         { "entity": "ASML", "aliases": ["EUV lithography"], "tickers": ["ASML", "NVDA", "INTC", "AMD"], "sensitivity": 0.85 },
         { "entity": "SK Hynix", "aliases": ["HBM3E", "HBM4"], "tickers": ["NVDA", "MU", "AMD"], "sensitivity": 0.8 },
         { "entity": "Foxconn", "aliases": ["Hon Hai"], "tickers": ["AAPL", "NVDA"], "sensitivity": 0.75 }
       ],
       "products": [
         { "name": "Blackwell", "tickers": ["NVDA"] },
         { "name": "Rubin GPU", "tickers": ["NVDA"] },
         { "name": "CUDA", "tickers": ["NVDA"] },
         { "name": "iPhone", "tickers": ["AAPL"] },
         { "name": "Ozempic", "aliases": ["Wegovy", "Zepbound"], "tickers": ["LLY"] }
       ]
     }
     ```
   - Users can add/edit their own executives, companies, or topics anytime from the Web UI or via Discord `/watch topic "..."`.

## 4.2 The 3-Stage Zero-Cost Classification Funnel (Protects Gemini Free Quota!)

Every incoming headline passes through a strict 3-stage funnel designed so **95%–99% of daily noise is eliminated locally in <1ms for 0 Gemini tokens**:

```text
Incoming News / SEC 8-K / Anomaly Event (~2,000–4,000 items/day)
                            │
                            ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ STAGE 0 — Hard Gate, Deduplication & Clickbait Filter (0ms, 0 tokens)   │
│ • Reject articles older than 2 hours (for live alerting; still stored)  │
│ • Reject exact URL match or SimHash/Jaccard >= 0.70 against recent 12h  │
│ • Reject noise_blocklist matches:                                       │
│   - Domains: fool.com, zacks.com, investorplace.com, tipranks.com,      │
│     benzinga.com/opinion, seekingalpha opinion listicles                │
│   - Regex: "/^\d+\s+(stocks|reasons|things)/i", "/should you buy/i",    │
│     "/if you invested \$1,000/i", "/jim cramer says/i", "/price         │
│     prediction 2030/i", "/technical analysis:/i"                        │
│   - Plus any patterns auto-added when user clicks Discord [False Alarm] │
└───────────────────────────┬─────────────────────────────────────────────┘
                            │ (~300–500 genuine news items/day survive)
                            ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ STAGE 1 — Deterministic Local Pre-Scorer (0–100 score, <1ms, 0 tokens)  │
│ Computes weighted relevance score from:                                 │
│  +35  Matches a ticker in Owner's PORTFOLIO                             │
│  +25  Matches a ticker in Owner's WATCHLIST                             │
│  +15  Matches a ticker in Top 100 universe OR Macro keyword             │
│  +30  Matches a C-Suite Executive in entity-graph.json (e.g. Jensen)    │
│  +20  Matches a Supply-Chain node or Custom Watch Topic                 │
│  +35  High-Impact Catalyst Lexicon hit:                                 │
│       • Executive Conduct / Governance: affair, scandal, resigns,       │
│         ousted, fired, steps down, board probe, internal investigation, │
│         indicted, arrested, whistleblower, sexual misconduct, fraud     │
│       • Legal / Regulatory: SEC subpoena, DOJ, antitrust, FTC blocks,   │
│         class action, recall, FDA rejects/CRL, export ban, sanctions    │
│       • Financial Shock: guidance cut, slashes forecast, misses         │
│         earnings, restatement, accounting error, bankruptcy, default,   │
│         halted trading, short seller report, data breach, cyberattack   │
│       • Major M&A / Macro: acquires, buyout, takeover, emergency Fed,   │
│         surprise rate hike/cut, sudden tariffs                          │
│  +40  Official SEC Form 8-K Item 5.02 / 4.02 / 1.05 / 1.01              │
│  +25  Corroborated by >=2 independent sources within 15 minutes         │
│  -30  Soft opinion markers ("opinion:", "analysis:", "could", "might")  │
│                                                                         │
│ Routing Decision:                                                       │
│  • Score < 40  → Store in DB as NOISE/LOW (0 Gemini calls!)             │
│  • Score >= 40 → Enqueue into Stage 2 Micro-Batch Buffer!               │
└───────────────────────────┬─────────────────────────────────────────────┘
                            │ (~40–120 high-signal candidates/day)
                            ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ STAGE 2 — Micro-Batched Gemini Free-Tier Classifier                     │
│ • Debounces for 6 seconds (max batch = 6 candidates → 1 SINGLE API CALL)│
│   => 60–120 candidates/day = ONLY ~15–30 Gemini API calls/day!!         │
│ • Model routing:                                                        │
│   - Primary: `gemini-2.5-flash-lite` (fastest, highest free-tier quota) │
│   - Fallback: `gemini-2.5-flash` (if primary hits 429/unavailable)      │
│ • Uses Structured JSON Output (`responseMimeType: "application/json"`   │
│   + strict Zod validation)                                              │
│ • Returns per candidate:                                                │
│   { id, severity: "CRITICAL"|"HIGH"|"MEDIUM"|"NOISE",                   │
│     catalystType, impactDirection, confidence (0..1),                   │
│     affectedTickers: string[],                                          │
│     whyItMatters: "<=2 crisp factual sentences, zero fluff>",           │
│     marketImpactHypothesis: "e.g., Governance overhang / key-man risk" }│
│ • Safety Net: If Gemini Free Tier hits 429 / daily budget cap:          │
│   - Items with Stage-1 score >= 75 (or SEC 8-K 5.02/4.02/1.05) still    │
│     dispatch immediately tagged `[Heuristic Alert — AI quota cooling]`! │
│   - Never silently drop a genuine crisis if Gemini is rate-limited.     │
└───────────────────────────┬─────────────────────────────────────────────┘
                            ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ STAGE 3 — Anti-Spam Cooldown, Escalation & Discord Dispatch             │
│ • Checks `alert_cooldowns` by story `cluster_key`:                      │
│   - First sighting of CRITICAL/HIGH → Dispatch immediately!             │
│   - Already alerted within 4 hours? Suppress UNLESS:                    │
│       (a) Severity escalated (e.g., HIGH -> CRITICAL), OR               │
│       (b) Major new development (>=3 new Tier-1 sources + price move)   │
│   - Muted by user (`muted_until > now`)? Suppress completely.           │
│ • Quiet Hours: Suppresses HIGH/MEDIUM during sleep hours, ALWAYS wakes  │
│   for CRITICAL if `quiet_hours_allow_critical = 1`.                     │
└─────────────────────────────────────────────────────────────────────────┘
```

### Exact Cost & Free-Tier Quota Math (`GeminiQuotaGovernor`)
- **Daily Budget Math:** Because Stage 0 + Stage 1 drop ~96% of noise and Stage 2 micro-batches up to 6 candidates into 1 Gemini prompt, a typical busy market day consumes only **~15 to 40 Gemini API calls total** for 24/7 dynamic critical-news monitoring!
- **Configurable Free-Tier Quota Governor (`apps/backend/src/ai/quotaGovernor.ts`):**
  - Because Google AI Studio periodically adjusts free-tier RPM/RPD caps by model, **NEVER hardcode immutable assumptions without making them configurable in `.env`**:
    - `GEMINI_TRIAGE_MODEL=gemini-2.5-flash-lite`
    - `GEMINI_CHAT_MODEL=gemini-2.5-flash`
    - `GEMINI_DAILY_CAP_TRIAGE=400` (conservative configurable ceiling, resets at **midnight America/Los_Angeles / Pacific Time**, matching Google AI Studio's actual quota reset clock!)
    - `GEMINI_DAILY_CAP_CHAT=150`
    - `GEMINI_MAX_RPM=10` (sliding 60-second window with polite token-bucket spacing so the bot never triggers bursts of 429s)
  - Persists every request & token count in `gemini_quota_usage`.
  - Exposes live remaining budget to both the Web UI (**Gemini Quota Circular Orb** in the top dock & Settings page) and Discord (`/server`).
  - **70/30 Protection Rule:** Interactive Web Chat / Discord `/why` commands are rejected gracefully (*"Chat budget paused to preserve critical alert monitoring until midnight PT"*) before they can ever starve the Critical News Sentinel.

## 4.3 Live AI Analysis Pulse UX (Real-Time Visual Triage on the News Radar)

The owner explicitly wants the live News Radar to feel **alive and transparent** as stories arrive in real time:
1. **Priority Ordering (Tracked First, Then Broad Market):**
   - Incoming news matching the owner's **Portfolio** or **Watchlist** (or their executives/supply-chain nodes) is always prioritized first in the feed and in the Stage-2 Gemini queue, followed by Top 12 bellwethers and broad market/macro stories.
2. **Instant Arrival + Circular Liquid Glass Loading Orb (When App Is Open):**
   - The moment a qualifying article passes Stage 1 and enters the Stage-2 Gemini buffer, the backend writes a `news_triage_log` row with `analysis_status = 'pending'` and broadcasts a WebSocket `triage_pending` frame.
   - If the user is actively viewing the News Radar, the new glass card slides in smoothly at the top with a **delicate circular Liquid Glass orbital spinner** (`Analyzing with Gemini...`).
   - Seconds later, when Stage 2 returns the structured JSON assessment, the backend updates `analysis_status = 'complete'` and broadcasts `triage_complete`. The circular loading orb **morphs smoothly via `useLiquidSpring`** into a compact row of high-signal intelligence pills:
     - **Severity Orb** (`CRITICAL` / `HIGH` / `MEDIUM` / `LOW`)
     - **Impact Direction** (`Bullish` / `Bearish` / `Mixed` / `Uncertain`)
     - **Relevancy Score** (`0–100%` personalized to your Portfolio & Watchlist)
     - **Surprise Factor** (`Genuine Surprise` vs. `Developing` vs. `Priced In` — distinguishes fresh shocks from already-digested news)
     - **Time Horizon** (`Immediate Intraday` / `Multi-Day` / `Long-Term Structural`)
     - **Corroboration Orb** (`1 source` vs. `3+ independent sources`)
     - **Matched Entity Badge** (e.g., `Jensen Huang (CEO → NVDA)`)
3. **Always-On Background Guarantee (When App Is Closed):**
   - The circular loading orb is **purely a live UI animation** when the user is watching the feed. When the web app is closed, the Ubuntu broken-laptop server **still analyzes every qualifying story in real time 24/7** and dispatches Discord alerts automatically according to the user's configured Alert Profile (`Critical Only` / `High-Signal` / `Broad Pulse` + per-stock `Siren`/`Normal`/`Silent` overrides).

---

# Section 5 — Two-Way Discord Bot Sentinel Specification (`discord.js`)

Why a **real Discord Bot (`discord.js` v14)** instead of a bare Discord Webhook?
1. A webhook is one-way only — you can't reply, mute noisy stories, run `/why NVDA`, add stocks to your watchlist from your phone, or train the clickbait filter.
2. A Discord Bot runs inside the **exact same single Node.js process** on your broken laptop (~15 MB extra RAM), requires **zero open ports** (outbound WebSocket Gateway to Discord!), costs **$0**, delivers instant reliable push notifications to iOS & Android, and turns Discord into a two-way mobile remote control for your broken-laptop server!

## 5.1 Multi-Channel Severity Routing

Configure a private personal Discord Server (1 member: you!) with 4 clean channels (or fall back gracefully to a single channel if only one ID is set in `.env`):

| Channel Env Var | Channel Name | Purpose & Ping Policy |
|---|---|---|
| `DISCORD_CHANNEL_CRITICAL` | `#critical-alerts` | **`CRITICAL` ONLY** — Executive scandals/departures, SEC 8-K 4.02/5.02/1.05, surprise earnings/guidance shocks, DOJ/FDA bombshells, sudden `>=2.5%` intraday anomalies. Prepends `<@DISCORD_OWNER_USER_ID>` for an instant loud mobile push ping! |
| `DISCORD_CHANNEL_WATCHLIST` | `#watchlist-pulse` | **`HIGH` severity** events on Watchlist/Portfolio stocks (major product launches, analyst downgrades from Tier-1 sources, supply-chain disruptions). Normal notification (no `@user` mention ping). |
| `DISCORD_CHANNEL_FILINGS` | `#sec-filings` | Real **SEC Form 4 Insider Cluster Buys** (`>=2` insiders buying or C-suite open-market purchase `>=$250k`) and routine material **SEC 8-K** filings. |
| `DISCORD_CHANNEL_HEALTH` | `#server-health` | Broken-laptop startup notice, RAM/disk/network watchdog warnings, nightly SQLite backup confirmations, and Gemini quota threshold warnings (`80%` used). |

*(Graceful Degradation: If `DISCORD_BOT_TOKEN` is blank, the backend boots cleanly with Discord disabled and logs a clear single-line notice; all Web UI features & Critical Triage Radar continue working 100%.)*

## 5.2 Rich Alert Embed Format & Interactive Action Buttons

Every `CRITICAL` or `HIGH` Discord alert renders a clean, information-dense Embed:

- **Color Bar:** Soft Coral Red (`#D9534F`) for Bearish Critical, Sage Green (`#2F9E66`) for Bullish Critical, Warm Amber (`#D98A2B`) for Mixed/Governance/Uncertain, Mineral Blue (`#3B82B6`) for SEC Filings.
- **Title:** `[CRITICAL • EXECUTIVE GOVERNANCE] NVDA — Report: Nvidia CEO Jensen Huang Faces Board Governance Review`
- **Fields (compact inline grid):**
  - **Live Price:** `$138.40 USD` (`C$192.65 CAD`) • **15m Delta:** `-3.42%` (`2.9x vol`)
  - **Your Exposure:** `25 shares • Est. 15m Impact: -$122.50 USD (-C$170.52)` *(shown automatically if ticker is in `portfolio_positions`!)*
  - **Matched Entity:** `Jensen Huang (CEO → NVDA)`
  - **Catalyst & Confidence:** `Executive Conduct • Bearish • 92% AI Confidence`
- **Description — Why It Matters (Gemini):**
  > *"Governance or personal-conduct inquiries involving founder-CEO Jensen Huang introduce immediate key-man risk for Nvidia given his central role in Blackwell execution and hyperscaler relationships. Shares are already reacting lower on elevated volume across 3 corroborating sources."*
- **Footer:** `Sources (3): Reuters, CNBC, Bloomberg • Triaged by gemini-2.5-flash-lite in 1.4s • ID #tr_8f21a`
- **Interactive Discord Button Row (`ActionRowBuilder`):**
  1. **`🔍 Deep Dive (Gemini)`** (`customId: triage:deep:<triageId>`): Runs a focused Gemini + Google Search Grounding follow-up and replies in a thread beneath the alert with a structured bull/bear impact breakdown & key levels to watch.
  2. **`📈 5D Chart`** (`customId: triage:chart:<symbol>`): Renders a crisp lightweight PNG/SVG chart attachment of the ticker's 5-day trajectory + SMA/support levels without launching a browser (use pure SVG rasterized via lightweight `@resvg/resvg-js` or clean pure-JS canvas/PNG buffer — <10ms, <5 MB RAM!).
  3. **`🔕 Mute Story 6h`** (`customId: triage:mute:<clusterKey>`): Writes `muted_until = now + 6h` to `alert_cooldowns` so follow-up rehashes of the exact same story don't re-ping you.
  4. **`🚫 False Alarm (Train Filter)`** (`customId: triage:noise:<triageId>`): Marks `user_feedback = 'false_alarm'`, extracts the clickbait domain/title pattern, and prompts/auto-inserts into `noise_blocklist` so the filter gets permanently smarter over time!

## 5.3 Two-Way Discord Slash Commands (`apps/backend/src/discord/commands.ts`)

Register Guild-scoped slash commands automatically on bot startup (instant propagation on your personal server — zero 1-hour global Discord cache wait!):

- **`/quote <symbol>`** — Live USD + CAD price, day change, 52W range, relative volume, your portfolio P&L (if owned), and latest verified headline.
- **`/why <symbol>`** — Instant AI Catalyst Explainer: combines latest cached quotes, recent SEC 8-K/Form 4 filings, latest triaged news, AND Gemini Google Search Grounding to answer *"Why is `<symbol>` moving right now?"*.
- **`/watch <add|remove|list|topic> [value] [linked_tickers]`** — Manage your server's watchlist or add a custom executive/topic watch (e.g., `/watch topic "TSMC Arizona" NVDA,AAPL`) straight from your phone; syncs instantaneously to the Web UI via WebSocket!
- **`/portfolio [add|remove|summary]`** — Check total portfolio value in CAD & USD, day P&L, top winners/losers, or log a trade directly from Discord.
- **`/digest [hours]`** — On-demand (NOT scheduled!) Gemini executive catch-up of the top `CRITICAL` and `HIGH` events from the last `N` hours (default 12h) for your Watchlist & Portfolio.
- **`/mute <duration>`** — Pause non-`CRITICAL` alerts for `1h`, `4h`, `8h`, or `until_open` (or `unmute`).
- **`/server`** — Live Broken-Laptop Telemetry: uptime, Node RAM RSS, SQLite DB size, last backup timestamp, Yahoo/RSS/SEC feed freshness, and **Gemini Free-Tier Quota usage bar** (triage vs. chat remaining until midnight PT).

---

# Section 6 — Focused $0 Feature Set (Aligned with Owner Priorities)

To keep Meridian V2 razor-focused, fast on mobile PWA, and lightweight alongside the user's other Ubuntu project — using **100% real $0 data** — build these exact capabilities and cut everything else:

1. **Focused Market Universe (Top 12 Bellwethers + Any Custom US/TSX/ETF Ticker):**
   - Preloads the Top 12 mega-cap bellwethers (`NVDA`, `AAPL`, `MSFT`, `AMZN`, `GOOGL`, `META`, `TSLA`, `AVGO`, `BRK-B`, `JPM`, `LLY`, `AMD`) **plus** any custom ticker the user adds on the fly (`POST /api/watchlist/add-custom` or Discord `/watch add`), including **Canadian TSX stocks/ETFs** (`XEQT.TO`, `VFV.TO`, `SHOP.TO`, `RY.TO`) and US ETFs (`SPY`, `QQQ`).
   - Adding a custom ticker immediately validates it against Yahoo Finance v8, fetches its real 5-year OHLCV history, and registers it in the dynamic news/anomaly sentinel.
   - Keeps `BubbleMarketMap` lush, spacious, and legible on both phone and desktop (12–30 gorgeous circular Liquid Glass bubbles instead of 100 cramped dots!).
2. **Personal Portfolio & Dual-Currency Cost-Basis Tracker (`PortfolioPage.tsx` + `/api/portfolio`):**
   - Track real holdings (`symbol`, `shares`, `avgCost`, `costCurrency: USD | CAD`, `notes`) directly in local SQLite.
   - Real-time total value, total unrealized gain/loss, and **Today's Dollar P&L** in both **CAD and USD** (using live BoC `USD/CAD` rate).
   - **Portfolio-Aware Intelligence:** Automatically prioritizes owned tickers first in the Live News Radar, boosts Stage-1 news triage (+35 points), displays exact dollar exposure inside Discord critical alerts, and shows a `"Your Position"` glass pill on every owned `StockDetailPage`.
3. **Earnings & Macro Event Countdown Calendar (`GET /api/calendar` + Calendar Vessel on Overview & Watchlist):**
   - Automatically tracks upcoming **earnings dates** for every stock in your Top 12 + Watchlist/Portfolio (via Yahoo Finance calendar metadata) alongside official **FOMC rate decisions, US CPI releases, Non-Farm Payrolls, and Bank of Canada rate decisions**.
   - Renders as a calm horizontal row of circular **Countdown Orbs** (`NVDA Earnings • 4d`, `FOMC • 9d`, `US CPI • 12d`) and optionally sends a gentle morning reminder in `#watchlist-pulse` on earnings/FOMC day.
4. **Force-Repaired Real 5Y Historical Charts + Catalyst Event Markers (`HistoricalChart.tsx`):**
   - On first V2 boot (or via `npm run backfill:force`), purge any legacy synthetic OHLCV rows from `meridian.db` and backfill genuine 5-year daily bars from Yahoo Finance v8 so chart closes match live prices 100%.
   - Overlay **clickable circular Catalyst Bubbles** directly along the price curve for verified **SEC 8-K filings**, **Form 4 insider buys**, and **`CRITICAL`/`HIGH` AI-triaged news** so you can visually see *what event caused every big candle*.
5. **Honest Real-Data-Only Smart Money (`SmartMoneyPage.tsx`):**
   - **Tab 1 — Live SEC 8-K Material Events:** Decoded real-time corporate bombshells (Item 5.02 exec exits, 4.02 restatements, 1.05 cyber breaches, 2.02 earnings, 1.01 M&A) with direct EDGAR filing links.
   - **Tab 2 — SEC Form 4 Insider Trades:** Real open-market buys/sells for your tracked universe, highlighting **Cluster Buys** (`>=2` distinct insiders buying within 14 days).
   - **Tab 3 — Institutional 13F Funds (On-Demand Real EDGAR):** Clicking any of the 12 tracked funds (`Berkshire Hathaway`, `Pershing Square`, `Coatue`, etc.) or viewing a stock's Institutional tab triggers a live rate-limited `data.sec.gov` 13F fetch cached 24h in SQLite — zero fake rows!
   - **Permanently Cut (Zero Clutter):** Remove the entire `projections` module (both fake Short-Term Trajectory AND Statistical Volatility Cone — owner explicitly prefers real catalysts & filings over projection envelopes), fake Congressional trades, fake Wall Street analyst targets, and fake social sentiment bars.
6. **Context-Aware Gemini AI Research Assistant (Quota-Safe):**
   - Floating spring `GlassSheet` on Web/Mobile PWA + Discord `/why <symbol>` command, wired to server-side function tools:
     - `get_quote_and_fx`, `get_historical_performance`, `get_portfolio_summary`, `get_critical_triage_feed`, `get_company_news`, `get_sec_8k_events`, `get_insider_trades`, `get_institutional_holdings`, `get_upcoming_calendar`.
   - Always respects `GeminiQuotaGovernor`, displays remaining free-tier chat queries subtly in the sheet footer, and supports toggling **Google Search Grounding** for live breaking verification.

---

# Section 7 — Custom Native "Liquid Glass" Mini-Engine & Organic Bubble UI Design System

> **Designer Mandate from User:**
> *"Improve the UI elements too by implementing a Liquid Glass-like system — so not just a basic TypeScript token file, a native custom mini-engine if you wanna call it that implements Liquid Glass-like animations and visuals throughout the whole webapp, implementing bubbles or circles instead of squares. You're also the designer here — basically make it look less AI and more professional and human, with NOT that dark and contrasty look for the UI as it currently is."*

## 7.1 Design Philosophy: "Daylight Mist" & Human Craft (Zero AI Clichés)

Move completely away from V1's cold, harsh `#0B0C0E` hacker-terminal look. Meridian V2 is inspired by **Apple iOS 26 / visionOS Liquid Glass**, **Dieter Rams / Braun industrial calm**, **Craft Docs**, and **Wealthsimple's editorial warmth**:

- **Light-First Default Theme ("Daylight Mist"):**
  - **Ambient Canvas:** Soft pearl-alabaster gradient mist (`#EDF2F7` → `#F6F8FB` → `#EAEFF5`) with ultra-delicate moving glass-refraction caustics in pale cool silver, warm cloud white, and barely-there mineral sky (`opacity <= 0.18`).
  - **Glass Vessel Fill:** Translucent frosted pearl `rgba(255, 255, 255, 0.58)` (elevated `0.74`) over `backdrop-filter: blur(22px) saturate(155%)`.
  - **Glass Rim & Optics:** Crisp top-edge specular light reflection `inset 0 1px 0 rgba(255, 255, 255, 0.88)`, soft bottom ambient bounce `inset 0 -1px 0 rgba(164, 182, 206, 0.25)`, and diffused multi-layered shadow `0 12px 32px -12px rgba(24, 39, 64, 0.10), 0 2px 6px rgba(24, 39, 64, 0.04)`.
  - **Typography Ink (Warm Slate — Never Pure `#000`):** Primary `#182230`, Secondary `#536275`, Muted `#7C8B9E`.
  - **Human Financial Accents (Muted, Refined, High-Legibility):**
    - Positive / Gain: **Mineral Sage** `#15805B` (soft tint pill `rgba(21, 128, 91, 0.11)`)
    - Negative / Loss: **Terracotta Coral** `#C9423B` (soft tint pill `rgba(201, 66, 59, 0.11)`)
    - Primary Interactive Accent: **Nordic Cerulean** `#2563A6` (NEVER electric neon cyan or AI indigo-purple!)
    - Critical / Caution: **Warm Ochre Amber** `#B7721B`
- **Soft Dark Mode Option ("Twilight Slate"):**
  - Never `#000000` or `#0B0C0E`! Uses calming Nordic evening slate canvas `#191F2B` → `#202736`, frosted smoky quartz vessels `rgba(38, 47, 63, 0.56)`, specular frosted edge `inset 0 1px 0 rgba(255, 255, 255, 0.14)`, warm alabaster ink `#E8EEF5`, and muted sage `#43B88C` / soft coral `#E36B64`.
- **Banned AI Visual Tropes (Strictly Forbidden):**
  - NO purple-to-cyan/pink gradients (`from-indigo-500 via-purple-500 to-cyan-400`).
  - NO glowing neon box-shadows (`box-shadow: 0 0 25px #00f0ff`).
  - NO pitch-black high-contrast dark mode defaults.
  - NO sharp `2px`/`4px` square boxes or boxy treemap grids.
  - NO fake glass where text readability drops below WCAG AA `4.5:1`.
- **Typography:**
  - UI & Headings: `Plus Jakarta Sans` (or `Inter` fallback) with optical tight display tracking (`-0.02em`) and generous whitespace.
  - Financial Numbers & Tickers: `JetBrains Mono` / `SF Mono` with mandatory `font-variant-numeric: tabular-nums lining-nums` so ticking prices never jitter horizontally.

## 7.2 Architecture of the Custom Native "Liquid Glass" Mini-Engine (`apps/web/src/engine/liquidGlass/`)

This MUST be a **genuine, self-contained, zero-heavy-dependency client runtime** (no bloated Three.js bundle — pure TypeScript + shared `requestAnimationFrame` physics solver + SVG Optical Refraction Pipeline + Canvas2D Ambient Caustics + CSS Houdini/Custom Property Bus), engineered specifically to stay silky 60fps on both desktop and mobile PWA!

### Module Breakdown (`apps/web/src/engine/liquidGlass/`)

```text
apps/web/src/engine/liquidGlass/
├── types.ts                # SpringPreset, GlassSurfaceConfig, QualityTier, PointerFieldState
├── spring.ts               # Exact damped harmonic oscillator (semi-implicit Euler / RK4 sub-stepped)
│                           # Presets: 'droplet' (bouncy gel), 'vessel' (calm mass), 'snappy' (pill switch), 'sheet' (fluid modal)
├── engine.ts               # Singleton LiquidGlassEngine orchestrator:
│                           # • Single shared rAF loop (zero React re-renders per frame!)
│                           # • Automatically pauses when document.hidden === true or all springs settle (0% idle CPU!)
│                           # • Tracks global smoothed pointer position, pointer velocity vector, & scroll momentum
│                           # • Manages registered DOM nodes & writes transform/CSS-vars directly in one batched write phase
├── optics.ts               # Pointer-relative Fresnel specular angle & distance attenuation math:
│                           # • Computes per-surface --lg-px, --lg-py, --lg-rim-angle, --lg-highlight-alpha, --lg-tilt-x/y
│                           # • Computes velocity-driven droplet stretch (squash & stretch along motion axis!)
├── qualityTier.ts          # Runtime hardware & motion governor:
│                           # • Respects prefers-reduced-motion AND user override in app_settings
│                           # • Measures rolling rAF frame budget; auto-steps 'ultra' -> 'balanced' -> 'reduced'
│                           #   if 3 consecutive seconds average >22ms/frame (protects older phones & laptops)
├── contrast.ts             # WCAG AA adaptive backdrop scrim & ink opacity guard across Daylight Mist & Twilight Slate
├── GlassFilterDefs.tsx     # Mounted once at App root: hidden <svg> declaring calibrated optical refraction filters:
│                           # • #lg-refract-subtle: subtle liquid edge displacement (feTurbulence + feDisplacementMap)
│                           #   applied to frosted orb/pill rims & hover lenses
│                           # • #lg-goo-droplet: clean alpha-threshold metaball merge filter (feGaussianBlur +
│                           #   feColorMatrix) used for liquid pill droplet transitions & cluster bubbles!
│                           # • #lg-specular-rim: crisp feSpecularLighting edge refraction sheen
├── AmbientMistCanvas.tsx   # Ultra-lightweight (<3% GPU) Canvas2D living mist backdrop rendered behind the app:
│                           # • 4 slow-drifting translucent soft pearl/cloud/mineral-sky refractive light blobs
│                           # • Reacts subtly to scroll velocity and market mood (imperceptibly warmer/cooler tint)
│                           # • Renders at 0.25x CSS resolution + smooth upscale for near-zero GPU cost; disabled on 'reduced' tier
├── useLiquidSpring.ts      # Hook binding any ref to physics-driven scale, translate, and gel-press squash/release
├── useSpecularSurface.ts   # Hook registering a GlassVessel/GlassOrb with the Fresnel specular highlight & subtle magnetic pull
└── useDropletMorph.ts      # Hook powering liquid droplet indicator travel across GlassPillDock & GlassSegmentedPill
                            # (stretches horizontally proportional to spring velocity as it glides between pill targets,
                            #  then snaps & wobbles softly into a smooth pill around the active item!)
```

### Key Technical Specifications for the Mini-Engine
1. **Zero Per-Frame React Re-renders:** Every physics spring (`position`, `velocity`, `target`) and pointer specular coordinate mutates DOM `element.style.transform` and CSS custom properties (`--lg-px`, `--lg-py`, `--lg-sheen`, `--lg-stretch-x`, `--lg-stretch-y`) directly inside `engine.ts`'s batched `rAF` commit pass. React only mounts/unmounts registrations and passes target values.
2. **True Optical Edge Refraction Without Hurting Readability:**
   - Apply the SVG `#lg-refract-subtle` optical rim / specular sheen exclusively to the **glass perimeter shell, orbs, pill docks, and active droplet indicator** — NEVER distort the interior chart canvas or tabular financial figures!
   - Every `GlassVessel` hosting a chart or data table features an inner **"Calm Reading Well"** (`rgba(255,255,255,0.45)` in Daylight / `rgba(22,28,39,0.45)` in Twilight with crisp `18px` radius) so prices, candlesticks, and filings are effortless to scan.
3. **Organic Physical Interactions:**
   - **Gel Press:** Pressing any `GlassButton`, `GlassOrb`, or `GlassVessel` compresses smoothly (`scale: 0.965`) with immediate haptic-like damped spring rebound (`stiffness: 380, damping: 22`) on release.
   - **Liquid Droplet Morph:** Clicking between tabs in `GlassPillDock` or ranges (`1D` → `1Y`) in `GlassSegmentedPill` launches a luminous translucent glass droplet from the previous pill's bounding rect to the new pill's rect, dynamically stretching its horizontal axis (`1 + min(|vx| * 0.00035, 0.28)`) mid-flight and settling with a delicate elastic wobble.
   - **Orb Magnetism:** Circular `GlassOrb` widgets subtly lean (`<= 3px`) toward the pointer while rotating their Fresnel highlight ring around the circumference.
4. **Tiered Fallback Guarantees:**
   - `ultra`: Full `backdrop-filter`, Fresnel specular ring, liquid droplet squash-stretch, SVG refraction/goo filters, and slow `AmbientMistCanvas`.
   - `balanced`: `backdrop-filter`, spring physics & droplet morph, static specular rim, simplified CSS mist gradient (no SVG displacement filter).
   - `reduced` (auto-enabled on `prefers-reduced-motion: reduce`): Crisp frosted translucent surfaces with instant transitions, zero bounce/caustic animation, identical organic circular/pill geometry.

## 7.3 Organic Circular, Bubble & Pill Component System (`apps/web/src/components/glass/`)

Replace rigid rectangular grids with a **cohesive organic geometry grammar** (`24px`–`32px` continuous-curvature vessels + `9999px` capsules + `50%` true circles):

1. **`BubbleMarketMap.tsx` (Replaces square `SectorHeatmap.tsx`!):**
   - Visualizes the Top 100 stocks (or filtered sector/watchlist) as an **interactive physics-packed field of circular Liquid Glass bubbles**!
   - **Circle Area** encodes Market Cap (square-root scaled with readable minimum radius so smaller caps remain clickable).
   - **Soft Glass Fill Tint** encodes % daily change (subtle frosted Sage tint for gainers, frosted Coral tint for decliners, neutral Pearl mist for flat — never loud solid red/green neon blocks!).
   - **Built-in Force-Directed Circle Packing Solver** (pure deterministic TypeScript relaxation pass + spring transitions when switching between `All Market`, `Watchlist`, or `Sector Cluster` grouping — zero heavy D3 bloat!).
   - **Interactive Behavior:** Hovering a bubble gently expands it via `useLiquidSpring`, pushing neighboring bubbles outward slightly like floating water droplets, revealing ticker, USD+CAD price, and % move; clicking opens `StockDetailPage` (or quick-peek `GlassSheet`).
   - **Mobile Adaptation:** Cleanly adapts to a responsive bubble cluster / scrollable circular orb cloud on narrow phone screens.
2. **`GlassPillDock.tsx` (Replaces boxy fixed dark sidebar!):**
   - **Desktop:** A floating frosted horizontal **capsule dock** centered near the top (`border-radius: 9999px`, floating `14px` off the top edge with soft ambient shadow) holding the 6 clean routes: `Overview`, `Radar` (Critical News), `Portfolio`, `Smart Money`, `Watchlist`, `Settings` — with the **Liquid Droplet active indicator** gliding fluidly between items.
   - **Mobile PWA:** Docks cleanly to the bottom thumb zone as a floating iOS-style Liquid Glass pill bar with `env(safe-area-inset-bottom)` padding so using Meridian on your phone Home Screen feels genuinely native.
3. **`GlassOrb.tsx` (Circular Telemetry Bubbles):**
   - True circular translucent glass orbs (`aspect-ratio: 1 / 1`, `border-radius: 50%`) with subtle SVG circular progress arcs around their rims:
     - **Market Clock Orb:** Radial arc showing progress through the current NYSE/NASDAQ trading session (`Open • 3h 14m left` / `After-Hours` / `Closed`).
     - **USD/CAD FX Orb:** Live Bank of Canada rate inside a clean pill-orb toggle (`USD ⇄ CAD` one-tap currency switch!).
     - **Gemini Free Quota Orb:** Circular radial ring showing remaining daily free-tier calls (`94% free`) — glows warm amber only if below 20%.
     - **Server Pulse Orb:** Tiny breathing status bead (green/amber/coral) linking to Broken-Laptop Server Health & Discord Bot status.
     - **Portfolio Health Orb:** Large centerpiece circular allocation ring on `PortfolioPage` & `MarketOverviewPage` showing CAD/USD value + today's delta in the hollow center.
4. **`GlassVessel.tsx`:**
   - Primary sculpted container (`rounded-[28px]`) with pointer-tracked specular rim, optional inner reading well for crisp tables/charts, and generous padding (`20px–28px`).
5. **`GlassSegmentedPill.tsx`:**
   - Capsule selector (`rounded-full`) powered by `useDropletMorph` for chart ranges (`1D`, `5D`, `1M`, `6M`, `YTD`, `1Y`, `5Y`), severity filters (`All`, `Critical`, `High`), and Smart Money tabs (`8-K Filings`, `Insiders`, `13F Funds`).
6. **`GlassSheet.tsx`:**
   - Spring-animated floating Liquid Glass drawer/modal (`rounded-[32px]`) for the **Gemini AI Assistant**, **`Cmd+K` Search Lens**, and **Quick Add Position / Watch Topic** dialogs.

---

# Section 8 — Complete V2 API, WebSocket, Shared Contract & Environment Specification

## 8.1 V2 REST API Surface (Single-Owner, Zero Auth Bloat)

| Method & Endpoint | Purpose | Notes |
|---|---|---|
| `GET /api/health` | Basic liveness probe | `{ ok, uptimeSec, dbOk, discordConnected, marketStatus }` |
| `GET /api/server/health` | Detailed Broken-Laptop Telemetry | RAM RSS, heap, CPU load avg, DB file bytes, last backup time, feed freshness map (`yahoo`, `boc`, `rss`, `sec`), Discord bot latency, and `GeminiQuotaStatus`. |
| `POST /api/server/backup` | Trigger immediate SQLite hot backup (`VACUUM INTO`) | Returns backup filename & size. |
| `GET /api/server/quota` | Live Gemini Free-Tier Quota breakdown | Triage vs. Chat vs. Discord counts + reset countdown to midnight PT. |
| `GET /api/market/overview` | Top movers, sector aggregates, market status, live USD/CAD FX | Strictly real quotes + `provenance`. |
| `GET /api/market/tickers` | Top 100 universe with live quotes + market caps (for `BubbleMarketMap`) | Includes `provenance` & `asOf`. |
| `GET /api/market/tickers/:symbol` | Company profile + live quote + entity-graph executives + owned position (if any) | Real data only. |
| `GET /api/market/tickers/:symbol/history?range=1Y` | Real 5Y Yahoo OHLCV bars + SMA50/200 + max drawdown + **Catalyst Event Markers** | Never synthetic! |
| `GET /api/macro` | Free Investing.com Macro Pulse Strip (`^GSPC`, `^IXIC`, `^DJI`, `^GSPTSE`, `^TNX`, `^VIX`, `GC=F`, `CL=F`, `DX-Y.NYB`, `BTC-USD`, `USD/CAD`) | Cached & streamed over WS. |
| `GET /api/news` | Verified live RSS/filing news feed (filterable by `ticker`, `source`, `sentiment`, `impactTag`) | Zero fake fallback items! |
| `GET /api/triage/feed` | AI Critical News Radar (`?severity=CRITICAL\|HIGH\|MEDIUM&watchlistOnly=true`) | Includes `whyItMatters`, `matchedEntities`, `catalystType`, `priceContext`, `dispatchedToDiscord`. |
| `POST /api/triage/:id/feedback` | Submit `{ action: 'useful' \| 'false_alarm' \| 'mute_6h' }` | Syncs directly with `noise_blocklist` & `alert_cooldowns` (same logic as Discord buttons!). |
| `POST /api/triage/test-discord` | Send a sample test embed to Discord `#server-health` | Lets owner verify Discord setup from Settings UI. |
| `GET /api/smart-money/8k` | Live decoded SEC Form 8-K material filings (`?symbol=NVDA`) | Real EDGAR Atom + Item labels. |
| `GET /api/smart-money/insiders` | Real SEC Form 4 insider trades (`?symbol=&clusterOnly=true`) | Zero fake fallback! |
| `GET /api/smart-money/funds` & `/funds/:fundId` | Real lazy-fetched SEC 13F institutional portfolios (cached 24h) | Shows real filing date & 45-day SEC lag notice. |
| `GET /api/smart-money/tickers/:symbol` | Real Form 4 + 8-K + cached/lazy 13F for a ticker | Zero fake Congress trades! |
| `GET /api/calendar` | Upcoming earnings dates for Top 12 + Watchlist/Portfolio + FOMC/CPI/Jobs/BoC macro dates | Powers circular Countdown Orbs! |
| `GET /api/settings` & `PUT /api/settings` | Single-owner app settings (theme, glassQuality, currency, Discord alert profile/categories, quiet hours, anomaly thresholds) | Replaces `/api/user/settings`. |
| `GET /api/watchlist`, `PUT /api/watchlist`, `POST /api/watchlist/add-custom` | Single-owner watchlist CRUD, per-stock `alert_sensitivity` (`siren`/`normal`/`silent`), and dynamic custom US/TSX/ETF ticker onboarding | Replaces `/api/user/watchlist`. |
| `GET /api/portfolio`, `PUT /api/portfolio/:symbol`, `DELETE /api/portfolio/:symbol` | Personal portfolio holdings + real-time dual-currency USD/CAD P&L | New in V2. |
| `GET /api/topics`, `POST /api/topics`, `DELETE /api/topics/:id` | Custom executive/supply-chain/macro watch topics (merged with `entity-graph.json`) | New in V2. |
| `GET /api/noise-blocklist`, `POST /api/noise-blocklist`, `DELETE /api/noise-blocklist/:id` | View/edit self-trained clickbait & noise blocklist | New in V2. |
| `GET /api/alerts`, `POST /api/alerts`, `DELETE /api/alerts/:id`, `POST /api/alerts/:id/read` | Single-owner alert rules + triggered alert history | Replaces `/api/user/alerts`. |
| `GET /api/search?q=` | Unified search across tickers, macro symbols, 13F funds, **C-suite executives** (`"Jensen Huang"` → `NVDA`), and custom topics | Removes politicians. |
| `POST /api/chat/stream` & `POST /api/chat/suggestions` | Quota-governed Gemini AI SSE streaming chat + contextual prompt suggestions | Respects `GeminiQuotaGovernor`. |

*(Optional Single-Passphrase Gate: Only active if `SERVER_ACCESS_TOKEN` is set in `.env` — adds `POST /api/unlock` and `GET /api/unlock/status` to set an `HttpOnly` cookie; when unset, all routes are immediately accessible with zero prompts.)*

## 8.2 V2 WebSocket Events (`/ws`)

- `quote`: `{ type: 'quote', data: Quote[] }`
- `fx`: `{ type: 'fx', data: FxRate }`
- `triage_pending`: `{ type: 'triage_pending', data: PendingTriageCard }` (immediately inserts incoming news into the open News Radar with the circular Liquid Glass `"Analyzing..."` spinner!)
- `triage_complete`: `{ type: 'triage_complete', data: NewsTriageRecord }` (smoothly morphs the circular spinner into Severity, Impact, Relevancy %, Surprise Factor, Time Horizon, Corroboration & Why It Matters!)
- `anomaly`: `{ type: 'anomaly', data: PriceAnomalyEvent }`
- `state_sync`: `{ type: 'state_sync', domain: 'watchlist' | 'portfolio' | 'settings' | 'topics' | 'calendar' }` (so edits made via Discord `/watch` or `/portfolio` instantly update the open Web UI!)
- `quota_update`: `{ type: 'quota_update', data: GeminiQuotaStatus }`

## 8.3 Clean V2 `.env.example` (\$0 Ubuntu + Tailscale Budget Only)

```dotenv
# ==============================================================================
# MERIDIAN V2 — $0 Broken-Laptop (Ubuntu) Personal Market Intelligence Server
# ==============================================================================

# Server & Ubuntu Coexistence Runtime
NODE_ENV=production
HOST=127.0.0.1
PORT=4100
SQLITE_PATH=./data/meridian.db
SERVE_STATIC_WEB=true
# Your private Tailscale Serve HTTPS URL (used for one-tap deep links inside Discord alerts!)
# Example: https://ubuntu-laptop.your-tailnet.ts.net:8443
PUBLIC_BASE_URL=

# Google Gemini API — FREE TIER (Get key at https://aistudio.google.com/apikey)
GEMINI_API_KEY=
GEMINI_TRIAGE_MODEL=gemini-2.5-flash-lite
GEMINI_CHAT_MODEL=gemini-2.5-flash
GEMINI_DAILY_CAP_TRIAGE=400
GEMINI_DAILY_CAP_CHAT=150
GEMINI_MAX_RPM=10

# Discord Bot Sentinel — FREE (Create at https://discord.com/developers/applications)
DISCORD_BOT_TOKEN=
DISCORD_GUILD_ID=
DISCORD_OWNER_USER_ID=
DISCORD_CHANNEL_CRITICAL=
DISCORD_CHANNEL_WATCHLIST=
DISCORD_CHANNEL_FILINGS=
DISCORD_CHANNEL_HEALTH=

# Free Official Data Feeds (No paid keys required!)
# SEC EDGAR requires a descriptive User-Agent with your contact email (free & mandatory per SEC policy)
SEC_EDGAR_USER_AGENT=MeridianPersonalServer/2.0 (your-email@example.com)

# Optional $0 Free-Tier Enhancer (NOT required — Yahoo v8 works out of the box)
# If set, unlocks real-time 50-ticker US WebSocket ticks
FINNHUB_API_KEY=
```

---

# Section 9 — Phased Implementation Roadmap, Verification Suite & Acceptance Criteria

The implementing AI should execute V2 in **6 disciplined phases**, running `npm run typecheck` and `npm test` after every phase so the workspace stays continuously green:

### Phase 1 — Prune Bloat, Remove Accounts & Establish Single-Owner SQLite Core
- Delete: `apps/backend/src/storage/postgres.ts`, `apps/backend/db/schema.postgres.sql`, `docker-compose.yml`, `apps/backend/src/adapters/market/{polygon,fallback}.ts`, `apps/backend/src/adapters/news/{marketaux,fallback}.ts`, `apps/backend/src/adapters/sec/{congress,fallback}.ts`, `apps/backend/src/pipelines/projections/shortTerm.ts`, `apps/web/public/sw-push.js`, `apps/web/src/components/smartMoney/CongressTable.tsx`, `apps/web/src/components/charts/{SectorHeatmap,ShortTermTrajectoryChart}.tsx`.
- Uninstall dead packages: `pg`, `@types/pg`, `ioredis`, `web-push`, `@types/web-push`. Install `discord.js` (and lightweight SVG→PNG rasterizer like `@resvg/resvg-js` for Discord `/quote` & `[5D Chart]` images).
- Refactor `packages/shared/src/types/*` and add `packages/shared/data/entity-graph.json` + `macro-symbols.json`.
- Upgrade `apps/backend/src/storage/sqlite.ts` to the V2 schema with automatic migration (drops deprecated tables cleanly, adds `data_source` check to purge legacy synthetic OHLCV rows, adds `VACUUM INTO` rolling backup + nightly pruning).
- Replace `userService.ts` / `routes/user.ts` with single-owner `ownerStateService.ts` / `routes/owner.ts` (`/api/settings`, `/api/watchlist`, `/api/portfolio`, `/api/alerts`, `/api/topics`, `/api/noise-blocklist`).
- Wire Express static serving of `apps/web/dist` in single-process production mode.

### Phase 2 — Real Data Only, Adaptive Broken-Laptop Scheduler, Macro Strip & Anomaly Engine
- Fix `backfill.ts` (`--force` + auto-detect & replace synthetic bars with genuine Yahoo Finance v8 5-year history).
- Implement `apps/backend/src/adapters/market/yahoo.ts` macro quotes (`GET /api/macro`) + adaptive 3-regime scheduler (`scheduler.ts`) with market-hours pacing & overnight sleep.
- Implement `apps/backend/src/pipelines/market/anomaly.ts` (rolling 15-min `%` move & relative-volume spike detector).
- Upgrade `apps/backend/src/adapters/sec/edgar.ts` with real-time **SEC 8-K Item Code Decoder** (`1.01`, `1.05`, `2.02`, `4.02`, `5.02`) and lazy on-demand real 13F fetching for all 100 tickers & 12 funds.
- Remove fake analyst target generation from `projections/analyst.ts` and rename `longTerm.ts` → `volatilityCone.ts`.

### Phase 3 — Dynamic Critical News Intelligence Pipeline & `GeminiQuotaGovernor`
- Upgrade `apps/backend/src/adapters/news/rss.ts` with `feed_etag_cache` (`ETag` / `If-Modified-Since` → `304 Not Modified`), dynamic per-ticker + per-executive **Google News RSS**, **Yahoo per-ticker RSS**, and **PR Newswire**.
- Build `apps/backend/src/ai/quotaGovernor.ts` (SQLite-persisted Pacific-Time RPD + sliding RPM budgeter with 70/30 triage-priority protection).
- Build the 3-Stage Critical News Funnel (`apps/backend/src/pipelines/news/triage/{dedup,preScorer,geminiTriage,cooldown}.ts`):
  - Stage 0 dedup + `noise_blocklist`
  - Stage 1 local scorer (`0–100`) using `entity-graph.json` + `custom_watch_topics` + Portfolio/Watchlist boosts + executive-conduct/governance/legal/8-K catalyst lexicon
  - Stage 2 6-second micro-batched Gemini Free-Tier structured JSON classifier (`gemini-2.5-flash-lite` → `gemini-2.5-flash` → heuristic safety net)
  - Stage 3 cluster cooldown & severity escalation
- Wire `PriceAnomalyEvent` directly into an out-of-band targeted news + Gemini Search Grounding sweep.

### Phase 4 — Two-Way Discord Bot Sentinel (`apps/backend/src/discord/`)
- Build `bot.ts`, `embeds.ts`, `commands.ts` (`/quote`, `/why`, `/watch`, `/portfolio`, `/digest`, `/mute`, `/server`), `interactions.ts` (`[Deep Dive]`, `[5D Chart]`, `[Mute Story 6h]`, `[False Alarm — Train Filter]`), `chartRenderer.ts`, and `watchdog.ts`.
- Verify bidirectional sync: running `/watch add AMD` or clicking `[False Alarm]` in Discord immediately updates SQLite and pushes a `state_sync` frame to the live Web UI.
- Verify graceful boot when `DISCORD_BOT_TOKEN` is omitted.

### Phase 5 — Custom Native "Liquid Glass" Mini-Engine & Complete Organic UI Redesign
- Build `apps/web/src/engine/liquidGlass/*` (`spring.ts`, `engine.ts`, `optics.ts`, `qualityTier.ts`, `contrast.ts`, `GlassFilterDefs.tsx`, `AmbientMistCanvas.tsx`, `useLiquidSpring.ts`, `useSpecularSurface.ts`, `useDropletMorph.ts`).
- Build `apps/web/src/components/glass/*` (`GlassVessel`, `GlassOrb`, `GlassPillDock`, `GlassSegmentedPill`, `GlassSheet`, `GlassBadge`, `GlassButton`, `BubbleMarketMap`).
- Rewrite `tokens.css`, `tailwind.config.ts`, `AppShell.tsx`, and all pages (`MarketOverviewPage`, `StockDetailPage`, `NewsPage` [Critical Radar], `PortfolioPage`, `SmartMoneyPage`, `FundProfilePage`, `WatchlistAlertsPage`, `SettingsPage`) in **Daylight Mist** (default) + **Twilight Slate** (soft dark).
- Enhance `HistoricalChart.tsx` with clickable circular Catalyst Event Bubbles (8-K, Insider, Critical News) inside a crisp non-distorted inner reading well.
- Remove every trace of login/register UI, `X-Client-Id`, Web Push, Congress tables, fake analyst targets, and square treemap heatmaps.

### Phase 6 — Comprehensive Automated Tests, Visual QA & Broken-Laptop Ops Docs
- **Unit & Integration Test Suite (`npm test` must pass 100%):**
  1. **Zero-Fake-Data Audit Tests:** Assert that when live feeds return empty or fail, the API returns cached real data or empty arrays with `provenance: 'unavailable'` — NEVER fabricated headlines, analysts, or holdings.
  2. **3-Stage Critical News Funnel Tests:** Feed realistic test cases including *"Report: Jensen Huang faces governance probe"* (without `NVDA` in headline!), *"3 Stocks Better Than Nvidia"* (must drop at Stage 0/1 with 0 Gemini calls!), SEC 8-K `Item 5.02` & `Item 4.02`, and duplicate syndication across 4 outlets (must fire 1 Discord alert and suppress spam).
  3. **`GeminiQuotaGovernor` Tests:** Verify Pacific-Time daily reset, RPM throttling, 70/30 triage reservation, and automatic heuristic fallback when quota is exhausted.
  4. **Discord Formatter & Interaction Tests:** Verify Embed generation with portfolio dollar impact, cooldown muting, and `[False Alarm]` blocklist learning.
  5. **Liquid Glass Physics Engine Tests:** Verify damped harmonic oscillator convergence, zero-CPU sleep when settled or `document.hidden`, quality-tier fallback on `prefers-reduced-motion`, and circle-packing non-overlap invariants in `BubbleMarketMap`.
  6. **Single-Process Smoke Test (`npm run smoke`):** Builds `shared` + `backend` + `web`, starts single `node apps/backend/dist/index.js` on one port, verifies SPA HTML delivery, REST endpoints, WebSocket frames, and clean shutdown.
- **Visual QA Verification (Desktop `1440x900` + Mobile PWA `390x844` in BOTH `Daylight Mist` and `Twilight Slate`):**
  - Confirm zero console errors, zero horizontal overflow, WCAG AA text contrast on all glass surfaces, crisp tabular numerals on live ticks, smooth bubble map hover physics, liquid droplet nav morphing, and zero AI purple/neon clichés.
- **Broken-Laptop Ops Files & Documentation:**
  - Create `ops/ecosystem.config.cjs`, `ops/meridian.service`, `ops/install-windows-task.ps1`, update `start-meridian.ps1`, and rewrite `README.md` + `DESIGN_GUIDE.md` + `DECISIONS.md`.

---

## Final Acceptance Checklist (Definition of Done for the Implementing AI)

- [ ] **Zero Fake Data:** Searching the entire non-test codebase yields zero fabricated news items, zero fake analyst names/targets, zero fake 13F/Form 4 rows, zero synthetic OHLCV bars, and zero Congress trades.
- [ ] **Real 5Y History Match:** Opening `AAPL`, `NVDA`, or `MSFT` shows 5-year Yahoo OHLCV history whose latest close matches the live Yahoo quote.
- [ ] **Zero Account System:** Zero login/register UI, zero `users` table, zero JWT/password code, zero `X-Client-Id` headers.
- [ ] **Broken-Laptop Ready:** Single command (`npm run build && npm run start:server`) serves API + WebSocket + Discord Bot + Installable PWA on one port (`:4000`) under `250 MB` RAM, with SQLite WAL, nightly `VACUUM INTO` rolling backups, and adaptive market-hours sleep.
- [ ] **Dynamic Critical News → Discord Sentinel:** Breaking executive/scandal/8-K/anomaly stories (like `"Jensen Huang"` affecting `NVDA`) flow dynamically through Stage 0 → Stage 1 → micro-batched Gemini Free Tier → Discord rich embed with interactive buttons, staying well within $0 Gemini free-tier quotas.
- [ ] **Authentic Liquid Glass & Organic UI:** Custom physics + optical refraction mini-engine (`apps/web/src/engine/liquidGlass/`) powers Daylight Mist (default light) & Twilight Slate (soft dark) with `BubbleMarketMap`, `GlassOrb`, `GlassPillDock` liquid droplet morphing, and sculpted capsule vessels — calm, human-crafted, and indistinguishable from a native boutique financial app on phone Home Screen.

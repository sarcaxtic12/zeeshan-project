# Meridian V2 — Exhaustive AI Project Handbook & Living Architecture Reference

> **Current App Version:** `v0.7.0` → next release (auto-bumped by CI/CD on every push to `master`)
> **Last Updated:** `2026-11-29`
> **Handbook facts last verified against code:** `2026-11-29` (`v0.7.0` + Stage-2 Critical News Triage, waitlist auth & `/admin` console)
> **Repository:** `https://github.com/sarcaxtic12/zeeshan-project.git` (Private, default branch: `master`)
> **Production Server:** `labserver` (`ssh lab` / `ssh -p 4422 hyder@10.0.0.180`, LAN URL `http://10.0.0.180:4100`)

## Table of Contents

- [0. AI Operating Protocol](#0-ai-operating-protocol)
- [1. High-Level System Overview & Why It Is Built This Way](#1-high-level-system-overview--why-it-is-built-this-way)
- [2. Monorepo Workspace Map](#2-monorepo-workspace-map)
- [3. Shared Layer Deep Dive (`packages/shared`)](#3-shared-layer-deep-dive-packagesshared)
- [4. Backend Deep Dive (`apps/backend`)](#4-backend-deep-dive-appsbackend)
- [5. Frontend Deep Dive (`apps/web`)](#5-frontend-deep-dive-appsweb)
- [6. Recipes: How to Add Common Things](#6-recipes-how-to-add-common-things)
- [7. External Services, Key Dependencies & Official Docs](#7-external-services-key-dependencies--official-docs)
- [8. CI/CD Pipeline & Automatic Semantic Versioning](#8-cicd-pipeline--automatic-semantic-versioning)
- [9. Production Home Server (`labserver`) Operations Guide](#9-production-home-server-labserver-operations-guide)
- [10. Bug-Tracing & Debugging Playbook](#10-bug-tracing--debugging-playbook)
- [11. Local Development, Testing & Verification Commands](#11-local-development-testing--verification-commands)
- [12. GitHub CLI Quick Checks](#12-github-cli-quick-checks-windows-gh-already-authenticated-as-sarcaxtic12)
- [13. Known Drift, Tech Debt & Open Questions](#13-known-drift-tech-debt--open-questions)
- [14. Research Log](#14-research-log)
- [15. Living Change Log](#15-living-change-log-every-ai-must-append-here-on-every-change)

---

## 0. AI Operating Protocol

> [!WARNING]
> **This handbook may not be accurate or up to date.** It (and `AGENTS.md`, `README.md`, `DECISIONS.md`, `DESIGN_GUIDE.md`, and the `PROJECT_PROMPT*.md` files) was written by earlier AI sessions and can drift from reality: files get renamed, counts change, versions bump, and server state moves. **Double-check everything against the actual code, config, git history, or live system before relying on it.** Use this document to know *where to look*, not as proof of *what is true*. When you find a mismatch, trust the code, fix the doc, and log it in §13 / §15.

Read these three mandatory rules and the operating sub-sections **before** touching a single file:

1. **STILL INSPECT THE ACTUAL PROJECT FILES BEFORE WORKING:**
   This handbook is designed to give you an instant, comprehensive head start so you can trace bugs and understand the entire system immediately. **However, you MUST still read the relevant source files directly before editing or making claims about code** — verify exact line-level implementation, discover anything added or nuanced outside this summary, and never guess file contents when you can read them.
2. **AUTO-UPDATE THIS HANDBOOK ON EVERY SINGLE CHANGE (NON-NEGOTIABLE):**
   **Every single time you make a change to this project — no matter how small the fix, how many prompts deep into a conversation you are, or whether the user reminded you — you MUST update `AI_PROJECT_HANDBOOK.md` before finishing your response.**
   - Update any affected sections (routes, functions, files, hooks, DB tables, env vars, CI/CD steps, server config, known gotchas, or version/date header).
   - Append a concise entry to **Section 15 (Living Change Log)** at the bottom of this file.
   - This keeps the document permanently accurate as the handoff source of truth for the next AI session.
3. **NEVER VIOLATE THESE HARD PROJECT INVARIANTS:**
   - **$0/month Operational Budget:** Free data feeds only (Yahoo Finance v8, Bank of Canada Valet FX, SEC EDGAR, Google News RSS, PR Newswire RSS) + Gemini API Free Tier only. Never add paid APIs or cloud databases.
   - **Strict Zero-Fake-Data Policy:** Zero synthetic OHLCV generators, zero mock quotes, zero fake news headlines, zero fake analysts, zero fake Congress trades. If a live feed fails, fall back strictly to real cached SQLite data marked `provenance: 'cached'` or honestly display `unavailable` / `—`.
   - **Local SQLite Auth & Remote Access Gate (Zero Auth-Provider Bloat):** Local username-only waitlist accounts stored in SQLite (`users` with `role`/`status`, `user_sessions`, `activity_logs`) with env-configured `ADMIN_USERNAME`/`ADMIN_SECRET`, DB-backed `HttpOnly` `meridian_session` cookies, per-user `user_id` scoping (`DEFAULT_USER_ID = 'default'` fallback for unauthenticated localhost/LAN API/Discord/smoke callers), and a remote-only `SERVER_ACCESS_TOKEN` passphrase gate for public Tailscale Funnel (bypassed on direct RFC-1918 LAN & direct loopback). Still $0/month, zero regular-user passwords, zero JWTs, and no Postgres/Redis/Docker-compose bloat — one SQLite WAL file (`./data/meridian.db`).
   - **Flat 2D Pill UI (Zero Liquid Glass Bloat):** The old `engine/liquidGlass` (blur, specular rims, JS springs, droplet morphing, ambient mist canvas) was **intentionally deleted** because it caused stutter, overlap, and toggle glitches. Keep all UI primitives flat 2D, pill-shaped, fast, zero `backdrop-filter`, zero JS physics loops.
   - **Ubuntu Laptop Coexistence:** `labserver` runs other services (notably `pihole-FTL` on ports `53/80/443`, Docker, Samba). Keep Meridian strictly on port `4100` (never `80/443/4422`), capped at `MemoryMax=350M`, `CPUQuota=40%`, `Nice=10`, `--max-old-space-size=256`.
   - **Never Commit Secrets:** Never write API keys, tokens, or passwords into `AI_PROJECT_HANDBOOK.md` or any tracked file. `.env` is gitignored.

### 0.1 First 5 Minutes (Read Order)
1. Read **§0–§2** of this handbook to align on invariants, source-of-truth rules, and workspace layout.
2. Check live git state in Windows PowerShell: `git status`, `git log --oneline -10`, and `git pull --ff-only origin master` (so local history includes the latest CI auto-bumped release commit).
3. Read the handbook section covering the area you will touch (§3 Shared, §4 Backend, §5 Frontend, §8 CI/CD, or §9 `labserver`).
4. Read the actual source files you plan to reference or modify.
5. Consult `DECISIONS.md` Part II (`ADR-V2-*`) only if you need the historical rationale behind an architectural decision.

### 0.2 Source-of-Truth Hierarchy
When documents disagree, always trust the higher-ranked source — then fix the lower-ranked one or record the discrepancy in **§13 (Known Drift)**:
1. **Actual code and config** (`packages/`, `apps/`, `scripts/`, `ops/`, `.github/workflows/ci.yml`, `package.json`) — always wins.
2. **This handbook (`AI_PROJECT_HANDBOOK.md`)** — living operational reference.
3. **`DECISIONS.md` Part II (`ADR-V2-*`)** — authoritative V2 architectural decision records.
4. **`README.md`, `DESIGN_GUIDE.md`, `PROJECT_PROMPT_V2.md`** — **partially STALE** (still mention deleted Liquid Glass blur/springs/droplets and `127.0.0.1` binding); use them only for broad product intent, color palette, and typography, never for UI implementation or deployment host binding.
5. **`PROJECT_PROMPT.md` and `DECISIONS.md` Part I** — historical V1 context only; ignore unless explicitly asked.

### 0.3 Know → Verify → Research → Build Workflow
1. **Know:** Use this handbook to locate modules, routes, hooks, tables, and operational constraints in seconds.
2. **Verify:** Read the real files. For anything not covered in this handbook, search the repo directly:
   - Windows PowerShell search (excludes `node_modules`/`dist` by targeting `src` or filtering):
     `Get-ChildItem -Recurse -File apps,packages | Where-Object { $_.FullName -notmatch 'node_modules|\\dist\\' } | Select-String -Pattern "YourPattern"`
   - Primary entrypoints to trace from: `packages/shared/src/index.ts`, `apps/backend/src/app.ts`, `apps/web/src/App.tsx`.
3. **Research (MANDATORY before building):** Before building any new feature, adding or upgrading a dependency, touching an external API, or changing security/CI/deploy:
   - Search online for current **official documentation**, **best practices**, **breaking changes**, **rate limits**, **terms of service**, and **security advisories** (see starting links in **§7**).
   - Prefer official vendor/library docs over blog posts, and **check publication/update dates** because AI model names, free-tier quotas, and SDK APIs change frequently.
   - Verify every proposed solution still satisfies the `$0` budget, Zero-Fake-Data, Single-Owner, Flat 2D UI, and `labserver` coexistence invariants.
   - Record key external findings and decisions in **§14 (Research Log)**.
4. **Build:** Make the smallest clean change that fits existing repo patterns, then complete the Definition of Done.

### 0.4 Definition of Done Checklist
Before considering any code change complete:
- Run the full verification pipeline from repo root (in PowerShell, check `$LASTEXITCODE` between steps):
  `npm run build -w @meridian/shared` → `npm run typecheck` → `npm run build` → `npm run test` → `npm run smoke` — all green.
- Add or update unit/integration tests for any changed behavior.
- Update affected sections of `AI_PROJECT_HANDBOOK.md` (including table/test counts if they changed) and prepend a concise entry to **§15 (Living Change Log)**.
- Use **Conventional Commit** messages when committing, because `scripts/auto-version.mjs` (**§8.1**) parses commit history to bump the app version (`feat:` → `minor`, `fix:` / `chore:` / `docs:` → `patch`, `!:` / `BREAKING CHANGE` → `major`).
- **Never commit or push to `master` without explicit user approval** — pushing to `master` triggers CI/CD auto-versioning and live production deployment to `labserver`.

### 0.5 When to Stop and Ask the User
Stop and ask the user before proceeding if a task involves:
- Any change that conflicts with a hard invariant (§0 rule 3).
- Introducing a paid API, paid hosting, or cloud database.
- Destructive SQLite schema changes or data migrations that could drop owner portfolio/watchlist/settings data.
- Any action on `labserver` beyond routine read-only diagnostics (`curl`, `systemctl status`, `journalctl`).
- Operations requiring interactive `sudo` on `labserver` (anything outside `/etc/sudoers.d/meridian-deploy`).
- Adding or rotating secrets / `.env` credentials (locally or on `labserver`).
- Ambiguous product intent or UX tradeoffs not resolved by existing code/ADRs.

### 0.6 Handbook Maintenance Rules
- Put volatile counts (SQLite tables, test totals) right alongside the command that re-verifies them (**§11**).
- Mark anything not directly verified in code as `(unverified)`.
- Delete or replace outdated claims instead of piling up contradictory notes.
- Never write secrets, tokens, or passwords into this handbook or any tracked file.
- **`AGENTS.md` vs. this handbook:** This handbook is updated on every change. `AGENTS.md` (the short entrypoint) is updated **only** when one of the triggers in its "When to Update This File" section applies (invariants, Definition of Done commands, commit/deploy policy, handbook location/section numbers, new mandatory AI workflow rules, or a factual error in it). After every task, check those triggers yourself — the owner will not prompt you.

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
| `apps/backend/` | `@meridian/backend` | Express REST API, WebSocket/SSE hub, `node:sqlite` WAL storage, in-memory cache, free market/FX/RSS/SEC adapters, 3-stage Critical News Funnel, Gemini quota governor, optional Discord bot, backfill/backup CLI scripts. |
| `apps/web/` | `@meridian/web` | React 18 + Vite 6 + Tailwind CSS + `vite-plugin-pwa` frontend. Flat 2D pill-shaped UI, dual USD/CAD pricing, interactive SVG charts, Bubble Market Map, Command Palette (`Ctrl/Cmd+K`). |
| `scripts/` | — | `auto-version.mjs` (automatic semantic versioner for CI/CD), `smoke.mjs` (E2E backend smoke test), `quickstart.mjs`. |
| `ops/` | — | `deploy-ubuntu.sh` (idempotent Ubuntu build/backup/systemd reload script), `setup-tailscale-remote.sh` (idempotent Tailscale HTTPS setup — default private Serve `:8443` with Funnel OFF, or opt-in `--funnel` on `:8443`/`:10000` guarded by `SERVER_ACCESS_TOKEN` — plus UFW `tailscale0` & 24/7 laptop power-hardening), `meridian.service` (systemd unit with coexistence resource caps), `setup-github-runner.sh` (GitHub self-hosted runner + scoped sudoers bootstrap), `ecosystem.config.cjs`, `install-windows-task.ps1`. |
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
  `market.ts`, `news.ts`, `smartMoney.ts`, `user.ts` (`UserRole`, `UserStatus`, `UserAccount`, `AuthSessionResponse`, `UnlockStatus`, `AdminUserSummary`, `AdminUsersResponse`, `ActivityEventType`, `ActivityLogEntry`, `AdminActivityLogsResponse`, `AppSettings`, `ServerHealthMetrics`, `GeminiQuotaStatus`, `PortfolioSummary`, `WatchlistItem`, `AlertRule`, `AlertEvent`, `CustomWatchTopic`, `NoiseBlocklistEntry`), `ws.ts` (`WsServerMessage`, `WsClientMessage`, `StateSyncDomain`), `uiProps.ts`, `calendar.ts`.

---

## 4. Backend Deep Dive (`apps/backend`)

### 4.1 Startup Lifecycle (`apps/backend/src/index.ts` & `apps/backend/src/app.ts`)
1. `config.ts` loads `.env` (from repo root and cwd) into typed `AppConfig` via `loadConfig()`.
2. `createApp({ config })` initializes:
   - `SqliteStorage(config.sqlitePath)` → `.init()` (WAL mode, creates all **26** tables incl. `activity_logs`, non-destructively adds `users.role` / `users.status` preserving existing users as `'approved'`, runs `storage.syncConfiguredAdmin(cfg.adminUsername)`, migrates legacy V2 user-owned tables via `migrateUserOwnedTables()`, drops deprecated V1 tables, seeds defaults).
   - `MemoryCache` (`storage/cache.ts`).
   - `RealtimeHub` (`realtime/hub.ts`) with `WebSocketServer({ noServer: true })`.
   - `GeminiQuotaGovernor` (`ai/quotaGovernor.ts`).
   - External adapters: Market (Yahoo v8 + optional Finnhub), FX (Bank of Canada Valet → Open ER → Yahoo FX), News (Google News RSS + PR Newswire RSS + optional Finnhub + StockTwits social sentiment), SEC EDGAR (rate-limited to <= 10 req/s).
   - Services: `OwnerStateService`, `MarketService`, `CalendarService`, `NewsService`, `TriagePipeline`, `SmartMoneyService`, `DiscordBotService`.
   - Security utilities (`apps/backend/src/utils/security.ts`): socket-anchored `classifyRequestOrigin()` (classifying direct RFC-1918 LAN & direct loopback as `'lan'` vs Tailscale Funnel / proxied loopback / external IPs as `'remote'`, immune to `X-Forwarded-*` spoofing), `getRateLimitClientKey()` (IPv4-mapped normalization + IPv6 `/56` subnet masking), `timingSafeSecretEquals()` (process-random HMAC-SHA256 + `crypto.timingSafeEqual` + 512-char cap), `constantTimeSecretDummyCheck()`, `isConfiguredAdminUsername()`, `parseCookies()`.
   - Express middleware: `trust proxy: 'loopback'`, `helmet` (`hsts: false`, `crossOriginOpenerPolicy: false`, `crossOriginResourcePolicy: false`, `contentSecurityPolicy: false`), `cors` (`isOriginAllowed` allows `localhost`, `127.0.0.1`, RFC-1918 private LAN IPs, `.local`/`.lan`/`.home`, exact `PUBLIC_BASE_URL` origin, and HTTPS-only `https://*.ts.net`), `express.json`, global `/api` rate limiting (600 req/min) plus tight `/56`-masked limiters on `/api/unlock` (`10` failed / `15 min`) and `/api/auth/*` (`20` / `15 min`), `createAccessGateMiddleware(cfg)` (active on remote/Funnel requests when `SERVER_ACCESS_TOKEN` is set; bypassed on direct LAN/loopback), `createSessionMiddleware(storage)`, `createApprovalGateMiddleware(storage, cfg)` (blocks `pending`/`suspended` sessions with `403 ACCOUNT_PENDING` / `ACCOUNT_SUSPENDED` and remote unauthenticated API callers with `401 AUTH_REQUIRED`), `Cache-Control: no-store` on `/api/auth/*`, `/api/unlock/*`, and `/api/admin/*`, and `Cache-Control: no-cache` on `sw.js`, `registerSW.js`, `manifest.webmanifest`, and SPA fallback `index.html`.
   - Mounts all REST routers (incl. `/api/admin`) + `/api/health` + `/api/stream` (SSE) + static `apps/web/dist` SPA fallback (when `SERVE_STATIC_WEB !== 'false'`).
3. `index.ts` attaches HTTP `upgrade` handler strictly for pathname `/ws`, calling `authorizeWebSocketUpgrade()` (origin check via `isOriginAllowed()`, socket-anchored remote unlock gate, session & approval status verification — `403` on bad origin/pending/suspended, `401` on remote locked/unauthenticated), binds `server.listen(config.port, config.host)`, starts optional Discord bot (non-blocking), calls `created.bootstrap()` (seeds initial quotes, macro, news, SEC feeds), and launches `created.startSchedulers()`.
4. Graceful shutdown on `SIGINT` / `SIGTERM`: stops scheduler, closes WS/Discord/SQLite cleanly with a 3s force-exit timeout.

### 4.2 Environment Variables (`apps/backend/src/config.ts`)
Never commit `.env`. Key variables:
- **Core Server:** `NODE_ENV` (`production` on `labserver`), `HOST` (`0.0.0.0` on `labserver`, default `127.0.0.1`), `PORT` (`4100` on `labserver`, `4000` in local Windows `.env`), `SERVE_STATIC_WEB` (`true`), `SQLITE_PATH` (`./data/meridian.db`), `CORS_ORIGIN`, `PUBLIC_BASE_URL` (optional Tailscale HTTPS URL for Discord deep links).
- **Remote Access Gate, Admin & Activity Logs:** `SERVER_ACCESS_TOKEN` (remote-only passphrase gate for Tailscale Funnel; bypassed on direct RFC-1918 LAN & direct loopback), `ADMIN_USERNAME` (env-configured admin username, auto-promoted to `role: 'admin', status: 'approved'`), `ADMIN_SECRET` (timing-safe secret required when signing in as `ADMIN_USERNAME`), `MAX_PENDING_USERS` (waitlist cap, default `25`), `ACTIVITY_LOG_MAX_ROWS` (default `5000`), `ACTIVITY_LOG_RETENTION_DAYS` (default `30`).
- **Gemini AI Free Tier:** `GEMINI_API_KEY` (if blank, Stage-2 Gemini triage degrades gracefully to the heuristic safety net without faking output), `GEMINI_TRIAGE_MODEL` (default `gemini-2.5-flash-lite`), `GEMINI_DAILY_CAP_TRIAGE` (default `400`), `GEMINI_MAX_RPM` (default `10`).
- **Optional Free Feeds:** `SEC_EDGAR_USER_AGENT` (required by SEC EDGAR polite-access policy, e.g. `Name email@domain.com`), `FINNHUB_API_KEY` (optional free supplement).
- **Optional 2-Way Discord Sentinel Bot:** `DISCORD_BOT_TOKEN` (bot stays completely disabled if blank), `DISCORD_GUILD_ID`, `DISCORD_OWNER_USER_ID`, `DISCORD_CHANNEL_CRITICAL`, `DISCORD_CHANNEL_WATCHLIST`, `DISCORD_CHANNEL_FILINGS`, `DISCORD_CHANNEL_HEALTH`.

### 4.3 SQLite WAL Storage (`apps/backend/src/storage/sqlite.ts`)
Uses Node 22+ built-in `node:sqlite` (`DatabaseSync`) with PRAGMAs:
`journal_mode = WAL`, `synchronous = NORMAL`, `foreign_keys = ON`, `temp_store = MEMORY`, `busy_timeout = 5000`, `cache_size = -16000` (~16 MB cap).

All **26 tables** (verified via command in **§11**):
- **Auth, Sessions & Activity Audit:** `users` (`id`, `username COLLATE NOCASE`, `role` `'admin'|'user'`, `status` `'approved'|'pending'|'suspended'`, `created_at`, `last_login_at`), `user_sessions` (`token_hash`, `user_id` FK `ON DELETE CASCADE`, `created_at`, `expires_at`, `last_seen_at`), `activity_logs` (`id INTEGER PRIMARY KEY AUTOINCREMENT`, `created_at`, `event_type`, `user_id`, `username`, `ip`, `route`, `status_code`, `metadata_json`, indexed on `(created_at DESC)`, `(user_id, created_at DESC)`, `(event_type, created_at DESC)`)
- **Market & FX:** `companies`, `ohlcv_daily`, `quotes`, `fx_rates`, `macro_quotes`, `calendar_events`
- **News & Critical Triage:** `news_articles`, `sentiment_snapshots`, `news_triage_log`, `alert_cooldowns`, `noise_blocklist`, `feed_etag_cache`
- **Smart Money (SEC EDGAR):** `funds`, `institutional_holdings`, `insider_trades`, `sec_8k_events`
- **Per-User Scoped State (`user_id`, defaulting to `DEFAULT_USER_ID = 'default'`):** `app_settings` (`PRIMARY KEY (user_id)`), `watchlist` (`PRIMARY KEY (user_id, symbol)`), `portfolio_positions` (`UNIQUE (user_id, symbol)`), `custom_watch_topics`, `alert_rules`, `alert_events`
- **AI Quota:** `gemini_quota_usage`

Key storage methods to know when debugging:
- `migrateUserOwnedTables()`: Non-destructively migrates pre-existing single-owner V2 databases (without `user_id`) under `DEFAULT_USER_ID = 'default'` inside an atomic transaction.
- `createUser(username, opts?)` & `syncConfiguredAdmin(adminUsername)`: Atomically creates a user row (`usr_<uuid12>`, defaulting to `role: 'user', status: 'pending'`) and seeds `DEFAULT_APP_SETTINGS` + `TOP_12_BELLWETHERS`; `syncConfiguredAdmin` promotes any pre-existing configured admin user non-destructively to `role: 'admin', status: 'approved'`.
- `upsertAdminUser`, `countPendingUsers`, `listUsersWithSessionCounts`, `updateUserStatus`, `deleteUserSessions`, `deleteUserAndData`: Admin user/waitlist lifecycle operations.
- `recordActivityLog` & `pruneActivityLogs(maxRows, retentionDays)`: Records sanitized audit events (strips `secret`/`token`/`passphrase`/`password`/`authorization`/`cookie` keys, caps metadata `<= 1024` bytes), auto-prunes every 25 inserts, and uses O(log N) chunked cutoff pruning inside `runNightlyMaintenance()` (default cap `5,000` rows / `30` days).
- `createHotBackup()`: Executes atomic `VACUUM INTO` into `./data/backups/` without locking readers.
- `runNightlyMaintenance()`: Prunes stale caches/logs (incl. `activity_logs`), deletes expired `user_sessions`, and checkpoints WAL.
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
- **News, Social Sentiment & 3-Stage Critical News Funnel (`adapters/news/` & `pipelines/news/`):**
  - Ingestion: `adapters/news/rss.ts` (Google News RSS + PR Newswire RSS, using ETag/Last-Modified caching in `feed_etag_cache`), plus optional `adapters/news/finnhubNews.ts`.
  - Social Sentiment: `LiveSocialSentimentAdapter` (`adapters/news/social.ts`), wired into `NewsService` (`pipelines/news/service.ts`) to fetch live StockTwits symbol sentiment for `GET /api/news/sentiment/:symbol` and `GET /api/sentiment/:symbol` (returns `[]` on failure; zero fake fallback).
  - **Stage 1 (`preScorer.ts` + `dedup.ts`):** Zero-token local filter: checks `noise_blocklist`, matches `ENTITY_GRAPH` (executives, supply chain, products, regulatory) + user `watchlist` + `custom_watch_topics`, computes `localScore`, deduplicates clusters.
  - **Live Pending Pulse:** High-signal candidates immediately broadcast `triage_pending` over WebSocket so the UI shows an active spinner card.
  - **Stage 2 (`geminiTriage.ts` + `ai/quotaGovernor.ts`):** Calls `gemini-2.5-flash-lite` (strict JSON schema) for `severity` (`CRITICAL|HIGH|MEDIUM|LOW`), `catalystType`, `relevancyScore`, `impactDirection`, `surpriseFactor`, `whyItMatters`, `marketImpactHypothesis`. Broadcasts `triage_complete` over WebSocket (morphing the card live in the browser!).
  - **Stage 3 (`cooldown.ts`):** Applies dedup cooldowns + owner's `discordAlertProfile` / category toggles / Quiet Hours before dispatching Discord embeds.
- **Smart Money (`adapters/sec/edgar.ts`, `rateLimiter.ts`, `pipelines/smart-money/`):**
  - Fetches real public SEC Form 8-K material filings, Form 4 insider trades (detects **cluster buys** in `notable.ts`), and lazy on-demand 13F institutional holdings (24h SQLite cache). Rate-limited strictly to comply with SEC EDGAR guidelines.
- **Gemini Quota Governor (`apps/backend/src/ai/quotaGovernor.ts`):**
  - Tracks daily Stage-2 triage & anomaly-search Gemini usage by Pacific Time (`America/Los_Angeles`) date in `gemini_quota_usage` (`bucket IN ('triage', 'anomaly_search')`) and enforces the daily triage cap (`GEMINI_DAILY_CAP_TRIAGE`) plus a sliding 60s RPM ceiling (`GEMINI_MAX_RPM`). When exhausted or cooling, Stage-2 Critical News Triage falls back cleanly to the deterministic heuristic safety net.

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
| `routes/triage.ts` | `/api/triage` | `GET /feed`, `POST /:id/feedback` *(actions: `useful` / `false_alarm` / `mute_6h` — trains `noise_blocklist`!)*, `POST /test-discord` |
| `routes/smartMoney.ts` | `/api/smart-money` | `GET /tickers/:symbol`, `GET /8k`, `GET /funds`, `GET /funds/:fundId`, `GET /insiders`, `GET /alerts` |
| `routes/search.ts` | `/api/search` | `GET /?q=...` *(tickers, executives, funds, custom watch topics)* |
| `routes/auth.ts` | `/api/auth` | `GET /me`, `DELETE /me` *(self-service account deletion for regular users; clears `meridian_session`, deletes user + scoped data, logs `account_deleted`; rejects admins with `403 ADMIN_DELETE_FORBIDDEN` and unauthenticated with `401 AUTH_REQUIRED`)*, `POST /register` *(waitlist `status: 'pending'`, `429 WAITLIST_FULL` cap)*, `POST /login` *(username-only for users, timing-safe `adminSecret` for `ADMIN_USERNAME`, uniform `401 INVALID_CREDENTIALS`)*, `POST /logout` *(`HttpOnly` `meridian_session` cookie, `20 / 15 min` rate limit, `Cache-Control: no-store`)* |
| `routes/admin.ts` | `/api/admin` | `GET /users`, `POST /users/:id/approve`, `POST /users/:id/suspend` *(self-protected, revokes sessions)*, `POST /users/:id/force-logout`, `DELETE /users/:id` *(self-protected, atomic delete)*, `GET /logs` *(`eventType`, `username`, `limit`, `offset`; admin-only `401 AUTH_REQUIRED` / `403 ADMIN_REQUIRED`, `Cache-Control: no-store`)* |
| `routes/owner.ts` | `/api` | `GET /unlock/status` *(reports `gateEnabled`, `unlocked`, `bypassedOnLan`, `accessContext`)*, `POST /unlock` *(`10` failed / `15 min` rate limit)*, `POST /unlock/logout`, `GET /settings`, `PUT /settings`, `GET /watchlist`, `PUT /watchlist`, `POST /watchlist/add-custom`, `DELETE /watchlist/:symbol`, `GET /portfolio`, `PUT /portfolio/:symbol`, `DELETE /portfolio/:symbol`, `GET /topics`, `POST /topics`, `DELETE /topics/:id`, `GET /noise-blocklist`, `POST /noise-blocklist`, `DELETE /noise-blocklist/:id`, `GET /alerts`, `POST /alerts`, `DELETE /alerts/:id`, `POST /alerts/:id/read` *(per-user `req.user?.id ?? 'default'` scoping)* |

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
`App.tsx` enforces a clean 4-stage Flat 2D gate before rendering the authenticated workspace shell:
1. `isChecking` → loading spinner.
2. `isLocked` (`unlockStatus.gateEnabled && !unlockStatus.unlocked`, remote Tailscale Funnel only; bypassed seamlessly on direct LAN/loopback) → **`UnlockPage.tsx`** (`apps/web/src/pages/UnlockPage.tsx` — `#unlock-passphrase-input`, `Unlock Workspace`, `401` / `429 RATE_LIMITED` inline alerts).
3. `!user` → **`LoginPage.tsx`** (`apps/web/src/pages/LoginPage.tsx` — `Log In` / `Create Account` tabs, username-only input `#username-input`, optional flat 2D `Admin Sign In` toggle revealing `#admin-secret-input`, waitlist notice on signup, neutral `INVALID_CREDENTIALS` / `WAITLIST_FULL` / `RATE_LIMITED` alerts).
4. `user.status !== 'approved'` → **`AccessStatusPage.tsx`** (`apps/web/src/pages/AccessStatusPage.tsx` — `"Pending Admin Approval"` or `"Access Suspended"` screen with `@username` pill, status `GlassBadge`, `Check Status`, and `Log Out`).

Once unlocked and approved, `AppShell.tsx` (6-tab Flat 2D pill dock: `Overview`, `Radar`, `Portfolio`, `Filings`, `Watch`, `Settings`) renders:

| Route | Page Component | Key Features |
|---|---|---|
| `/` | `MarketOverviewPage.tsx` | Global Macro & Cross-Asset Pulse (with live USD/CAD FX), Live AI Critical Triage Radar, Personal Portfolio & Exposure summary, `BubbleMarketMap` ("Market Cap Bubble Map"), Upcoming Earnings & Macro Countdown Orbs, Tracked Equities table with Universe filter (`Focused` / `Watchlist` / `All`). |
| `/stock/:symbol` | `StockDetailPage.tsx` | Hero dual-currency price + 52W bounds, `HistoricalChart` (`1D`, `5D`, `1M`, `6M`, `YTD`, `1Y`, `5Y`, `MAX`, Line/Candlestick, SMA 50/200, Drawdowns, deduplicated Catalyst markers, Compare symbols), `PositionCalculator` (Shares/Amount + USD/CAD), Entity Graph watch, tabs (`Overview`, `News`, `SEC 8-K`, `Smart Money`). |
| `/news` | `NewsPage.tsx` | Live AI Critical Triage Radar (`triage_pending` spinner → `triage_complete` live morphing), severity & catalyst pill filters, raw verified RSS feed, feedback buttons (`useful` / `false_alarm` / `mute_6h`) that train `noise_blocklist`. |
| `/portfolio` | `PortfolioPage.tsx` | Local SQLite holdings manager, live client-side dual USD/CAD P&L recalculation via `computePortfolioSummary`, Add/Edit position sheet (`GlassSheet`). |
| `/smart-money` | `SmartMoneyPage.tsx` | Tabs: `SEC 8-K` material filings, `Insiders` (Form 4 with `clusterOnly` toggle), `13F Funds` directory. |
| `/funds/:fundId` & `/smart-money/funds/:fundId` | `FundProfilePage.tsx` | Individual 13F institutional fund holdings table & `FundPortfolioChart`. |
| `/watchlist` | `WatchlistAlertsPage.tsx` | Drag-and-drop (`@dnd-kit`) sortable watchlist, add custom US/TSX tickers, per-stock Discord sensitivity pills (`Siren` / `Normal` / `Silent`), custom Watch Topics, price/catalyst alert rules & unread event inbox. |
| `/settings` | `SettingsPage.tsx` | For admins (`user.role === 'admin'`), renders a Flat 2D `GlassSegmentedPill` switcher (`Settings` \| `Admin Portal`, synced with `?tab=admin`) embedding `<AdminPage embedded />` directly inside Settings; non-admins never see the `Admin Portal` option. `Account` card (`@username` + `Log Out` + self-service `Delete Account` with inline two-step confirmation for regular users only, hidden for admins), live `v{APP_VERSION}` badge (`data-testid="app-version-badge"`), Light/Dark/System theme cards, Reduce motion toggle, Dual Currency & Chart Preferences, Discord Sentinel Profile & Category toggles + Quiet Hours + Test Alert, Noise Blocklist manager, Ubuntu Server Health & Gemini Quota orbs + Hot SQLite Backup, PWA Install guide, Backend URL override & offline cache clear. |
| `/admin` | Redirect | Legacy/deep-link redirect: sends admins (`user.role === 'admin'`) to `/settings?tab=admin` and non-admins to `/`. The embedded `AdminPage.tsx` provides summary stat pills (`Total Users`, `Pending X / maxPendingUsers`, `Approved`, `Active Sessions`), `Users` tab (status filters + `Approve`, `Suspend`, `Force Logout`, inline-confirm `Delete` with self-protection), and `Activity Logs` tab (event + username filters incl. `account_deleted`, retention badge `Max 5,000 rows · 30d`). |

### 5.3 Frontend State, Hooks & Formatting Architecture (CRITICAL FOR BUG TRACING!)
- **`apps/web/src/hooks/useAuth.ts`**:
  - `useSyncExternalStore` singleton auth/gate store tracking `unlockStatus`, `isLocked`, `user`, `isApproved`, `isAdmin`, `isChecking` (`false` under `VITEST`), `isSubmitting`, `error`, `errorCode`. Checks `/api/unlock/status` then `/api/auth/me` on mount, exposes `unlock(passphrase)`, `login(username, adminSecret?)`, `register(username)`, `logout()`, and `refreshSession()`. On logout or global `401`/`403` auth errors (`LOCKED`/`AUTH_REQUIRED`/`ACCOUNT_PENDING`/`ACCOUNT_SUSPENDED`), runs `purgeClientCaches()` and resets per-user stores (`useTheme`, `useWatchlist`, `usePortfolio`, `useAlerts`). Exports `resetAuthForTests()`, `seedAuthForTests()` (defaulting `role: 'user', status: 'approved'`), and `seedUnlockStatusForTests()`.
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
- **`apps/web/src/hooks/useWatchlist.ts`**:
  - `useSyncExternalStore` store backed by `localStorage` (`meridian:watchlist`) + `/api/watchlist` mutations (`addCustomTicker`, `updateWatchlist`) and realtime `state_sync` updates.
- **`apps/web/src/hooks/usePortfolio.ts`**:
  - `useSyncExternalStore` store backed by `localStorage` (`meridian:portfolioPositions`) + `/api/portfolio` mutations, recomputing live dual USD/CAD metrics client-side via `computePortfolioSummary` and listening to `state_sync`.
- **`apps/web/src/hooks/useAlerts.ts`**:
  - `useSyncExternalStore` store for alert rules and alert event history via `/api/alerts`, subscribing to `onRealtimeAlert` and `onRealtimeStateSync`.
- **`apps/web/src/hooks/usePwaInstall.ts`**:
  - Tracks standalone PWA display mode and captures `beforeinstallprompt` for the install prompt flow in `SettingsPage.tsx`.
- **`apps/web/src/lib/api.ts`**:
  - Typed HTTP client (`apiGet`, `apiPost`, `apiPut`, `apiDelete`, plus typed Auth/Unlock/Admin helpers `getUnlockStatus`, `unlockServer`, `loginAccount`, `getAdminUsers`, `approveAdminUser`, `suspendAdminUser`, `forceLogoutAdminUser`, `deleteAdminUser`, `getAdminActivityLogs`) relying strictly on `credentials: 'include'` (`HttpOnly` cookies, no raw passphrase persisted in `localStorage`), with offline `localStorage` fallback caching (`clearApiCache()`, `purgeClientCaches()` which also deletes Workbox `meridian-v2-api-cache`), global `registerAuthErrorHandler()` (`401`/`403` lockout/pending/suspended handling), and optional custom backend URL override (`getApiBaseUrlOverride()`).
- **`apps/web/src/lib/format.ts`**:
  - Cached `Intl.NumberFormat` currency/percentage/number formatters and USD↔CAD formatting helpers (`convertUsdToCad`, `DataProvenance` display).
- **PWA Service Worker (`vite-plugin-pwa`, `apps/web/vite.config.ts`):**
  - Generates `dist/sw.js` precaching built assets with `navigateFallbackDenylist: [/^\/api\//, /^\/ws\b/]` (never intercepts API/WS navigations with `index.html`), Workbox `NetworkOnly` rules for `/api/auth/*`, `/api/unlock`, `/api/unlock/*`, `/api/admin/*`, `/api/health`, `/api/server/*`, `/api/stream`, `/api/settings`, `/api/watchlist`, `/api/portfolio`, `/api/alerts`, `/api/topics`, and `/api/noise-blocklist`, and `StaleWhileRevalidate` (`meridian-v2-api-cache`, `statuses: [200]` only, purged on lock/logout/401/403) strictly for read-only market/news/SEC endpoints. **Bug-tracing note:** After deploying a new frontend build, an already-open browser tab may briefly serve cached assets from the old Service Worker until reloaded once.

---

## 6. Recipes: How to Add Common Things

Follow these exact file sequences so shared contracts, realtime sync, tests, and documentation stay aligned:

1. **New REST Endpoint:**
   `packages/shared/src/types/*.ts` (add/export request & response types) → `npm run build -w @meridian/shared` → `apps/backend/src/routes/*.ts` (validate with `zod`, mount in `apps/backend/src/app.ts`) → service/storage layer (`apps/backend/src/services/` or `pipelines/` + `storage/sqlite.ts`) → `apps/web/src/lib/api.ts` typed client helper → tests in `apps/backend/src/__tests__/` → update **§4.5**.
2. **New SQLite Table or Column:**
   `apps/backend/src/storage/sqlite.ts` `init()` (`CREATE TABLE IF NOT EXISTS`, plus the idempotent migration pattern already used in `sqlite.ts` — read it first before altering existing tables) → add pruning/cleanup in `runNightlyMaintenance()` if time-series/cache data → update table count in **§4.3** (verify with **§11** command).
3. **New WebSocket Message Type:**
   `packages/shared/src/types/ws.ts` (`WsServerMessage` or `WsClientMessage` union) → `npm run build -w @meridian/shared` → `apps/backend/src/realtime/hub.ts` broadcast helper → `apps/web/src/hooks/useLiveQuotes.ts` handler & pub-sub listener → update **§4.6**.
4. **New Frontend Page / Route:**
   Create `apps/web/src/pages/*Page.tsx` using flat 2D primitives (`components/glass/*`, zero `backdrop-filter`/JS springs) → register route in `apps/web/src/App.tsx` → add navigation link in `GlassPillDock.tsx` / `AppShell.tsx` → update **§5.2**.
5. **New Environment Variable:**
   Add to `AppConfig` and `loadConfig()` in `apps/backend/src/config.ts` → document default/placeholder in `.env.example` → update **§4.2** → ask the user before adding to `labserver` (`/home/hyder/meridian/.env`).
6. **New Ticker / Fund / Entity Reference Data:**
   Update `packages/shared/data/*.json` (`tickers.json`, `funds.json`, `entity-graph.json`, `macro-symbols.json`, `macro-calendar.json`) → `npm run build -w @meridian/shared`.
7. **New Discord Slash Command:**
   Register command definition in `apps/backend/src/discord/commands.ts` → handle command/button interactions in `apps/backend/src/discord/interactions.ts` → format dual-currency output in `apps/backend/src/discord/embeds.ts`.
8. **New External Data Source:**
   Research Terms of Service, rate limits, and free-tier rules online first (**§0.3**) → implement under `apps/backend/src/adapters/<domain>/{types,index,<source>}.ts` → enforce `provenance: 'live' | 'cached' | 'unavailable'` fallback (zero fake data) → wire feed freshness into `/api/server/health`.

---

## 7. External Services, Key Dependencies & Official Docs

Before modifying integrations, adding packages, or upgrading versions, check the official docs below for current policies, deprecations, and migration notes.

### 7.1 External Services & APIs
| Service | Used In | Free-Tier / Policy Notes | Official Docs |
|---|---|---|---|
| **Gemini API** | `apps/backend/src/ai/` (`@google/genai` `^0.14.1`) | Free tier protected by `GeminiQuotaGovernor`; verify latest model names, deprecations, RPM/RPD limits, and SDK changes before editing/upgrading | [Docs](https://ai.google.dev/gemini-api/docs) · [Rate Limits](https://ai.google.dev/gemini-api/docs/rate-limits) · [Models](https://ai.google.dev/gemini-api/docs/models) |
| **SEC EDGAR** | `apps/backend/src/adapters/sec/` | `SEC_EDGAR_USER_AGENT` required; polite rate cap `<= 10 req/s` enforced via `rateLimiter.ts` | [Accessing EDGAR Data](https://www.sec.gov/os/accessing-edgar-data) |
| **Bank of Canada Valet** | `apps/backend/src/adapters/fx/bankOfCanada.ts` | Primary free official USD/CAD FX feed (no key required) | [Valet API Docs](https://www.bankofcanada.ca/valet/docs) |
| **Yahoo Finance v8** | `apps/backend/src/adapters/market/yahoo.ts`, `fx/yahooFx.ts` | **Unofficial / undocumented** endpoint; can change or rate-limit without notice — keep fallbacks & cached provenance intact | — |
| **Finnhub** | `adapters/market/finnhub.ts`, `adapters/news/finnhubNews.ts` | Optional free supplement (`FINNHUB_API_KEY`); verify free-tier endpoint limits | [Finnhub API Docs](https://finnhub.io/docs/api) |
| **discord.js v14** | `apps/backend/src/discord/` | Optional 2-way Sentinel bot (`DISCORD_BOT_TOKEN`); Gateway intents & slash command APIs | [Docs](https://discord.js.org/docs) · [Guide](https://discordjs.guide) |
| **Node `node:sqlite`** | `apps/backend/src/storage/sqlite.ts` | Built-in `DatabaseSync`; check stability status for the Node 22/24 version in use | [Node SQLite Docs](https://nodejs.org/api/sqlite.html) |
| **vite-plugin-pwa** | `apps/web/vite.config.ts` | Generates `dist/sw.js` Service Worker; check caching/update strategies | [Vite PWA Docs](https://vite-pwa-org.netlify.app) |
| **Tailscale Serve & Funnel** | `labserver` remote HTTPS (`ops/setup-tailscale-remote.sh`) | Private tailnet HTTPS (`serve`, default) or opt-in public VPN-less HTTPS (`funnel` on `:8443`/`:10000`, requires `SERVER_ACCESS_TOKEN` + tailnet `nodeAttrs` `"funnel"`) | [Tailscale Serve](https://tailscale.com/kb/1312/serve) · [Tailscale Funnel](https://tailscale.com/kb/1223/funnel) · [ACL Syntax](https://tailscale.com/kb/1337/acl-syntax) |
| **GitHub Actions Self-Hosted** | `.github/workflows/ci.yml`, `ops/setup-github-runner.sh` | Runner security & `labserver-meridian` service maintenance | [Self-Hosted Runners](https://docs.github.com/actions/hosting-your-own-runners) |

### 7.2 Key Package Versions (Verified from `package.json` Files)
> **Upgrade rule:** Research major-version migration guides (e.g., Express 5, React 19, Tailwind 4, Vite 7) online before any upgrade; upgrades are not automatically desirable.

| Workspace | Dependency | Declared Range |
|---|---|---|
| `apps/web` | `react` | `^18.3.1` |
| `apps/web` | `react-router-dom` | `^6.28.0` |
| `apps/web` | `vite` | `^6.0.0` |
| `apps/web` | `tailwindcss` | `^3.4.17` |
| `apps/web` | `@dnd-kit/core` | `^6.3.1` |
| `apps/backend` | `express` | `^4.21.2` |
| `apps/backend` | `ws` | `^8.18.0` |
| `apps/backend` | `zod` | `^3.24.1` |
| `apps/backend` | `discord.js` | `^14.28.1` |
| `apps/backend` | `@google/genai` | `^0.14.1` |
| All workspaces | `typescript` / `vitest` | `^5.7.2` / `^3.0.4` |

---

## 8. CI/CD Pipeline & Automatic Semantic Versioning

### 8.1 Automatic Semantic Versioning (`scripts/auto-version.mjs`)
Every push to `master`/`main` automatically calculates and bumps the version across:
- `package.json`
- `packages/shared/package.json`
- `apps/backend/package.json`
- `apps/web/package.json`
- `packages/shared/src/version.ts`

**Classification Rules (`classifyBumpLevel()` — tested in `packages/shared/src/__tests__/autoVersion.test.ts`):**
- Excludes `package-lock.json` and `*.md` documentation files from code diff counts, and always ensures the base version is at least as high as the highest existing `v*` git tag.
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

### 8.2 GitHub Actions 3-Stage Pipeline (`.github/workflows/ci.yml`)
Triggers on `push` to `master`/`main`, `pull_request`, and manual `workflow_dispatch` (with optional `bump_level` override and `skip_deploy` toggle).
Uses `concurrency: group: meridian-${{ github.ref }}` (`cancel-in-progress: false` on `master` so deploys serialize cleanly).
Skips commits containing `[skip ci]` or starting with `chore(release):` to prevent infinite release loops!

1. **Job 1 — `ci` (`ubuntu-latest`, Node 24):**
   - Bypasses `npm/cli#4828` (Windows-generated lockfile omitting Linux optional native binaries like `@rollup/rollup-linux-x64-gnu` & `@resvg/resvg-js-linux-x64-gnu`) by running:
     `rm -f package-lock.json && npm install --no-package-lock --include=dev --no-audit --no-fund`
   - Runs: `npm run build -w @meridian/shared` → `npm run typecheck` → `npm run build` → `npm run test` → `npm run smoke`.
2. **Job 2 — `release` (`ubuntu-latest`, `needs: ci`, `permissions: contents: write`):**
   - Full checkout (`fetch-depth: 0`), runs `node scripts/auto-version.mjs --github-output`.
   - Verifies `HEAD == origin/<branch>` (skipping cleanly if a newer push already superseded this run), commits the 5 version files as `github-actions[bot]` with `chore(release): vX.Y.Z (<bump>) [skip ci]`, pushes the branch commit **first**, then creates and pushes tag `vX.Y.Z` (preventing orphaned tags on non-fast-forward rejections), and creates a GitHub Release via `gh release create`.
3. **Job 3 — `deploy` (`runs-on: [self-hosted, meridian-laptop]`, `needs: [ci, release]`):**
   - Runs on `labserver` with `PATH="$HOME/.local/node/bin:/usr/local/bin:/usr/bin:/bin:$PATH"`.
   - `cd ~/meridian` → `git fetch origin master --tags` → `git checkout master` → `git reset --hard origin/master` (pulls the newly version-bumped commit!).
   - Executes `./ops/deploy-ubuntu.sh --no-pull` (atomic SQLite backup → Linux dep install + `git checkout -- package-lock.json` → builds shared/backend/web → installs/restarts `meridian.service` → probes `http://0.0.0.0:4100/api/health`).
   - Verifies live `/api/health` JSON and writes it to `$GITHUB_STEP_SUMMARY`.

### 8.3 Developer Git Workflow on Windows
Because GitHub Actions pushes a `chore(release): vX.Y.Z [skip ci]` commit back to `origin/master` after every push:
- **ALWAYS run `git pull --ff-only origin master` before committing/pushing new work** from Windows so local history stays fast-forward aligned with the latest auto-bumped version.

---

## 9. Production Home Server (`labserver`) Operations Guide

### 9.1 Server Identity & Specs
- **Hostname:** `labserver` (Ubuntu Linux `6.8.x` `x86_64`)
- **Resources:** 7.7 GB RAM (~6.9 GB available), 8 GB swap, 137 GB root disk (~122 GB free)
- **LAN IP:** `10.0.0.180` (`wlp2s0`, home subnet `10.0.0.0/24`)
- **Coexisting Services on `labserver`:** `pihole-FTL` (ports `53`, `80`, `443`), `dockerd` (`~/projects/*`), `smbd`/`nmbd` (`139`, `445`), SSH on port `4422`. **Never touch ports 53/80/443/4422 or `~/projects/*`!**

### 9.2 How to Contact `labserver` from Windows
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

### 9.3 Key Paths & Runtimes on `labserver`
- **Node.js 22 LTS:** `/home/hyder/.local/node/bin/node` (`v22.14.0`) & `npm` (`10.9.2`). **IMPORTANT:** `node` is NOT in `/usr/bin`! Non-interactive SSH shells must prepend `export PATH="$HOME/.local/node/bin:$PATH"`.
- **Meridian Repo:** `/home/hyder/meridian` (cloned via SSH `git@github.com:sarcaxtic12/zeeshan-project.git` using read-only deploy key `~/.ssh/meridian_deploy_ed25519` configured in `~/.ssh/config`).
- **Production `.env`:** `/home/hyder/meridian/.env` (`chmod 600`, `HOST=0.0.0.0`, `PORT=4100`, `NODE_ENV=production`, `SERVE_STATIC_WEB=true`, `SQLITE_PATH=./data/meridian.db`, `PUBLIC_BASE_URL` set to the private Tailscale Serve `:8443` HTTPS URL, plus `SEC_EDGAR_USER_AGENT` / Gemini vars).
- **SQLite Database & Backups:** `/home/hyder/meridian/data/meridian.db` and `/home/hyder/meridian/data/backups/meridian-deploy-*.db` (auto-pruned to newest 7 backups by `deploy-ubuntu.sh`).
- **GitHub Actions Self-Hosted Runner:** `/home/hyder/actions-runner` (v2.338.2, name `labserver-meridian`, labels `self-hosted,Linux,X64,meridian-laptop`).

### 9.4 Systemd Services, Power-Loss Auto-Recovery & Networking
- **Meridian Service:** `/etc/systemd/system/meridian.service` — `enabled`, `WantedBy=multi-user.target`, `After=network-online.target tailscaled.service`, `Restart=on-failure`, `RestartSec=5`, `MemoryHigh=300M`, `MemoryMax=350M`, `CPUQuota=40%`, `Nice=10`.
- **GitHub Runner Service:** `/etc/systemd/system/actions.runner.sarcaxtic12-zeeshan-project.labserver-meridian.service` — `enabled`, runs as `hyder` (~1.5 MB idle RAM).
- **24/7 Laptop Reliability & Power-Loss Recovery (live & verified on `labserver` via `ops/setup-tailscale-remote.sh`):**
  - Once Ubuntu boots back up, `tailscaled.service`, `meridian.service`, and the GitHub runner auto-start without login, `tailscale serve` persists across reboots, and SQLite WAL mode protects `./data/meridian.db` from corruption. *(Hardware note: automatic power-on after full battery drain depends on BIOS "Power Management → AC Recovery → Power On".)*
  - Active 24/7 headless overrides on `labserver`: `/etc/systemd/logind.conf.d/99-meridian-24x7.conf` (`HandleLidSwitch=ignore`, `HandleLidSwitchExternalPower=ignore`, `HandleLidSwitchDocked=ignore`, `IdleAction=ignore`), masked `sleep.target`/`suspend.target`/`hibernate.target`/`hybrid-sleep.target`, and `/etc/modprobe.d/iwlwifi-24x7.conf` (`options iwlwifi power_save=0`, `options iwlmvm power_scheme=1`).
- **Side-by-Side Access (Home LAN HTTP + Private Remote Tailscale HTTPS — live & verified):**
  - **Home LAN HTTP:** `http://10.0.0.180:4100` (requires UFW LAN rule `sudo ufw allow from 10.0.0.0/24 to any port 4100 proto tcp`; `hsts: false` and dynamic `req.secure` cookie flags keep HTTP LAN working cleanly without breaking HTTPS).
  - **Private Remote HTTPS ($0/month, personal tailnet devices only):**
    - Live via `ops/setup-tailscale-remote.sh` (`tailscale serve --bg --https=8443 http://127.0.0.1:4100`, `tailnet only`, Funnel OFF). The script checks `tailscale serve status` before calling `tailscale funnel --https=8443 off` so it never hangs when Funnel is disabled on the tailnet.
    - Terminates automatic Let's Encrypt TLS on `:8443` (`https://<node>.<tailnet>.ts.net:8443`) without touching Pi-hole's `:443`/`:80`/`:53` or SSH `:4422`.
    - Proxies both HTTPS REST requests (`X-Forwarded-Proto: https` trusted via `trust proxy: 'loopback'` so `meridian_session` gets `; Secure`) and realtime WebSockets (`wss://.../ws`).
    - `PUBLIC_BASE_URL` is configured in `/home/hyder/meridian/.env`, and UFW rules on `tailscale0` (`8443/tcp`, `4422/tcp`) + `41641/udp` are active without modifying Pi-hole, Samba, LAN `4100`, or Docker rules.
    - **Tailscale Admin Console state:** **MagicDNS** & **HTTPS Certificates** enabled (`login.tailscale.com/admin/dns`), **Key Expiry disabled** on `labserver` (`login.tailscale.com/admin/machines`), and Funnel OFF.
  - **Optional Public VPN-Less Remote HTTPS via Tailscale Funnel (`--funnel` opt-in, $0/month):**
    - Run `sudo bash ops/setup-tailscale-remote.sh --funnel --https-port 8443` (allows ONLY `8443` or `10000`, never Pi-hole's `443`).
    - **Built-in safety guard:** Aborts immediately if `SERVER_ACCESS_TOKEN` is missing or blank in `/home/hyder/meridian/.env`, and warns if `ADMIN_USERNAME` or `ADMIN_SECRET` is unset.
    - Requires tailnet ACL policy `nodeAttrs` granting `"attr": ["funnel"]` (`https://login.tailscale.com/admin/acls/file`) plus MagicDNS + HTTPS Certificates (`https://login.tailscale.com/admin/dns`). If `tailscale funnel --bg` fails due to missing ACLs, the script prints the exact `nodeAttrs` JSON snippet.
    - Traffic enters via `tailscaled` over loopback (`127.0.0.1:4100`) with `Tailscale-Funnel-Request: ?1` and `X-Forwarded-Proto: https` (no public inbound TCP UFW port opened). Express classifies proxied loopback requests as `remote` (enforcing `SERVER_ACCESS_TOKEN` unlock + approved session on REST & `/ws`), while direct RFC-1918 LAN clients (`http://10.0.0.180:4100`) remain seamlessly unlocked.
    - Revert to private tailnet-only Serve at any time by re-running `sudo bash ops/setup-tailscale-remote.sh --https-port 8443` (without `--funnel`).
  - **PWA Install:** Open the remote HTTPS URL (or LAN URL on Android) → browser menu → **Install app** / **Add to Home screen**.

### 9.5 Quick Server Diagnostics & Operations Commands
```bash
# Check live health & version on labserver
curl -fsS http://127.0.0.1:4100/api/health

# Check Tailscale Serve / Funnel status
tailscale status
tailscale serve status
tailscale funnel status

# Service status & live logs
systemctl status meridian.service --no-pager
journalctl -u meridian.service -n 80 --no-pager

# GitHub runner status
systemctl status actions.runner.sarcaxtic12-zeeshan-project.labserver-meridian.service --no-pager

# Manual in-place redeploy on labserver (without triggering GitHub)
cd ~/meridian && ./ops/deploy-ubuntu.sh
```

---

## 10. Bug-Tracing & Debugging Playbook

| Symptom | Most Likely Root Cause | Exact Files & Functions to Inspect |
|---|---|---|
| **A toggle/setting in UI glitches or snaps back after clicking** | Duplicate local `useState`, double-PUT race, or non-memoized hook dependency loop | `apps/web/src/hooks/useTheme.ts` (`updateSettings`, `lastLocalMutationAt`, `useMemo`), `apps/web/src/hooks/useOwnerSettings.ts`, `apps/web/src/pages/SettingsPage.tsx`, `apps/backend/src/routes/owner.ts` (`PUT /settings`) |
| **Desktop header items overlap or clip at 1024–1280px** | Unbounded flex slot or missing responsive hide classes | `apps/web/src/components/glass/GlassPillDock.tsx`, `apps/web/src/components/layout/AppShell.tsx` |
| **New AI reintroduced `backdrop-filter` / blur / glass styling** | Followed stale `DESIGN_GUIDE.md` / `README.md` / `PROJECT_PROMPT_V2.md` instead of handbook | See source-of-truth hierarchy in **§0.2**, **§5.1**, and `apps/web/src/__tests__/liquidGlass.test.tsx` |
| **Browser still shows old UI/CSS after a successful deploy** | Vite PWA Service Worker (`dist/sw.js`) cached old `index.html`/assets on first visit | Hard reload (`Ctrl+Shift+R`) or unregister SW in DevTools → Application → Service Workers |
| **Windows/Android gets connection timeout on `http://10.0.0.180:4100`** | UFW firewall on `labserver` blocking port `4100`, or `HOST=127.0.0.1` instead of `0.0.0.0` | Check `ss -tln \| grep 4100`, `~/meridian/.env` (`HOST=0.0.0.0`), and `sudo ufw status` |
| **Phone/remote device times out on `https://<node>.<tailnet>.ts.net:8443`** | UFW blocking `tailscale0:8443`, MagicDNS/HTTPS Certificates not enabled in Tailscale Admin, or phone Exit Node misconfigured | Check `sudo ufw status` (`8443` on `tailscale0`), `tailscale serve status`, Tailscale Admin DNS settings (MagicDNS + HTTPS Certs ON), and phone Tailscale Exit Node = `None` |
| **CI or `labserver` fails with `Cannot find module @rollup/rollup-linux-x64-gnu` (or `@resvg/resvg-js-*`)** | `npm/cli#4828` Windows-generated `package-lock.json` missing Linux optional deps | Ensure `.github/workflows/ci.yml` and `ops/deploy-ubuntu.sh` run `rm -f package-lock.json && npm install --no-package-lock --include=dev` |
| **Quotes, charts, or FX show `—` or `Cached`** | Upstream Yahoo v8 or Bank of Canada timeout/rate-limit (zero fake data fallback by design) | `apps/backend/src/adapters/market/yahoo.ts`, `apps/backend/src/adapters/fx/bankOfCanada.ts`, `apps/backend/src/pipelines/market/service.ts`, `GET /api/server/health` (`feeds`) |
| **Stage-2 News Triage not analyzing** | `GEMINI_API_KEY` missing in `.env`, or daily free-tier triage cap / RPM ceiling reached | `apps/backend/src/ai/quotaGovernor.ts`, `apps/backend/src/pipelines/news/triage/geminiTriage.ts`, `GET /api/server/quota` |
| **Gemini calls fail with model not found / `404`** | Deprecated or retired default model name in `GEMINI_TRIAGE_MODEL` or code defaults | Inspect `GEMINI_TRIAGE_MODEL` in `.env` & `apps/backend/src/config.ts`, verify against [Gemini Models Docs](https://ai.google.dev/gemini-api/docs/models) |
| **Discord alerts not sending** | `DISCORD_BOT_TOKEN` blank (disabled by design), Quiet Hours active, or category/profile filtered | `apps/backend/src/discord/bot.ts`, `apps/backend/src/pipelines/news/triage/cooldown.ts`, `SettingsPage.tsx` |
| **`git push` rejected (`non-fast-forward`) from Windows** | GitHub Actions pushed a `chore(release): vX.Y.Z` commit to `origin/master` | Run `git pull --rebase origin master` (or `git pull --ff-only origin master`) then push |
| **PowerShell command fails on `&&` or `\|\|`** | Windows PowerShell 5.1 does not support `&&`/`\|\|` operators | Use `; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }` |

---

## 11. Local Development, Testing & Verification Commands

**Windows PowerShell 5.1 (workspace root `d:\Documents\Projects\zeeshan project`):**
```powershell
# Always pull latest auto-bumped release commit first
git pull --ff-only origin master

# Build shared contracts first, then typecheck, build, and run all 109 tests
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

**Re-verify handbook counts (PowerShell 5.1-safe):**
```powershell
(Select-String apps/backend/src/storage/sqlite.ts -Pattern 'CREATE TABLE IF NOT EXISTS (\w+)' -AllMatches).Matches | % { $_.Groups[1].Value } | Sort-Object -Unique | Measure-Object
Get-ChildItem -Recurse -Include *.test.ts,*.test.tsx apps,packages | ? { $_.FullName -notmatch 'node_modules' } | % { "$($_.Name): " + (Select-String $_.FullName -Pattern '^\s*(it|test)\(').Count }
```

**Test Suites (109 total passing):**
- `@meridian/shared` (20 tests): `financial.test.ts` (16), `autoVersion.test.ts` (4)
- `@meridian/backend` (52 tests): `adminGate.test.ts` (6), `auth.test.ts` (7), `market.test.ts` (8), `news.test.ts` (15), `smartMoney.test.ts` (9), `v2Core.test.ts` (7)
- `@meridian/web` (37 tests): `auth.test.tsx` (7), `admin.test.tsx` (3), `core.test.tsx` (13), `charts.test.tsx` (10), `liquidGlass.test.tsx` (4 — tests flat 2D pill primitives & asserts zero blur/droplet/specular classes)

---

## 12. GitHub CLI Quick Checks (Windows `gh` already authenticated as `sarcaxtic12`)

```powershell
gh run list -R sarcaxtic12/zeeshan-project --limit 5
gh release list -R sarcaxtic12/zeeshan-project --limit 5
gh api repos/sarcaxtic12/zeeshan-project/actions/runners --jq '.runners[] | {name, status, labels: [.labels[].name]}'
```

---

## 13. Known Drift, Tech Debt & Open Questions

- **Stale Liquid Glass references in legacy docs & root manifest:** `DESIGN_GUIDE.md`, `README.md`, `PROJECT_PROMPT_V2.md` §7, and the root `package.json` `"description"` still describe the removed Liquid Glass engine (blur, springs, `engine/liquidGlass/`). The flat 2D pill UI (`apps/web/src/components/glass/*`, `tokens.css`) is authoritative.
- **Stale host binding in `README.md`:** `README.md` still states `127.0.0.1:4100`; production on `labserver` binds `HOST=0.0.0.0`, `PORT=4100`, while local Windows `.env` uses `PORT=4000`.
- **Legacy naming kept for import compatibility:** `apps/web/src/__tests__/liquidGlass.test.tsx` and the `apps/web/src/components/glass/Glass*` component names (plus `--glass-*` CSS token aliases) are kept purely to avoid churn; they are flat 2D primitives.
- **Gemini models & SDK version:** Default model strings (`gemini-2.5-flash-lite` triage primary, `gemini-2.5-flash` triage fallback) and `@google/genai` `^0.14.1` may become outdated or deprecated over time — always verify current model availability and SDK docs online (**§7.1**) before changing AI logic.
- **Node.js version skew across environments:** `DECISIONS.md` Part I mentions Node `v26` on Windows, CI runs on Node `24`, and `labserver` production runs Node `22.14.0` (`>=22.0.0` in `package.json`). Keep all code compatible with Node 22 LTS.
- **Live `labserver` `.env` & Funnel activation:** Code and `ops/setup-tailscale-remote.sh --funnel` support VPN-less Tailscale Funnel + passphrase gate + admin approval, while live `labserver` remains in private Tailscale Serve mode (`Funnel OFF`) until the owner sets `SERVER_ACCESS_TOKEN`, `ADMIN_USERNAME`, and `ADMIN_SECRET` in `/home/hyder/meridian/.env`, adds `"nodeAttrs": [{"target":["autogroup:member"],"attr":["funnel"]}]` in Tailscale Admin ACLs, and runs `sudo bash ops/setup-tailscale-remote.sh --funnel`.

---

## 14. Research Log

Record notable external documentation checks, API limit verifications, or best-practice findings here using this format:
`- YYYY-MM-DD — topic — finding — source URL — decision`

- `2026-11-28` — `handbook restructure` — `No external research needed; added official documentation starting points (§7) and research-first workflow (§0.3) for future feature/dependency work.` — `N/A` — `Added §7, §13, and §14 to AI_PROJECT_HANDBOOK.md.`
- `2026-11-28` — `Tailscale Serve private HTTPS & key expiry` — `tailscale serve --bg --https=8443 proxies HTTPS + WebSockets cleanly over loopback with X-Forwarded-Proto: https and automated *.ts.net Let's Encrypt certs without conflicting with Pi-hole on :443; MagicDNS + HTTPS Certificates must be enabled in Tailscale DNS admin, Funnel kept OFF, and key expiry disabled on server machines to avoid 180-day lockouts.` — `https://tailscale.com/kb/1312/serve · https://tailscale.com/kb/1028/key-expiry` — `Adopted Tailscale Serve :8443 -> http://127.0.0.1:4100 via ops/setup-tailscale-remote.sh.`
- `2026-11-28` — `Express trust proxy security` — `Setting trust proxy to 'loopback' trusts X-Forwarded-Proto/For strictly from local proxies (127.0.0.1/::1) and prevents direct LAN clients from spoofing X-Forwarded-Proto: https to trigger Secure cookies over HTTP.` — `https://expressjs.com/en/guide/behind-proxies.html` — `Changed app.set('trust proxy', 1) to 'loopback' and relied strictly on req.secure in auth.ts and owner.ts.`
- `2026-11-28` — `Ubuntu 24.04 laptop 24/7 power & Wi-Fi reliability` — `systemd-logind drop-in (HandleLidSwitch*=ignore, IdleAction=ignore), masking sleep/suspend/hibernate/hybrid-sleep targets, and modprobe iwlwifi/iwlmvm power-save overrides keep headless Ubuntu laptops awake on AC with lid closed without dropping Wi-Fi.` — `https://www.freedesktop.org/software/systemd/man/latest/logind.conf.html` — `Automated persistent 24/7 power hardening in ops/setup-tailscale-remote.sh.`
- `2026-11-28` — `Tailscale Funnel headers, ports & ACLs` — `Tailscale Funnel relays strictly support ports 443, 8443, and 10000; requires tailnet policy nodeAttrs granting "funnel" plus MagicDNS & HTTPS Certificates; persists across reboots with --bg; natively proxies HTTP/1.1, HTTP/2, and wss:// WebSockets; and tailscaled forcibly overwrites Tailscale-Funnel-Request: ?1 and X-Forwarded-* on Funnel requests while stripping untrusted input.` — `https://tailscale.com/kb/1223/funnel · https://tailscale.com/kb/1311/tailscale-funnel · https://tailscale.com/kb/1337/acl-syntax · https://github.com/tailscale/tailscale/blob/main/ipn/ipnlocal/serve.go · https://expressjs.com/en/guide/behind-proxies.html` — `Anchored origin classification on unforgeable req.socket.remoteAddress in apps/backend/src/utils/security.ts (bypassing SERVER_ACCESS_TOKEN on direct RFC-1918 LAN & direct loopback, failing closed on Funnel/proxied loopback for both REST and /ws) and added opt-in --funnel (ports 8443/10000 only) to ops/setup-tailscale-remote.sh.`
- `2026-11-28` — `Express secret comparison, rate limiting & dual LAN/HTTPS cookies` — `crypto.timingSafeEqual throws on mismatched byte lengths, so hashing both inputs to fixed 32-byte HMAC-SHA256 digests avoids length side-channels; rate-limit keys behind trust proxy 'loopback' should normalize ::ffff: and mask IPv6 to /56; browsers reject Secure cookies over plain-HTTP RFC-1918 LAN IPs (disqualifying __Host- prefix) while accepting dynamic secure: req.secure over HTTPS Funnel.` — `https://nodejs.org/api/crypto.html#cryptotimingsafeequala-b · https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html · https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html · https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Set-Cookie · https://developer.mozilla.org/en-US/docs/Web/Security/Secure_Contexts · https://express-rate-limit.mintlify.app/reference/configuration` — `Implemented timingSafeSecretEquals(), /56-masked rate limiters on /api/unlock & /api/auth/*, uniform INVALID_CREDENTIALS anti-enumeration responses, and dynamic secure: req.secure HttpOnly SameSite=Lax cookies.`
- `2026-11-28` — `SQLite WAL bounded activity logs & Workbox PWA behind auth/unlock gate` — `Standard INTEGER PRIMARY KEY AUTOINCREMENT rowid tables with periodic O(log N) chunked cutoff pruning avoid AFTER INSERT lock amplification and blocking VACUUM on WAL DBs; behind an unlock/approval gate, Workbox needs navigateFallbackDenylist for /^\/api\// and /^\/ws\b/, NetworkOnly on /api/admin/* and /api/unlock, statuses: [200] caching only, server Cache-Control: no-store, and client Cache Storage purge on lock/logout/401/403.` — `https://www.sqlite.org/wal.html · https://www.sqlite.org/pragma.html#pragma_busy_timeout · https://www.sqlite.org/withoutrowid.html · https://vite-pwa-org.netlify.app/workbox/generate-sw.html · https://developer.chrome.com/docs/workbox/modules/workbox-strategies/` — `Added bounded activity_logs table (5,000-row cap / 30d retention pruned in runNightlyMaintenance) and hardened apps/web/vite.config.ts Workbox rules + client cache purging.`

---

## 15. Living Change Log (Every AI MUST Append Here on Every Change)

- **`2026-11-29` (`v0.7.0` → next release, Research AI Chat removal; Stage-2 Critical News Triage preserved):**
  - Removed the Research AI Chat feature across `@meridian/shared` (`types/chat.ts`, `ChatWidgetProps`, `chat_request`, `chat*` quota status fields), `@meridian/backend` (`routes/chat.ts`, `ai/{service,tools,prompt,gemini}.ts`, `chat.test.ts`, chat config/env vars), `@meridian/web` (`ChatWidget.tsx`, `contextBus.tsx`, `streamChat`, Workbox `/api/chat/stream` rule, `chat.test.tsx`, `Ask Meridian` / `Open AI` triggers), `.env.example`, and `scripts/quickstart.mjs`.
  - Preserved Stage-2 Critical News Triage (`pipelines/news/triage/`, `gemini-2.5-flash-lite` primary / `gemini-2.5-flash` fallback) and Gemini quota governance (`ai/quotaGovernor.ts` daily PT triage cap + sliding 60s RPM ceiling for `triage` and `anomaly_search`), with non-destructive `AND bucket IN ('triage', 'anomaly_search')` SQLite quota query filtering on `gemini_quota_usage` and decoupled optional Discord bot callbacks (including removing orphaned `generateDigestSummary` from `discord/bot.ts` and `discord/commands.ts`).
  - Full Definition of Done verification pass green: `npm run build -w @meridian/shared` → `npm run typecheck` → `npm run build` → `npm run test` (**109/109 passing**: `@meridian/shared` 20, `@meridian/backend` 52, `@meridian/web` 37) → `npm run smoke` (4/4 steps passed), with **26** SQLite tables verified. Updated `AI_PROJECT_HANDBOOK.md` (header, §2–§6, §10–§11, §13, §15), and checked `AGENTS.md` against all 6 update triggers — no changes needed.

- **`2026-11-28` (`v0.6.0` → next release, Admin Portal inside Settings & self-service account deletion):**
  - Added `'account_deleted'` to `ActivityEventType` in `packages/shared/src/types/user.ts`.
  - Added `DELETE /api/auth/me` in `apps/backend/src/routes/auth.ts`: authenticates via `req.user` (`401 AUTH_REQUIRED`), blocks admin accounts (`role === 'admin' || isConfiguredAdminUsername(...)` → `403 ADMIN_DELETE_FORBIDDEN`), deletes regular user + sessions + user-scoped SQLite data via `storage.deleteUserAndData(req.user.id)`, clears `meridian_session` (`; Secure` strictly via `Boolean(req.secure)`), and records `account_deleted` in `activity_logs` (`route: '/api/auth/me'`, `statusCode: 200`).
  - Moved Admin Portal inside `SettingsPage.tsx` as a Flat 2D `GlassSegmentedPill` switcher (`Settings` | `Admin Portal`, synced with `?tab=admin`, visible only when `user.role === 'admin'`), removed the standalone `Admin` tab from `AppShell.tsx` (restoring the clean 6-tab dock), added `embedded` prop to `AdminPage.tsx` (plus `account_deleted` log filter/badge support), and updated `/admin` in `App.tsx` to redirect admins to `/settings?tab=admin` and non-admins to `/`.
  - Added self-service `deleteMyAccount()` (`apps/web/src/lib/api.ts`) and `deleteAccount()` (`apps/web/src/hooks/useAuth.ts`, purging caches + resetting per-user stores), wired to an inline two-step `Delete Account` (`Confirm Delete` / `Cancel`) button in `SettingsPage.tsx`'s `Account` card for regular users only (hidden for admins).
  - Updated `apps/backend/src/__tests__/adminGate.test.ts` (+1 test) and `apps/web/src/__tests__/admin.test.tsx` (+1 test, updated for embedded Admin Portal + 6-tab dock) — **116/116 tests passing** + `npm run smoke` green. Checked `AGENTS.md` against all 6 update triggers — no changes needed.
- **`2026-11-28` (`v0.5.1` → next release, Tailscale Funnel gate, waitlist approval & `/admin` console):**
  - Added shared RBAC/waitlist/activity types in `packages/shared/src/types/user.ts` (`UserRole`, `UserStatus`, `AdminUserSummary`, `AdminUsersResponse`, `ActivityEventType`, `ActivityLogEntry`, `AdminActivityLogsResponse`, extended `UserAccount` & `UnlockStatus`).
  - Hardened backend (`apps/backend/src/utils/security.ts`, `storage/sqlite.ts`, `routes/owner.ts`, `routes/auth.ts`, `routes/admin.ts`, `routes/chat.ts`, `app.ts`, `index.ts`, `config.ts`, `.env.example`): socket-anchored LAN vs Funnel origin classification (bypassing `SERVER_ACCESS_TOKEN` on direct RFC-1918 LAN & direct loopback while failing closed on Funnel/proxied requests for both REST and `/ws` upgrades), timing-safe HMAC-SHA256 secret verification, IPv6 `/56`-masked rate limiters on `/api/unlock` & `/api/auth/*`, non-destructive `users.role`/`users.status` migration preserving existing users as `'approved'`, waitlist signup (`pending`, `MAX_PENDING_USERS=25`), env-configured `ADMIN_USERNAME`/`ADMIN_SECRET`, `/api/admin/*` router (`GET /users`, `approve`, `suspend`, `force-logout`, `DELETE`, `GET /logs`), and bounded `activity_logs` (26th SQLite table; 5,000-row / 30d O(log N) retention pruning).
  - Built Flat 2D pill frontend pages & PWA hardening (`apps/web/src/pages/UnlockPage.tsx`, `AccessStatusPage.tsx`, `AdminPage.tsx`, updated `LoginPage.tsx`, `App.tsx`, `AppShell.tsx`, `useAuth.ts`, `lib/api.ts`, `lib/contextBus.tsx`, `vite.config.ts`): 4-stage unlock → login (optional `Admin Sign In` toggle) → waitlist/suspended → workspace gate, admin-only `/admin` route & dock tab, Workbox `navigateFallbackDenylist` + `/api/admin/*` & `/api/unlock` `NetworkOnly` + client cache purge on lock/logout/401/403.
  - Added explicit opt-in `--funnel` mode to `ops/setup-tailscale-remote.sh` (ports `8443`/`10000` only, aborts unless `SERVER_ACCESS_TOKEN` is set in `.env`, warns if admin vars unset, prints exact `nodeAttrs` ACL instructions on failure, preserves private Serve default and UFW/power coexistence).
  - Extended `scripts/smoke.mjs` (`activity_logs` table check, `/api/unlock/status`, waitlist `pending` → `403 ACCOUNT_PENDING` → admin login → approve → `200 /api/settings` → `/api/admin/logs`), updated `AGENTS.md` (Trigger #1 — updated invariant #3 for local SQLite waitlist auth, env admin credentials, and remote-only Funnel gate), and updated `AI_PROJECT_HANDBOOK.md` (§0, §2, §3, §4, §5, §7, §9, §11, §13, §14, §15; **26 SQLite tables**, **114 passing tests**).
- **`2026-11-28` (`v0.5.1`, docs sync):**
  - Synced `AI_PROJECT_HANDBOOK.md` to verified live release `v0.5.1` (`026bdf7` / build `dd38117`) and live `labserver` state: updated header, documented `PUBLIC_BASE_URL` and live-verified Tailscale Serve `:8443` / UFW / 24/7 power hardening in §9.3–§9.4, added remote `:8443` timeout troubleshooting row in §10, and noted planned Option 1 (Tailscale Funnel + `SERVER_ACCESS_TOKEN`) in §13. Checked `AGENTS.md` against all 6 update triggers — no changes needed.
- **`2026-11-28` (`v0.5.0` → next release, setup script fix):**
  - Fixed `ops/setup-tailscale-remote.sh` to check `tailscale serve status` before invoking `tailscale funnel --https=<port> off`, avoiding a CLI hang when Funnel is not yet enabled on the tailnet.
- **`2026-11-28` (`v0.4.0` → next release, remote HTTPS & 24/7 hardening):**
  - Hardened backend proxy, cookie, CORS, WebSocket, and PWA caching (`apps/backend/src/app.ts`, `index.ts`, `routes/auth.ts`, `routes/owner.ts`): switched Express `trust proxy` to `'loopback'`, relied strictly on `req.secure` (blocking `X-Forwarded-Proto` spoofing from LAN clients while issuing `; Secure` cookies over Tailscale Serve HTTPS), preserved `; Secure` on logout cookie clearing, added `Cache-Control: no-store` on `/api/auth/*` and `/api/unlock/*`, tightened `isOriginAllowed()` to exact `PUBLIC_BASE_URL` origin equality and HTTPS-only `https://*.ts.net`, enforced origin validation on `/ws` WebSocket upgrades (`403` on disallowed `Origin`), and set `Cache-Control: no-cache` on `sw.js`/`registerSW.js`/`manifest.webmanifest`/SPA fallback.
  - Updated `apps/web/vite.config.ts` Workbox `runtimeCaching` so `/api/auth/*`, `/api/unlock/*`, `/api/health`, `/api/server/*`, `/api/stream`, `/api/chat/stream`, and user-scoped endpoints (`/api/settings`, `/api/watchlist`, `/api/portfolio`, `/api/alerts`, `/api/topics`, `/api/noise-blocklist`) always use `NetworkOnly` over HTTPS PWA instead of `StaleWhileRevalidate`.
  - Added 2 backend security & proxy tests in `apps/backend/src/__tests__/auth.test.ts` (verifying loopback proxy HTTPS `; Secure` + `no-store`, LAN HTTP spoof resistance, and strict `isOriginAllowed` origin checks).
  - Added `ops/setup-tailscale-remote.sh` to idempotently install/enable Tailscale, configure private `tailscale serve --bg --https=8443` (Funnel OFF), populate `PUBLIC_BASE_URL`, add UFW `tailscale0` coexistence rules, and harden `labserver` 24/7 lid-close/sleep/Wi-Fi settings. Updated `AI_PROJECT_HANDBOOK.md` (§2, §4.1, §5.3, §9.4–9.5, §11, §14, §15).
- **`2026-11-28` (`v0.3.0` → next release, CI fix):**
  - Fixed `.github/workflows/ci.yml` (`release` job, `Commit version bump and push tag atomically`) to pass `TARGET_BRANCH`, `RELEASE_VERSION`, `RELEASE_TAG`, `RELEASE_BUMP`, and `RELEASE_REASON` via `env:` instead of interpolating `${{ steps.bump.outputs.* }}` directly into bash double quotes, preventing bash syntax errors when commit subjects contain double quotes or parentheses.
- **`2026-11-28` (`v0.2.2` + local accounts):**
  - Added username-only local SQLite user accounts and DB-backed `HttpOnly` `meridian_session` cookies (`packages/shared/src/types/user.ts`, `apps/backend/src/routes/auth.ts`, `apps/backend/src/app.ts`) with zero passwords/JWTs/cloud DBs.
  - Added `users` and `user_sessions` tables (25 total SQLite tables) plus non-destructive atomic `migrateUserOwnedTables()` scoping `app_settings`, `watchlist`, `portfolio_positions`, `custom_watch_topics`, `alert_rules`, and `alert_events` by `user_id` (`DEFAULT_USER_ID = 'default'` fallback for unauthenticated/API/Discord callers).
  - Added frontend auth gate (`LoginPage.tsx`, `useAuth.ts`), `credentials: 'include'` API helpers (`lib/api.ts`), per-user store sync/reset on login/logout (`useTheme.ts`, `useWatchlist.ts`, `usePortfolio.ts`, `useAlerts.ts`), header `@username` + `Log Out` controls (`AppShell.tsx`), and `SettingsPage.tsx` `Account` card.
  - Added `apps/backend/src/__tests__/auth.test.ts` (5 tests) and `apps/web/src/__tests__/auth.test.tsx` (4 tests), updated `apps/web/src/__tests__/core.test.tsx` and `scripts/smoke.mjs` (`users`/`user_sessions` + `/api/auth/*` flow), and updated `AGENTS.md` invariant #3 for username-only local SQLite auth. Verified 101/101 tests and smoke suite passing.
- **`2026-11-28` (`v0.2.2`, docs-only):**
  - Added an explicit "docs may be outdated — verify before relying" warning at the top of §0 and in `AGENTS.md`.
  - Added "When to Update This File" trigger rules to `AGENTS.md` and a matching rule in §0.6 so AIs update `AGENTS.md` only for major changes.
- **`2026-11-28` (`v0.2.2`, docs-only):**
  - Restructured `AI_PROJECT_HANDBOOK.md` into an AI operating manual: added Table of Contents, §0.1–§0.6 (First 5 Minutes, Source-of-Truth Hierarchy, Know → Verify → Research → Build workflow, Definition of Done, Stop/Ask boundaries, Maintenance rules), **§6 Recipes**, **§7 External Services & Official Docs**, **§13 Known Drift**, **§14 Research Log**, new bug-tracing rows in **§10**, and PowerShell count-verification commands in **§11**.
  - Verified exact `apps/backend/src/routes/owner.ts` routes (corrected `POST /alerts/:id/read`), documented `LiveSocialSentimentAdapter` (`adapters/news/social.ts`) wiring in `NewsService`, added missing frontend hooks/lib entries (`useWatchlist.ts`, `usePortfolio.ts`, `useAlerts.ts`, `usePwaInstall.ts`, `lib/format.ts`), and corrected `discord.js` version reference to `^14.28.1`.
  - Created root `AGENTS.md` pointing agents to `AI_PROJECT_HANDBOOK.md` and prepended stale-doc warning banners to `DESIGN_GUIDE.md`, `PROJECT_PROMPT_V2.md`, and `README.md`.
- **`2026-11-28` (`v0.2.2`):**
  - Updated `apps/backend/src/app.ts`: allowed RFC-1918 private LAN IPs (`10.x.x.x`, `192.168.x.x`, `172.16-31.x.x`) and `.local`/`.lan`/`.home` origins in `isOriginAllowed()`, and disabled `hsts` and `crossOriginOpenerPolicy` in `helmet()` so mobile browsers accessing `http://10.0.0.180:4100` over home LAN are never forced onto HTTPS or blocked by CORS on `PUT`/`POST` mutations.
  - Hardened `.github/workflows/ci.yml` and `scripts/auto-version.mjs` against rapid back-to-back pushes: release job now verifies `HEAD == origin/<branch>` before committing and pushes branch commit BEFORE creating/pushing the git tag (preventing orphaned tags on non-fast-forward rejections); `auto-version.mjs` excludes `*.md` docs from code diff line counts and always bumps strictly above the highest existing `v*` tag.
- **`2026-11-28` (`v0.2.1`):**
  - Deleted entire `apps/web/src/engine/liquidGlass/` (11 files) and converted all UI tokens, primitives (`components/glass/*`), charts (`HistoricalChart.tsx`), and all 8 pages to a fast, flat 2D pill-shaped UI with zero `backdrop-filter`, zero JS springs, and zero sliding droplets.
  - Fixed `SettingsPage.tsx` duplicate state & double-PUT races, memoized `useTheme.ts` with minimal `PUT /api/settings` patches, fixed `useOwnerSettings.ts` re-fetch loop, and fixed desktop top header spacing/overlap (`1024px–1440px`) + `gemini-quota-orb` sizing (`34px`).
  - Added automatic semantic versioning (`scripts/auto-version.mjs`, `packages/shared/src/version.ts`, `autoVersion.test.ts`), exposed `version`/`buildSha`/`releasedAt` on `/api/health` and `/api/server/health`, and added live version badge to `SettingsPage.tsx`.
  - Replaced local stubbed `discord.js` & `@resvg/resvg-js` packages with real npm packages (`discord.js@^14.28.1`, `@resvg/resvg-js@2.6.2`) and added Linux `npm/cli#4828` workaround in `.github/workflows/ci.yml` and `ops/deploy-ubuntu.sh`.
  - Provisioned `labserver` (`hyder@10.0.0.180:4422`): installed Node `v22.14.0` in `~/.local/node`, registered read-only GitHub deploy key, cloned to `~/meridian`, configured production `.env` (`HOST=0.0.0.0`, `PORT=4100`), installed & started GitHub Actions self-hosted runner (`v2.338.2`, `labserver-meridian`) + scoped `/etc/sudoers.d/meridian-deploy`, and verified first end-to-end CI → Auto-Version (`v0.2.1`) → Live Laptop Deploy.
  - Created this living `AI_PROJECT_HANDBOOK.md`.

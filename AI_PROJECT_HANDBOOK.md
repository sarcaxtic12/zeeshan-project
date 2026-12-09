# Meridian V2 — Exhaustive AI Project Handbook & Living Architecture Reference

> **Current App Version:** `v4.3.0` → next release (auto-bumped by CI/CD on every push to `master`)
> **Last Updated:** `2026-12-09`
> **Handbook facts last verified against code:** `2026-12-09` (`v4.3.0` + Tier 1–2 Security, Multi-User Isolation, Supply-Chain, Reliability, Performance & Architecture Fitness Hardening)
> **Repository:** `https://github.com/<owner>/<repo>.git` (Private, default branch: `master`)
> **Production Server:** `labserver` (`ssh lab` / `ssh -p 4422 <server-user>@<server-lan-ip>`, LAN URL `http://<server-lan-ip>:4100`)
> **Local Private Reference (gitignored):** See [`LOCAL_SERVER_INFO.md`](./LOCAL_SERVER_INFO.md) on your local machine for the exact server IP, SSH user, deploy key names, local Windows path, and GitHub repo/runner names (never uploaded to GitHub).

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
- [12. GitHub CLI Quick Checks](#12-github-cli-quick-checks)
- [13. Known Drift, Tech Debt & Open Questions](#13-known-drift-tech-debt--open-questions)
- [14. Research Log](#14-research-log)
- [15. Living Change Log](#15-living-change-log-every-ai-must-append-here-on-every-change)

---

## 0. AI Operating Protocol

> [!WARNING]
> **This handbook may not be accurate or up to date.** It (and `AGENTS.md`, `README.md`, and `DECISIONS.md`) was written by earlier AI sessions and can drift from reality: files get renamed, counts change, versions bump, and server state moves. **Double-check everything against the actual code, config, git history, or live system before relying on it.** Use this document to know *where to look*, not as proof of *what is true*. When you find a mismatch, trust the code, fix the doc, and log it in §13 / §15.

Read these three mandatory rules and the operating sub-sections **before** touching a single file:

1. **STILL INSPECT THE ACTUAL PROJECT FILES BEFORE WORKING:**
   This handbook is designed to give you an instant, comprehensive head start so you can trace bugs and understand the entire system immediately. **However, you MUST still read the relevant source files directly before editing or making claims about code** — verify exact line-level implementation, discover anything added or nuanced outside this summary, and never guess file contents when you can read them.
2. **AUTO-UPDATE THIS HANDBOOK ON EVERY SINGLE CHANGE (NON-NEGOTIABLE):**
   **Every single time you make a change to this project — no matter how small the fix, how many prompts deep into a conversation you are, or whether the user reminded you — you MUST update `AI_PROJECT_HANDBOOK.md` before finishing your response.**
   - Update any affected sections (routes, functions, files, hooks, DB tables, env vars, CI/CD steps, server config, known gotchas, or version/date header).
   - Append a concise entry to **Section 15 (Living Change Log)** at the bottom of this file.
   - This keeps the document permanently accurate as the handoff source of truth for the next AI session.
3. **NEVER VIOLATE THESE HARD PROJECT INVARIANTS:**
   - **$0/month Operational Budget:** Free data feeds only (Yahoo Finance v8, Bank of Canada Valet FX, SEC EDGAR, Google News / Wire RSS, StockTwits / Reddit sentiment, optional Finnhub / FMP free tier) + Gemini API Free Tier only. Never add paid APIs or cloud databases.
   - **Strict Zero-Fake-Data Policy:** Zero synthetic OHLCV generators, zero mock quotes, zero fake news headlines, zero fake analysts, zero fake Congress trades, zero hardcoded FX fallbacks (`1.38`/`1.3842`), and zero fabricated earnings timing or market caps. If a live feed fails, fall back strictly to real cached SQLite data marked `provenance: 'cached'` or honestly display `unavailable` / `—`.
   - **Local SQLite Auth & Remote Access Gate (Zero Auth-Provider Bloat):** Local username-only waitlist accounts stored in SQLite (`users` with `role`/`status`, `user_sessions`, `activity_logs`) with env-configured `ADMIN_USERNAME`/`ADMIN_SECRET`, DB-backed `HttpOnly` `meridian_session` cookies, per-user `user_id` scoping (`DEFAULT_USER_ID = 'default'` fallback for unauthenticated localhost/LAN API/Discord/smoke callers), and a remote-only `SERVER_ACCESS_TOKEN` passphrase gate for public Tailscale Funnel (bypassed on direct RFC-1918 LAN & direct loopback). Still $0/month, zero regular-user passwords, zero JWTs, and no Postgres/Redis/Docker-compose bloat — one SQLite WAL file (`./data/meridian.db`).
   - **Two-Layer Pill UI (`DESIGN.md` — Zero Liquid Glass Bloat):** The old `engine/liquidGlass` (JS springs, droplet morphing, specular rims, ambient mist canvas) was **intentionally deleted**. Content layer (`[data-layer="content"]` — cards, tables, charts, reading wells, sheets, snackbars, gates) is 100% opaque Flat 2D with zero `backdrop-filter`; `.control-toolbar-surface` (`[data-layer="control"]`) uses airy frosted blur (`18px` / `175%` saturation, `0.50` alpha, `0.54` OLED) strictly on floating navigation docks with automatic opaque fallbacks (`prefers-reduced-transparency`, `[data-contrast="high"]`, `forced-colors`); `motion/react` (`LazyMotion` + `domDrag`) is permitted strictly for pointer-driven pill gestures and route transitions.
   - **Ubuntu Laptop Coexistence:** `labserver` runs other services (notably `pihole-FTL` on ports `53/80/443`, Docker, Samba). Keep Meridian strictly on port `4100` (never `80/443/4422`), capped at `MemoryMax=350M`, `CPUQuota=40%`, `Nice=10`, `--max-old-space-size=256`.
   - **Never Commit Secrets:** Never write API keys, tokens, passwords, or personal user-home paths into `AI_PROJECT_HANDBOOK.md` or any tracked file. `.env` is gitignored and enforced by `npm run lint:arch`.

### 0.1 First 5 Minutes (Read Order)
1. Read **§0–§2** of this handbook to align on invariants, source-of-truth rules, and workspace layout.
2. Check live git state in Windows PowerShell: `git status`, `git log --oneline -10`, and `git pull --ff-only origin master` (so local history includes the latest CI auto-bumped release commit).
3. Read the handbook section covering the area you will touch (§3 Shared, §4 Backend, §5 Frontend / `DESIGN.md`, §8 CI/CD, or §9 `labserver`).
4. Read the actual source files you plan to reference or modify.
5. Consult `DECISIONS.md` Part II (`ADR-V2-*`) only if you need the historical rationale behind an architectural decision.

### 0.2 Source-of-Truth Hierarchy
When documents disagree, always trust the higher-ranked source — then fix the lower-ranked one or record the discrepancy in **§13 (Known Drift)**:
1. **Actual code and config** (`packages/`, `apps/`, `tokens/`, `scripts/`, `ops/`, `.github/workflows/ci.yml`, `package.json`) — always wins.
2. **This handbook (`AI_PROJECT_HANDBOOK.md`) & [`DESIGN.md`](./DESIGN.md)** — living operational and UI design-system references.
3. **`DECISIONS.md` Part II (`ADR-V2-*`)** — authoritative V2 architectural decision records.
4. **`README.md`** — product overview and quick start; verify exact implementation details against code.
5. **`DECISIONS.md` Part I** — historical V1 context only; ignore unless explicitly asked.

### 0.3 Know → Verify → Research → Build Workflow
1. **Know:** Use this handbook to locate modules, routes, hooks, tables, and operational constraints in seconds.
2. **Verify:** Read the real files. For anything not covered in this handbook, search the repo directly:
   - Windows PowerShell search (excludes `node_modules`/`dist` by targeting `src` or filtering):
     `Get-ChildItem -Recurse -File apps,packages | Where-Object { $_.FullName -notmatch 'node_modules|\\dist\\' } | Select-String -Pattern "YourPattern"`
   - Primary entrypoints to trace from: `packages/shared/src/index.ts`, `apps/backend/src/app.ts`, `apps/web/src/App.tsx`.
3. **Research (MANDATORY before building):** Before building any new feature, adding or upgrading a dependency, touching an external API, or changing security/CI/deploy:
   - Search online for current **official documentation**, **best practices**, **breaking changes**, **rate limits**, **terms of service**, and **security advisories** (see starting links in **§7**).
   - Prefer official vendor/library docs over blog posts, and **check publication/update dates** because AI model names, free-tier quotas, and SDK APIs change frequently.
   - Verify every proposed solution still satisfies the `$0` budget, Zero-Fake-Data, Local SQLite Auth, Two-Layer Pill UI (`DESIGN.md`), and `labserver` coexistence invariants.
   - Record key external findings and decisions in **§14 (Research Log)**.
4. **Build:** Make the smallest clean change that fits existing repo patterns, then complete the Definition of Done.

### 0.4 Definition of Done Checklist
Before considering any code change complete:
- Run the full verification pipeline from repo root (in PowerShell, check `$LASTEXITCODE` between steps):
  `npm run build -w @meridian/shared` → `npm run typecheck` → `npm run build` → `npm run lint:ui` → `npm run lint:arch` → `npm run test` → `npm run smoke` → `npm run test:e2e` — all green (plus `node --test scripts/lint-arch.test.mjs` when touching architecture linter / ops / auto-version scripts).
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

**Meridian V2** is a personal, self-hosted market intelligence & critical news server designed to run 24/7 on a repurposed Ubuntu laptop (`labserver`) and be accessed from Windows desktop and Android phone on home Wi-Fi (or via Tailscale Serve / gated Tailscale Funnel HTTPS outside the home).

### Why Single-Process Architecture?
Instead of running separate Nginx, Redis, Postgres, frontend server, and worker containers (which burn RAM and complicate recovery after power loss), Meridian runs as **one lean Node.js 22+ process** (`apps/backend/dist/index.js`):
- Serves **REST API** (`/api/*`), **WebSocket realtime hub** (`/ws`), and **SSE fallback** (`/api/stream`).
- Serves the **pre-built Vite PWA frontend** (`apps/web/dist`) directly from Express (`SERVE_STATIC_WEB=true`).
- Persists all market caches, triage logs, portfolio holdings, watchlists, alerts, settings, waitlist accounts/sessions/audit logs, and Gemini quota counters in **one local SQLite WAL file** using Node 22+'s built-in `node:sqlite` (`DatabaseSync` — zero native C++ `better-sqlite3` build pain).
- Runs an **adaptive 3-regime background scheduler** (live market / extended hours / closed) and an optional **2-way Discord Sentinel bot** (`discord.js` v14 + `@resvg/resvg-js` PNG charts).

---

## 2. Monorepo Workspace Map

Root uses npm workspaces (`package.json`, Node `>= 22.0.0`, npm `>= 10.0.0`, cross-platform `package-lock.json` verified with `npm ci`):

| Workspace / Folder | Package Name | Purpose |
|---|---|---|
| `packages/shared/` | `@meridian/shared` | Shared TypeScript types, nullable FX-safe financial/portfolio/anomaly math, US market hours logic, curated static JSON reference data (`tickers.json`, `funds.json`, `entity-graph.json`, `macro-symbols.json`, `macro-calendar.json`), and auto-generated `src/version.ts`. |
| `apps/backend/` | `@meridian/backend` | Express REST API, WebSocket/SSE hub (per-user `broadcastToUser`, 64 KiB `maxPayload`, backpressure caps), `node:sqlite` WAL storage, in-memory cache, free market/FX/RSS/social/SEC adapters, 3-stage Critical News Funnel, Gemini quota governor + 15s timeouts, optional Discord bot, backfill/backup CLI scripts. |
| `apps/web/` | `@meridian/web` | React 18 + Vite 6 + Tailwind CSS + `vite-plugin-pwa` frontend organized under `src/features/<feature>/`. Pill-First Financial Workstation UI (`DESIGN.md`), dual USD/CAD pricing, interactive SVG charts, Bubble Market Map, Command Palette (`Ctrl/Cmd+K`), and Playwright visual audit (`e2e/audit.spec.ts`, `e2e/pill-nav-ux.spec.ts`). |
| `tokens/` | — | W3C DTCG 2025.10 source tokens (`primitive`, `semantic.{light,dark,oled,high-contrast,cvd,density}`, `component.pill`). |
| `scripts/` | — | `auto-version.mjs` (automatic semantic versioner), `build-tokens.mjs` (DTCG compiler), `check-contrast.mjs` (WCAG 2.2 AA + APCA Lc gate), `lint-ui-tokens.mjs` (UI token/boundary + Stylelint gate), `lint-arch.mjs` + `lint-arch-baseline.json` + `lint-arch.test.mjs` (mechanical backend/web architecture, secret, and home-path fitness gate), `run-e2e.mjs` (Playwright E2E runner), `smoke.mjs`, `quickstart.mjs`. |
| `ops/` | — | `deploy-ubuntu.sh` (idempotent Ubuntu `npm ci` build, atomic backup, `/usr/local/sbin/meridian-install-unit` deploy & strict health check), `meridian-install-unit.sh` (validated root-owned unit installer wrapper), `meridian-host-helper.{mjs,service}` & `setup-host-helper.sh` (root-owned `/usr/local/libexec/meridian/` host telemetry/fan/allowlisted-service helper), `setup-tailscale-remote.sh` (Tailscale Serve/Funnel + UFW + 24/7 power-hardening), `meridian.service` (systemd unit with coexistence resource caps), `setup-github-runner.sh` (self-hosted runner + `Nice=10`/`MemoryMax=300M` drop-in + scoped sudoers), `ecosystem.config.cjs`, `install-windows-task.ps1`. |
| `.github/workflows/` | — | `ci.yml` — 4-job CI/CD pipeline (`ci` → `visual-e2e` → `release` [`needs: [ci, visual-e2e]`] → `deploy` [`needs: [ci, visual-e2e, release]`] on `labserver`). |

---

## 3. Shared Layer Deep Dive (`packages/shared`)

Entry point: `packages/shared/src/index.ts` (MUST be built first via `npm run build -w @meridian/shared` before backend/web typecheck or build whenever shared types/data change!).

### Key Files & Functions
- **`packages/shared/src/version.ts`** *(AUTO-MANAGED by `scripts/auto-version.mjs`)*:
  Exports `APP_VERSION`, `APP_MIN_SUPPORTED_VERSION`, `APP_BUILD_SHA`, `APP_RELEASE_TYPE` (`'major' | 'minor' | 'patch' | 'initial'`), `APP_RELEASED_AT`. Consumed by backend `/api/health`, `/api/release`, `/api/server/health`, and frontend `SettingsPage.tsx` / `usePwaUpdate.ts`.
- **`packages/shared/src/index.ts`**:
  - `TOP_12_BELLWETHERS`: `['NVDA','AAPL','MSFT','AMZN','GOOGL','META','TSLA','AVGO','BRK-B','JPM','LLY','AMD']`
  - `normalizeTickerSymbol(symbol)`: Uppercases and normalizes US share-class dots (`BRK.B` → `BRK-B`) while preserving `.TO` Canadian TSX suffixes (`XEQT.TO`, `VFV.TO`, `SHOP.TO`). **Bug-tracing note:** Always normalize tickers through this before DB/map/API/WS lookups (enforced across both backend and frontend).
  - `getTickerProfile(symbol)`, `getFundProfileById(id)`, `getMacroSymbol(symbol)`, `getEntitiesForTicker(symbol)`: O(1) indexed lookups over static reference JSONs.
  - `RELEASE_MANIFEST` & `getReleaseInfo()`: Typed release manifest (`packages/shared/data/releases.json`) and server release payload builder (`ReleaseInfoResponse`).
  - `DEFAULT_APP_SETTINGS`: Canonical defaults (`theme: 'daylight'`, `primaryCurrency: 'CAD'`, `defaultChartRange: '1Y'`, Discord categories, quiet hours, anomaly thresholds).
- **`packages/shared/src/math/financial.ts`**:
  - Nullable FX-safe dual-currency helpers (`tryConvertUsdToCad`, `tryConvertCadToUsd` returning `number | null`; widened `convertUsdToCad`, `convertCadToUsd` returning `0` on null/invalid FX, never `NaN`), `calcSma`, `calcMaxDrawdown`, `calcTopDrawdowns`, `calcTotalReturn`, `calcVolatility`, `computePortfolioPositionMetrics`, `computePortfolioSummary` (supports `fxRate: number | null` without `NaN` while pricing USD holdings accurately), and rolling anomaly z-score / relative-volume helpers.
- **`packages/shared/src/math/marketHours.ts`**:
  - `getMarketStatus(date)`: Computes America/New_York NYSE/Nasdaq session (`open` | `pre` | `after` | `closed`), US holidays, and exact `countdownSec` to next session transition. Drives both the backend adaptive scheduler and the frontend header clock (`useMarketClock.ts`).
- **`packages/shared/data/*.json`** *(curated reference metadata — NOT fake market prices)*:
  - `entity-graph.json`: 57 C-suite executives (e.g., Jensen Huang → NVDA), 13 supply-chain nodes (TSMC, ASML, CoWoS, SK Hynix, Foxconn), 17 products, 12 regulatory/macro nodes. Powers Command Palette executive search and News Stage-1 local entity scoring.
  - `tickers.json` (tracked equity profiles + `^GSPC` benchmark), `funds.json` (13F institutional fund CIKs), `macro-symbols.json` (SPX, IXIC, DJI, TSX, US10Y, VIX, GOLD, WTI, DXY, BTC), `macro-calendar.json` (FOMC/CPI/macro event dates), `releases.json` *(AUTO-MANAGED by `scripts/auto-version.mjs`: `latestVersion`, `minSupportedVersion`, and capped `releases[]` structured notes)*.
- **Type modules (`packages/shared/src/types/*.ts`)**:
  `market.ts` (nullable `FxRate.rate`, `Quote.priceCad`/`changeCad`/`fxRate`/`marketCapBillions`, `CompanyProfile.marketCapBillions`, `HistoryResponse.fxRate`, `BubbleMarketStock.priceCad`/`marketCapBillions`), `news.ts`, `smartMoney.ts`, `release.ts` (`ReleaseType`, `ReleaseNotesSection`, `ReleaseEntry`, `ReleaseManifest`, `ReleaseInfoResponse`, `compareSemver`, `isMandatoryUpdate`), `user.ts` (`UserRole`, `UserStatus`, `UserAccount`, `AuthSessionResponse`, `UnlockStatus`, `AdminUserSummary`, `AdminUsersResponse`, `ActivityEventType`, `ActivityLogEntry`, `AdminActivityLogsResponse`, `AppSettings`, `ServerHealthMetrics`, `GeminiQuotaStatus`, `PortfolioSummary` with nullable `fxRate`, `WatchlistItem`, `AlertRule`, `AlertEvent`, `CustomWatchTopic`, `NoiseBlocklistEntry`), `ws.ts` (`WsServerMessage`, `WsClientMessage`, `StateSyncDomain` including `'alerts'`), `uiProps.ts`, `calendar.ts` (nullable `EarningsCalendarItem.timing`).

---

## 4. Backend Deep Dive (`apps/backend`)

### 4.1 Startup Lifecycle (`apps/backend/src/index.ts` & `apps/backend/src/app.ts`)
1. `config.ts` loads `.env` (from repo root and cwd) into typed `AppConfig` via `loadConfig()`.
2. `createApp({ config })` initializes:
   - `SqliteStorage(config.sqlitePath)` → `.init()` (WAL mode, creates all **26** tables incl. `activity_logs`, uses `PRAGMA user_version` integer schema migrations — `v1` legacy V1 table drops + `migrateUserOwnedTables()`, `v2` non-destructive nullable `quotes`/`companies` columns — non-destructively adds `users.role`/`users.status`, runs `storage.syncConfiguredAdmin(cfg.adminUsername)`, seeds defaults, and calls `reconcileStalePendingTriageRows()` on startup so crashed `pending` triage rows transition to `failed` with heuristic fallback).
   - `MemoryCache` (`storage/cache.ts`).
   - `RealtimeHub` (`realtime/hub.ts`) with `WebSocketServer({ noServer: true, maxPayload: 64 * 1024 })`, capped WS/SSE clients (`64` each), capped subscriptions per client (`256`), `ws.bufferedAmount <= 1_048_576` backpressure eviction, and per-user `broadcastToUser(userId, msg)`.
   - `GeminiQuotaGovernor` (`ai/quotaGovernor.ts`) + `withGeminiTimeout()` (`ai/geminiTimeout.ts`, `GEMINI_CALL_TIMEOUT_MS = 15_000`).
   - External adapters: Market (Yahoo v8 + optional Finnhub + optional FMP analyst consensus), FX (Bank of Canada Valet → Open ER → Yahoo FX → cached SQLite or nullable `unavailable` with zero hardcoded FX fallback), News (7+ RSS feeds: SEC 8-K Atom, CNBC Breaking/Markets, Yahoo Finance, MarketWatch, GlobeNewswire, PR Newswire + dynamic Google News RSS + optional Finnhub + StockTwits & Reddit social sentiment), SEC EDGAR (rate-limited to `<= 8 req/s`).
   - Services: `OwnerStateService`, `MarketService` (one-time `ensureBaseTickersSeeded()`), `CalendarService`, `NewsService`, `TriagePipeline`, `SmartMoneyService`, `HostHealthService`, `DiscordBotService`.
   - Security utilities (`apps/backend/src/utils/security.ts`, `utils/safeRegex.ts`): socket-anchored `classifyRequestOrigin()` (classifying direct RFC-1918 LAN & direct loopback as `'lan'` vs Tailscale Funnel / proxied loopback / external IPs as `'remote'`, immune to `X-Forwarded-*` spoofing), `getRateLimitClientKey()` (IPv4-mapped normalization + IPv6 `/56` subnet masking), `timingSafeSecretEquals()` (process-random HMAC-SHA256 + `crypto.timingSafeEqual` + 512-char cap), `constantTimeSecretDummyCheck()`, `isConfiguredAdminUsername()`, `parseCookies()`, and `validateSafeRegexPattern()` / `compileSafeRegex()` (max length 120, nested/stacked quantifier/backreference/lookaround rejection, 256-entry LRU cache).
   - Express middleware: `trust proxy: 'loopback'`, `helmet` (`hsts: false`, `crossOriginOpenerPolicy: false`, `crossOriginResourcePolicy: false`, `contentSecurityPolicy: false`), `cors` (`isOriginAllowed` allows `localhost`, `127.0.0.1`, RFC-1918 private LAN IPs, `.local`/`.lan`/`.home`, and exact `PUBLIC_BASE_URL` origin — disabling wildcard `https://*.ts.net` matching whenever `PUBLIC_BASE_URL` is configured), `express.json`, global `/api` rate limiting (600 req/min) plus tight `/56`-masked limiters on `/api/unlock` (`10` failed / `15 min`) and `/api/auth/*` (`20` / `15 min`), `createAccessGateMiddleware(cfg)` (attaches `req.accessContext`; active on remote/Funnel requests when `SERVER_ACCESS_TOKEN` is set; bypassed on direct LAN/loopback), `createSessionMiddleware(storage)`, `createApprovalGateMiddleware(cfg, storage)` (blocks `pending`/`suspended` sessions with `403 ACCOUNT_PENDING` / `ACCOUNT_SUSPENDED` and remote unauthenticated API callers with `401 AUTH_REQUIRED`), `Cache-Control: no-store` on `/api/auth/*`, `/api/unlock/*`, and `/api/admin/*`, and `Cache-Control: no-store, no-cache, must-revalidate, max-age=0` on `sw.js`, `registerSW.js`, `manifest.webmanifest`, `index.html`, and the `*` SPA fallback (keeping `/assets` at `immutable: true, maxAge: '1y'`).
   - Mounts all REST routers (incl. `/api/admin`) + `/api/health` + `/api/release` + `/api/stream` (SSE) + static `apps/web/dist` SPA fallback (when `SERVE_STATIC_WEB !== 'false'`).
3. `index.ts` attaches HTTP `upgrade` handler strictly for pathname `/ws`, calling `authorizeWebSocketUpgrade()` (origin check via `isOriginAllowed()`, socket-anchored remote unlock gate, session & approval status verification — `403` on bad origin/pending/suspended, `401` on remote locked/unauthenticated), binds `server.listen(config.port, config.host)`, starts optional Discord bot (non-blocking), calls `created.bootstrap()` (seeds initial quotes, macro, news, SEC feeds), and launches `created.startSchedulers()` (passing `feedTracker` callbacks for runtime health telemetry).
4. Graceful shutdown on `SIGINT` / `SIGTERM`: stops scheduler, closes realtime WS/SSE streams, drains HTTP connections (`server.close()` + `server.closeIdleConnections()`), and closes Discord/SQLite only **after** HTTP drain completes (with a 3s force-exit safeguard).

### 4.2 Environment Variables (`apps/backend/src/config.ts`)
Never commit `.env`. Key variables:
- **Core Server:** `NODE_ENV` (`production` on `labserver`), `HOST` (`0.0.0.0` on `labserver`, default `127.0.0.1`), `PORT` (`4100` on `labserver`, `4000` in local Windows `.env`), `SERVE_STATIC_WEB` (`true`), `SQLITE_PATH` (`./data/meridian.db`), `CORS_ORIGIN`, `PUBLIC_BASE_URL` (optional Tailscale HTTPS URL for exact CORS/WS origin pinning and Discord deep links).
- **Remote Access Gate, Admin & Activity Logs:** `SERVER_ACCESS_TOKEN` (remote-only passphrase gate for Tailscale Funnel; bypassed on direct RFC-1918 LAN & direct loopback), `ADMIN_USERNAME` (env-configured admin username, auto-promoted to `role: 'admin', status: 'approved'`), `ADMIN_SECRET` (timing-safe secret required when signing in as `ADMIN_USERNAME`), `MAX_PENDING_USERS` (waitlist cap, default `25`), `ACTIVITY_LOG_MAX_ROWS` (default `5000`), `ACTIVITY_LOG_RETENTION_DAYS` (default `30`).
- **Gemini AI Free Tier:** `GEMINI_API_KEY` (if blank, Stage-2 Gemini triage degrades gracefully to the heuristic safety net without faking output), `GEMINI_TRIAGE_MODEL` (default `gemini-2.5-flash-lite`), `GEMINI_DAILY_CAP_TRIAGE` (default `400`), `GEMINI_MAX_RPM` (default `10`).
- **Optional Free Feeds:** `SEC_EDGAR_USER_AGENT` (required by SEC EDGAR polite-access policy, e.g. `Name email@domain.com`), `FINNHUB_API_KEY` (optional free supplement), `FMP_API_KEY` (optional free analyst consensus for `GET /api/news/stock`, injected via `cfg.fmpApiKey`; honestly `unavailable` when unset).
- **Optional 2-Way Discord Sentinel Bot:** `DISCORD_BOT_TOKEN` (bot stays completely disabled if blank), `DISCORD_GUILD_ID`, `DISCORD_OWNER_USER_ID` (required fail-closed authorization gate for all Discord slash commands and alert buttons), `DISCORD_CHANNEL_CRITICAL`, `DISCORD_CHANNEL_WATCHLIST`, `DISCORD_CHANNEL_FILINGS`, `DISCORD_CHANNEL_HEALTH`.
- **Host Helper Service (Root-Owned Systemd Env):** `MERIDIAN_ALLOWED_SERVICES` (optional comma-separated service allowlist extending the default `meridian.service` in `/usr/local/libexec/meridian/meridian-host-helper.mjs`, always intersected with the critical `labserver` unit denylist).

### 4.3 SQLite WAL Storage (`apps/backend/src/storage/sqlite.ts`)
Uses Node 22+ built-in `node:sqlite` (`DatabaseSync`) with PRAGMAs:
`journal_mode = WAL`, `synchronous = NORMAL`, `foreign_keys = ON`, `temp_store = MEMORY`, `busy_timeout = 5000`, `cache_size = -16000` (~16 MB cap), and `PRAGMA user_version` (`v1`/`v2`) schema versioning.

All **26 tables** (verified via command in **§11**):
- **Auth, Sessions & Activity Audit:** `users` (`id`, `username COLLATE NOCASE`, `role` `'admin'|'user'`, `status` `'approved'|'pending'|'suspended'`, `created_at`, `last_login_at`), `user_sessions` (`token_hash`, `user_id` FK `ON DELETE CASCADE`, `created_at`, `expires_at`, `last_seen_at` — updates throttled to `>= 5m` in `getSessionUser()`), `activity_logs` (`id INTEGER PRIMARY KEY AUTOINCREMENT`, `created_at`, `event_type`, `user_id`, `username`, `ip`, `route`, `status_code`, `metadata_json`, indexed on `(created_at DESC)`, `(user_id, created_at DESC)`, `(event_type, created_at DESC)`)
- **Market & FX:** `companies`, `ohlcv_daily`, `quotes`, `fx_rates`, `macro_quotes`, `calendar_events`
- **News & Critical Triage:** `news_articles`, `sentiment_snapshots`, `news_triage_log`, `alert_cooldowns`, `noise_blocklist`, `feed_etag_cache`
- **Smart Money (SEC EDGAR):** `funds`, `institutional_holdings`, `insider_trades`, `sec_8k_events`
- **Per-User Scoped State (`user_id`, defaulting to `DEFAULT_USER_ID = 'default'`):** `app_settings` (`PRIMARY KEY (user_id)`), `watchlist` (`PRIMARY KEY (user_id, symbol)`), `portfolio_positions` (`UNIQUE (user_id, symbol)`), `custom_watch_topics`, `alert_rules`, `alert_events`
- **AI Quota:** `gemini_quota_usage`

Key storage methods to know when debugging:
- `PRAGMA user_version` migrations & `migrateUserOwnedTables()`: `v1` drops legacy V1 tables and migrates pre-existing single-owner V2 tables under `DEFAULT_USER_ID = 'default'` inside an atomic transaction; `v2` non-destructively migrates `quotes`/`companies` columns to support nullable FX/marketCap (`ARCH-18`/`ARCH-20`).
- `updateAppSettings()`: Runs read-modify-write inside `withTransaction()` to prevent concurrent `PUT /api/settings` lost-update races.
- `getRecentOhlcvCloses(symbols, 20)`: `LIMIT 20 ORDER BY date DESC` query for sparklines (eliminates loading 5Y history per symbol).
- `getNewsArticleById()` & `getNewsArticlesByClusterId()`: Direct PK/cluster lookups for `NewsService.getArticleById()` (eliminates 800-row scan).
- `getInstitutionalHoldingsByFunds()`: Batched bounded 13F query replacing N+1 per-fund `SELECT *` loops in `SmartMoneyService`.
- `reconcileStalePendingTriageRows()`: Startup cleanup transitioning crashed `pending` triage rows to `failed` with heuristic fallback so spinner cards never stick forever.
- `createUser(username, opts?)` & `syncConfiguredAdmin(adminUsername)`: Atomically creates a user row (`usr_<uuid12>`, defaulting to `role: 'user', status: 'pending'`) and seeds `DEFAULT_APP_SETTINGS` + `TOP_12_BELLWETHERS`; `syncConfiguredAdmin` promotes any pre-existing configured admin user non-destructively to `role: 'admin', status: 'approved'`.
- `upsertAdminUser`, `countPendingUsers`, `listUsersWithSessionCounts`, `updateUserStatus`, `deleteUserSessions`, `deleteUserAndData`: Admin user/waitlist lifecycle operations.
- `recordActivityLog` & `pruneActivityLogs(maxRows, retentionDays)`: Records sanitized audit events (strips `secret`/`token`/`passphrase`/`password`/`authorization`/`cookie` keys, caps metadata `<= 1024` bytes), auto-prunes every 25 inserts, and uses O(log N) chunked cutoff pruning inside `runNightlyMaintenance()` (default cap `5,000` rows / `30` days).
- `createHotBackup()`: Executes atomic `VACUUM INTO` into a same-directory `.tmp` file → `fs.fsyncSync` → atomic `fs.renameSync` into `./data/backups/` (cleaning `.tmp` on failure so existing good backups are never destroyed).
- `runNightlyMaintenance()`: Prunes stale caches/logs (incl. `activity_logs`), deletes expired `user_sessions`, and checkpoints WAL.
- `DEFAULT_NOISE_BLOCKLIST`: Pre-seeded clickbait/spam domains (`fool.com`, `zacks.com`, `investorplace.com`, `tipranks.com`, `benzinga.com/opinion`) and title regexes (`should you buy`, `jim cramer says`, etc.).

### 4.4 Data Adapters & Pipelines (`apps/backend/src/adapters/` & `pipelines/`)
- **Market Data (`adapters/market/yahoo.ts`, `finnhub.ts`, `fmpAnalyst.ts`, `index.ts`):**
  - Primary: Yahoo Finance v8 HTTP JSON API (no key needed) for live quotes, intraday/5Y OHLCV bars, and global macro symbols (`^GSPC`, `^IXIC`, `^DJI`, `^GSPTSE`, `^TNX`, `^VIX`, `GC=F`, `CL=F`, `DX-Y.NYB`, `BTC-USD`). Unknown custom-ticker `marketCapBillions` and earnings `timing` stay honestly `null` (zero fabricated `25B` or `BMO`/`AMC`).
  - `MarketService` calls `ensureBaseTickersSeeded()` once (not every 35s quote tick) and removed write-on-GET `syncEarningsCalendar()` from `getUpcomingCalendar()`.
  - Optional FMP analyst consensus (`fmpAnalyst.ts`) uses a bounded LRU `consensusCache` (`200` entries) and injected `cfg.fmpApiKey`.
  - Backfill: `pipelines/market/backfill.ts` (CLI: `npm run backfill` / `npm run backfill:force`).
  - Anomaly detection: `pipelines/market/anomaly.ts` detects sudden intraday % moves / relative volume spikes against `app_settings` thresholds and broadcasts `anomaly` WS frames.
- **FX (`adapters/fx/bankOfCanada.ts`, `openEr.ts`, `yahooFx.ts`):**
  - Waterfall: Bank of Canada Valet API (official USD/CAD) → Open Exchange Rates free endpoint → Yahoo FX → last-known real cached SQLite rate → `{ rate: null, provenance: 'unavailable' }` (zero hardcoded `1.38`/`1.3842` fallbacks).
- **Adaptive 3-Regime Scheduler (`pipelines/market/scheduler.ts`):**
  - `startMarketScheduler()` runs a lightweight supervisor heartbeat (`10s`), dynamically adjusting quote, FX, news, and smart-money polling intervals based on `getMarketStatus(now).session` (`open` vs `pre`/`after` vs `closed`) and invoking `feedTracker` (`quotes`, `macro`, `fx`, `news`, `sec_edgar`) on every tick so `/api/server/health` and `DiscordWatchdog` stay live.
- **News, Social Sentiment & 3-Stage Critical News Funnel (`adapters/news/` & `pipelines/news/`):**
  - Ingestion: `adapters/news/rss.ts` (7+ feeds: SEC 8-K Atom, CNBC Breaking, CNBC Markets, Yahoo Finance RSS, MarketWatch, GlobeNewswire, PR Newswire + dynamic per-ticker/executive Google News RSS, with bounded LRU `memoryEtagCache` [200] + SQLite `feed_etag_cache`), plus optional `adapters/news/finnhubNews.ts`.
  - Social Sentiment: `LiveSocialSentimentAdapter` (`adapters/news/social.ts`), wired into `NewsService` (`pipelines/news/service.ts`) to fetch live **StockTwits and Reddit** symbol sentiment for `GET /api/news/sentiment/:symbol` and `GET /api/sentiment/:symbol` (returns `[]` on failure; zero fake fallback).
  - **Stage 1 (`preScorer.ts` + `dedup.ts` + `tagger.ts`):** Zero-token local filter: checks `noise_blocklist` via `compileSafeRegex()` (`utils/safeRegex.ts`), matches `ENTITY_GRAPH` (executives, supply chain, products, regulatory) + user `watchlist` + `custom_watch_topics`, computes `localScore`, deduplicates clusters. Optional Gemini ticker disambiguation (`tagger.ts`) is routed through `GeminiQuotaGovernor` and `withGeminiTimeout()`.
  - **Live Pending Pulse:** High-signal candidates immediately broadcast `triage_pending` over WebSocket so the UI shows an active spinner card (bounded LRU `memoryRecords` [500]).
  - **Stage 2 (`geminiTriage.ts` + `ai/quotaGovernor.ts` + `ai/geminiTimeout.ts`):** Calls `gemini-2.5-flash-lite` (primary) / `gemini-2.5-flash` (fallback, also quota-governed) with 15s `AbortController` timeouts (`GEMINI_CALL_TIMEOUT_MS = 15_000`) for `severity` (`CRITICAL|HIGH|MEDIUM|LOW`), `catalystType`, `relevancyScore`, `impactDirection`, `surpriseFactor`, `whyItMatters`, `marketImpactHypothesis`. Broadcasts `triage_complete` over WebSocket.
  - **Stage 3 (`cooldown.ts`):** Applies bounded LRU `memoryCooldowns` (500) + SQLite cooldowns + owner's `discordAlertProfile` / category toggles / Quiet Hours before dispatching Discord embeds.
- **Smart Money (`adapters/sec/edgar.ts`, `rateLimiter.ts`, `pipelines/smart-money/`):**
  - Fetches real public SEC Form 8-K material filings, Form 4 insider trades (detects **cluster buys** in `notable.ts`), and lazy on-demand 13F institutional holdings (24h SQLite cache, batched DB reads). Rate-limited strictly to `<= 8 req/s` (`SEC_MAX_REQUESTS_PER_SECOND = 8`) to comply with SEC EDGAR guidelines.
- **Gemini Quota Governor (`apps/backend/src/ai/quotaGovernor.ts`):**
  - Tracks **all** Gemini calls (Stage-2 triage, fallback model calls, ticker disambiguator, and anomaly/Discord `/why` search) by Pacific Time (`America/Los_Angeles`) date in `gemini_quota_usage` (`bucket IN ('triage', 'anomaly_search')`) and enforces `GEMINI_DAILY_CAP_TRIAGE` plus a sliding 60s RPM ceiling (`GEMINI_MAX_RPM`). When exhausted or cooling, Stage-2 Critical News Triage falls back cleanly to the deterministic heuristic safety net.

### 4.5 Complete Backend REST API Reference
Base URL: same-origin in production (`http://<server-lan-ip>:4100`).

| Router File | Mount | Endpoints |
|---|---|---|
| `app.ts` | `/` | `GET /api/health` *(returns `ok`, `version`, `releaseType`, `minSupportedVersion`, `buildSha`, `releasedAt`, `uptimeSec`, `db`, `cache`, `wsClients`, `marketStatus`)*, `GET /api/release` *(public, auth/unlock-exempt, `Cache-Control: no-store, no-cache, must-revalidate, max-age=0`; returns `getReleaseInfo()`)*, `GET /api/stream` *(SSE fallback, capped at 64 clients)* |
| `routes/server.ts` | `/api/server` | `GET /health` *(full `ServerHealthMetrics` incl. `appVersion`, `buildSha`, RSS RAM, SQLite size, live scheduler-updated feed freshness, quota)*, `GET /quota`, `POST /backup` *(admin-gated via `requireAdmin`, atomic `VACUUM INTO`, omits absolute host `path`)* |
| `routes/market.ts` | `/api/market` | `GET /status`, `GET /fx`, `GET /tickers`, `GET /tickers/:symbol`, `GET /tickers/:symbol/history?range=...`, `GET /compare?symbols=...&range=...`, `GET /overview`, `GET /earnings` |
| `routes/macro.ts` | `/api/macro` | `GET /` *(global macro pulse + live USD/CAD FX)* |
| `routes/calendar.ts` | `/api/calendar` | `GET /` *(upcoming earnings & macro countdown events; read-only GET)* |
| `routes/news.ts` | `/api` | `GET /news`, `GET /news/counts`, `GET /news/sentiment/:symbol`, `GET /sentiment/:symbol`, `GET /news/stock` *(company-only feed + StockTwits/Reddit sentiment + optional FMP consensus)*, `GET /news/:id` *(direct PK lookup)* |
| `routes/triage.ts` | `/api/triage` | `GET /feed` *(`watchlistOnly=true` scoped per `req.user?.id ?? DEFAULT_USER_ID`)*, `POST /:id/feedback` *(`requireAdminOrDirectLanOwner`; actions: `useful` / `false_alarm` / `mute_6h`)*, `POST /test-discord` *(`requireAdminOrDirectLanOwner`)* |
| `routes/smartMoney.ts` | `/api/smart-money` | `GET /tickers/:symbol`, `GET /8k`, `GET /funds`, `GET /funds/:fundId`, `GET /insiders`, `GET /alerts` |
| `routes/search.ts` | `/api/search` | `GET /?q=...` *(tickers, executives, funds, and per-user `req.user?.id ?? DEFAULT_USER_ID` custom watch topics)* |
| `routes/auth.ts` | `/api/auth` | `GET /me`, `DELETE /me` *(self-service account deletion for regular users; clears `meridian_session`, deletes user + scoped data, logs `account_deleted`; rejects admins with `403 ADMIN_DELETE_FORBIDDEN` and unauthenticated with `401 AUTH_REQUIRED`)*, `POST /register` *(waitlist `status: 'pending'`, `429 WAITLIST_FULL` cap)*, `POST /login` *(username-only for users, timing-safe `adminSecret` for `ADMIN_USERNAME`, uniform `401 INVALID_CREDENTIALS`)*, `POST /logout` *(`HttpOnly` `meridian_session` cookie, `20 / 15 min` rate limit, `Cache-Control: no-store`; exports `requireAdmin` & `requireAdminOrDirectLanOwner`)* |
| `routes/admin.ts` | `/api/admin` | `GET /users`, `POST /users/:id/approve`, `POST /users/:id/suspend` *(self-protected, revokes sessions)*, `POST /users/:id/force-logout`, `DELETE /users/:id` *(self-protected, atomic delete)*, `GET /logs` *(`eventType`, `username`, `limit`, `offset`)*, plus 7 host-ops endpoints: `GET /server/health`, `POST /server/fan`, `POST /server/service` *(enforces critical-unit hard denylist `403 PROTECTED_SERVICE_UNIT`)*, `POST /server/backup` *(omits absolute host `path`)*, `POST /server/restart-meridian`, `POST /server/reboot`, `POST /server/shutdown` *(all admin-only `401 AUTH_REQUIRED` / `403 ADMIN_REQUIRED`, `Cache-Control: no-store`)* |
| `routes/owner.ts` | `/api` | `GET /unlock/status` *(reports `gateEnabled`, `unlocked`, `bypassedOnLan`, `accessContext`)*, `POST /unlock` *(`10` failed / `15 min` rate limit)*, `POST /unlock/logout`, `GET /settings`, `PUT /settings` *(transactional)*, `GET /watchlist`, `PUT /watchlist`, `POST /watchlist/add-custom`, `DELETE /watchlist/:symbol`, `GET /portfolio`, `PUT /portfolio/:symbol`, `DELETE /portfolio/:symbol`, `GET /topics`, `POST /topics`, `DELETE /topics/:id`, `GET /noise-blocklist`, `POST /noise-blocklist` *(`requireAdminOrDirectLanOwner` + `validateSafeRegexPattern` → `400 UNSAFE_REGEX_PATTERN`)*, `DELETE /noise-blocklist/:id` *(`requireAdminOrDirectLanOwner`)*, `GET /alerts`, `POST /alerts`, `DELETE /alerts/:id`, `POST /alerts/:id/read` *(per-user `req.user?.id ?? 'default'` scoping)* |

### 4.6 Realtime WebSocket (`/ws`) & Event Bus (`apps/backend/src/realtime/hub.ts`)
- **Transport Limits:** `WebSocketServer({ noServer: true, maxPayload: 64 * 1024 })`, max `64` WS clients + `64` SSE clients, max `256` symbol subscriptions per client, and `ws.bufferedAmount <= 1_048_576` slow-consumer eviction.
- **Typed Protocol (`packages/shared/src/types/ws.ts`):**
  - Server pushes `WsServerMessage` frames: `quote`, `fx`, `macro`, `news`, `triage_pending`, `triage_complete`, `anomaly`, `alert`, `state_sync` (`domain: 'watchlist' | 'portfolio' | 'settings' | 'topics' | 'calendar' | 'noise_blocklist' | 'alerts'`), `quota_update`, `market_status`, `server_health`, `heartbeat`.
  - Client sends `WsClientMessage`: `subscribe`, `unsubscribe`, `ping`.
- **Per-User Scoping (`broadcastToUser`):** All user-scoped `state_sync` (`settings`, `watchlist`, `portfolio`, `topics`, `alerts`) and `alert` frames in `ownerStateService.ts` route strictly through `realtime.broadcastToUser(userId, msg)` (matching `meta.userId === userId`, plus `meta.userId === null` for `DEFAULT_USER_ID` direct-LAN clients) so multi-user tabs never receive another account's alerts or state changes.

### 4.7 Optional 2-Way Discord Sentinel Bot (`apps/backend/src/discord/`)
- `bot.ts`: Initializes `discord.js` v14 client only if `DISCORD_BOT_TOKEN` is set; gracefully logs disabled notice otherwise. Enforces a fail-closed `ownerUserId` authorization gate (`handleInteraction` checking `if (!ownerUserId || interaction.user.id !== ownerUserId)`) at the top of `Events.InteractionCreate` before executing any slash command or alert button.
- `commands.ts`: 7 top-level slash commands — `/quote`, `/why`, `/watch` (`add`, `remove`, `list`, `topic`), `/portfolio` (`summary`, `add`, `remove`), `/digest`, `/mute`, and `/server`.
- `embeds.ts`: Rich Discord embeds with nullable-safe dual USD/CAD pricing (`'—'` when FX unavailable), portfolio exposure, and 4 interactive buttons.
- `interactions.ts`: Handles button clicks (e.g., Mark Noise → adds to SQLite `noise_blocklist` + broadcasts `state_sync` to web UI).
- `chartRenderer.ts`: Server-side SVG → PNG chart rasterization using `@resvg/resvg-js`.
- `watchdog.ts`: Monitors Discord connection & backend `feedTracker` health.

---

## 5. Frontend Deep Dive (`apps/web`)

### 5.1 Pill-First Financial Workstation Design System (`DESIGN.md`)
- **Authoritative Spec:** See [`DESIGN.md`](./DESIGN.md). The old `apps/web/src/engine/liquidGlass/` (JS springs, droplet morphing, specular rims, ambient mist) remains deleted.
- **Two-Layer Elevation Boundary:**
  - **Content Layer (`[data-layer="content"]`):** `FlatDataCard`, `SurfaceTile`, tables, charts, `.lg-reading-well`, `AppSheet`, `AppCustomizationSheet`, `AppSnackbarHost`, and auth/unlock gates are 100% opaque Flat 2D with **zero `backdrop-filter`** (maximum 2 visual surface levels on lists/feeds; `.lg-reading-well` reserved strictly for plot/gauge/treemap/table canvases), using theme-aware elevation depth tokens (`--shadow-card`, `--shadow-tile`, `--shadow-orb`, `--shadow-pill`, `--shadow-dock`, reset to `none` under `[data-contrast="high"]` and `@media (forced-colors: active)`).
  - **Control Layer (`[data-layer="control"]` / `.control-toolbar-surface`):** Strictly floating navigation docks (`AppFloatingToolbar` inside `GlassPillDock`) use `backdrop-filter: blur(var(--control-toolbar-blur)) saturate(var(--control-toolbar-saturate))` (`18px` blur, `175%` saturation) over `--control-toolbar-bg` (`0.50` / `0.54` OLED alpha), falling back to 100% opaque `--surface-default` under `prefers-reduced-transparency`, `[data-contrast="high"]`, and `forced-colors`. On mobile (`collapseInactiveLabels`, symmetric `p-1.5` toolbar, `h-10` buttons), inactive dock items show icons only (`>= 48x48px` coarse hitbox via `.coarse-hit-target`) and the active tab expands smoothly (`leading-snug py-0.5` descender headroom) inside the magnetic draggable `SlidingPillTrack` highlight (`inset-y-0` CSS vertical pixel-lock with `0.0px` vertical drift, `Math.round` `x`/`width` relative to `clientLeft`, `>= 36px` resting floor, `shadow-[var(--shadow-pill)]`, `onDragStateChange`, Firefox Android-safe `touch-none` + `window` pointer-listener scrubbing at `4px` threshold, pop-out scale lift `1 -> 1.07`, floating live page-title preview `sliding-pill-drag-preview`). Driven by `useScrollNavVisibility` (`apps/web/src/hooks/useScrollNavVisibility.ts`), fast downward scrolling (`velocity >= 0.9px/ms`, travel `>= 48px`, `scrollY > 80`) collapses the mobile dock into a circle (`clipPath: inset(0% 42% 0% 42% round 9999px)`, `0.18s`), springing back (`stiffness: 460, damping: 30, mass: 0.75`) on upward scroll (`dy <= -6`), near top (`scrollY <= 40`), or `180ms` idle (paused while dragging, disabled under `useReducedMotion()`).
- **Global Concentric Geometry, Scrollable Pill Shell & Motion System (`ux.ts`, `ScrollablePillShell.tsx` & `design-system/motion/*`):**
  - `uxRadius`, `uxMotion`, `uxSurface`, and `uxFocusRing` enforce global concentric corners (`--radius-card` `16px`, `--radius-nested` `10px`, `--radius-well` `8px`, `--radius-sheet` `28px`, `--radius-badge` `4px`, `--radius-pill` `9999px`) and zero raw Tailwind `rounded-sm/md/lg/xl/2xl/3xl` classes (`no-raw-tailwind-radius` gate in `scripts/lint-ui-tokens.mjs`).
  - `ScrollablePillShell` wraps both `AppPillSegmentedControl` and `AppPillTabs` in an intact phone-width outer pill capsule (`max-w-full min-w-0 overflow-hidden`, `uxRadius('pill')`) with internal `overflow-x-auto overscroll-x-contain no-scrollbar` scrolling, reactive left/right edge depth fades (`canScrollLeft`/`canScrollRight`), and horizontal-only `scrollTo({ left })` triggered strictly on post-mount active value changes — zero `element.scrollIntoView()` (preventing vertical scroll-yank on 1 Hz live ticks).
  - `design-system/motion/*` provides `MotionProvider` (synchronous `domDrag` imported directly from `'motion/react'` into `<LazyMotion features={domDrag} strict>` + `<MotionConfig reducedMotion="user">`), `useReducedMotion` ("reduce, do not erase"), `usePresence` + `PresenceSurface` (native `inert` on exit, `0ms` instant enter option), magnetic draggable `SlidingPillTrack` (`inset-y-0` CSS vertical pixel-lock, `Math.round` horizontal `x`/`width` relative to `clientLeft`, `onDragStateChange`, `touch-none` + `window` `pointermove`/`pointerup`/`pointercancel` listeners for Firefox Android & desktop, `4px` drag threshold, `getDragLabel` floating preview, deterministic resting geometry), `RouteTransition` (non-blocking `180ms` `±12px` X compositor enter + opacity with `ease: [0.22, 1, 0.36, 1]` inside `overflow-x-clip`, degrading to `110ms` opacity dissolve under reduced motion), `RouteFocusManager` (syncs `document.title`, focuses `<main> h1`, and resets scroll to top on client-side transitions unless `#hash` is set, skipping initial cold load), and `useDelayedLoading`.
- **W3C DTCG 2025.10 Token Pipeline (`tokens/` → `scripts/build-tokens.mjs`):**
  - Source files in `tokens/*.tokens.json` (`primitive`, `semantic.light`, `semantic.dark`, `semantic.oled`, `semantic.high-contrast`, `semantic.cvd`, `semantic.density`, `component.pill`) compile via `npm run tokens:build` to `apps/web/src/styles/tokens.generated.css` (OKLCH with `@supports` + sRGB hex fallback) and `apps/web/src/design-system/tokens.ts` (`THEME_META_COLORS`, `TOKEN_SURFACE_HEX`, `DESIGN_RADII_PX`).
  - `npm run tokens:check` (`scripts/check-contrast.mjs`) validates WCAG 2.2 AA & APCA Lc pairs across all 7 themes (`daylight`, `sand`, `twilight`, `midnight`, `emerald`, `obsidian`, `oled` + HC/CVD matrices — **294/294** pairs).
  - `apps/web/tailwind.config.ts` maps `midnight`, `emerald`, and `obsidian` in `darkMode` alongside semantic radii (`card`, `nested`, `well`, `sheet`, `badge`, `pill`).
  - `apps/web/src/styles/tokens.css` imports `tokens.generated.css`, defines theme-aware elevation depth tokens (`--shadow-card`, `--shadow-tile`, `--shadow-vessel`, `--shadow-orb`, `--shadow-pill`, `--shadow-dock`, `--shadow-overlay`, reset to `none` in high-contrast/`forced-colors`), `.control-toolbar-surface`, `[data-theme-switching="true"]` flicker lock, `.meridian-presence-*`, `.meridian-switch-thumb` (`linear()` spring progression), `.coarse-hit-target`, `.meridian-select`, `:focus-visible`, and "reduce, do not erase" reduced-motion rules.
  - Inline `<script>` in `apps/web/index.html` applies saved `meridian:theme`, `meridian:contrast`, `meridian:palette`, `meridian:density`, and `meridian:reducedMotion` pre-paint with `[data-booting="true"]` transition lock.
- **Theme & Accessibility Modes:** `daylight` (default `#F7F8FA`), `sand`, `twilight` (`#0F1115`), `midnight`, `emerald`, `obsidian`, `oled` (`#000000`), `system`, High Contrast (`data-contrast="high"`), Colorblind-Safe Blue/Orange (`data-palette="blue_orange"`), and Spacing Density (`compact` / `comfortable` / `spacious`).
- **Canonical Primitives (`apps/web/src/design-system/*`) & 100% Component-Level UI Uniformity:**
  - **Mandatory Decision Matrix:** Consult [`DESIGN.md` §5](./DESIGN.md#5-universal-control-selection-matrix--component-api-reference) before building any interactive control, and [`DESIGN.md` §7](./DESIGN.md#7-full-stack-ui---backend--api-integration-map) for the full-stack UI ↔ Shared ↔ Backend ↔ API ↔ WebSocket integration map.
  - **Zero raw/hand-rolled toggles or raw radii:** Zero `<input type="checkbox">`, zero `<input type="radio">`, zero hand-rolled `<button aria-pressed>`, zero custom segmented toggle `<div>`s, and zero raw `rounded-sm/md/lg/xl/2xl/3xl` classes exist outside `apps/web/src/design-system/`.
  - **Canonical exports:** `uxRadius`, `uxMotion`, `uxSurface`, `uxFocusRing`, `SurfaceTile`, `ScrollablePillShell`, `AppCustomizationSheet`, `AppPillSwitch` (`variant="card" | "inline"`, `role="switch"`), `AppPillSegmentedControl` (`role="radiogroup"`/`"radio"`), `AppPillTabs` (`role="tablist"`/`"tab"`), `AppPillButton` (`active?: boolean` → `aria-pressed`), `AppStatusBadge` (`resolveStatusTone`), `AppFloatingToolbar`, `FlatDataCard`, `AppSheet`, `AppSnackbarHost` + `useSnackbar`, `EmptyState`, `InlineError`, and `design-system/motion/*`.
  - **Compatibility wrappers (`apps/web/src/components/glass/*`):** `GlassVessel` → `FlatDataCard`, `GlassButton` → `AppPillButton` (re-exporting `GlassButtonActiveTone`), `GlassBadge` → `AppStatusBadge`, `GlassSegmentedPill` → `AppPillTabs`/`AppPillSegmentedControl`, `GlassPillDock` → `AppFloatingToolbar` + `SlidingPillTrack`, `GlassSheet` → `AppSheet` preserve page imports, alongside `GlassOrb` (single-origin concentric `inset-0 h-full w-full` SVG ring with `max-w-[78%]` centered truncated inner text) and `BubbleMarketMap` (`computePackedBubbles`).
- **Calm Financial Color Restraint, Plain-English UX & Numeric Standards:** Calm unboxed typographic deltas across Homepage (`HomePage`, `HomeMarketsStrip`, `HomePortfolioCard`), unified 2-level progressive-disclosure `<NewsCard>` on News Radar & feeds (zero 9-badge walls), calm neutral Admin Portal stat/user surfaces (tinting only active `pending`/`suspended` or Delete confirm states), quiet muted inline Watchlist status copy, beginner-friendly plain-English labels (no internal SQLite/WAL/backend jargon in UI copy), `.tabular-nums` / `.font-mono` (`slashed-zero`), `▲`/`▼` directional arrows alongside color, explicit `US$`/`CA$` `DualPrice` formatting, and 6-second Undo snackbars on destructive UI actions.

### 5.2 Frontend Routes (`apps/web/src/App.tsx`)
`App.tsx` wraps the entire application root (outside `MotionProvider` and all auth/unlock/pending/shell screens) in an outer `ErrorBoundary`, hoists `usePwaUpdate()` + the non-dismissible mandatory-update hard lock above all auth gates (so `UnlockPage`, `LoginPage`, and `AccessStatusPage` are also protected by breaking-change locks), and enforces a clean 4-stage Flat 2D gate before rendering the authenticated workspace shell:
1. `isChecking` → loading state.
2. `isLocked` (`unlockStatus.gateEnabled && !unlockStatus.unlocked`, remote Tailscale Funnel only; bypassed seamlessly on direct LAN/loopback) → **`UnlockPage.tsx`** (`apps/web/src/features/auth/UnlockPage.tsx` — `#unlock-passphrase-input`, `Unlock Workspace`, `401` / `429 RATE_LIMITED` inline alerts).
3. `!user` → **`LoginPage.tsx`** (`apps/web/src/features/auth/LoginPage.tsx` — `Log In` / `Create Account` tabs, username-only input `#username-input`, optional flat 2D `Admin Sign In` toggle revealing `#admin-secret-input`, waitlist notice on signup, neutral `INVALID_CREDENTIALS` / `WAITLIST_FULL` / `RATE_LIMITED` alerts).
4. `user.status !== 'approved'` → **`AccessStatusPage.tsx`** (`apps/web/src/features/auth/AccessStatusPage.tsx` — `"Pending Admin Approval"` or `"Access Suspended"` screen with `@username` pill, status `GlassBadge`, `Check Status`, and `Log Out`).

Once unlocked and approved, `AppShell.tsx` (6-tab Flat 2D pill dock: `Home`, `News`, `Portfolio`, `Smart Money`, `Watchlist`, `Settings`; mobile compact labels `Home`, `News`, `Portfolio`, `Funds`, `Watch`, `Settings`) renders `<RouteTransition>` + `<RouteFocusManager>`. All 6 primary bottom-dock pages under `apps/web/src/features/<feature>/` are eager-imported in `App.tsx`, while secondary detail routes (`StockDetailPage`, `FundProfilePage`) stay lazy-loaded with `<Suspense>` nested inside `<RouteTransition>` so primary tab switches never stall on Suspense fallbacks; `AdminPage` (`33.55 kB` split chunk) is lazy-loaded inside `SettingsPage` and `ReleaseNotesMarkdown` (`167.93 kB` `vendor-markdown` chunk) is lazy-loaded inside expanded `UpdatePromptModal`:

| Route | Page Component (`apps/web/src/features/`) | Key Features |
|---|---|---|
| `/` | `home/HomePage.tsx` | Customizable modular Homepage (`homepageLayout` persisted in SQLite via `AppCustomizationSheet`, `components/home/*`: `HomeMarketsStrip`, `HomeLiveNewsCard`, `HomePortfolioCard`, `BubbleMarketMap`, upcoming events with compact `BoC`/`FOMC`/`CPI`/`Jobs`/`GDP`/`PCE` `GlassOrb` sublabels, gainers/losers, and equities filter table backed by `GET /api/market/overview`). Command-center data (`overview`, `macroPulse`, `triageItems`, `portfolio`, `calendarEvents`) is cached via the exported singleton TanStack `queryClient` (`lib/queryClient.ts`, `staleTime: 60_000`, `gcTime: 10 * 60_000`, `refetchOnWindowFocus: false`, cleared on all auth transitions) while WS updates stay live and `Sync` forces a fresh `skipCache: true` fetch. Clean `Customize` action bar with `<h1 className="sr-only">Homepage</h1>`. |
| `/stock/:symbol` | `stock-detail/StockDetailPage.tsx` | Hero dual-currency price + 52W bounds (`'—'` when FX unavailable), `HistoricalChart` (`1D`, `5D`, `1M`, `6M`, `YTD`, `1Y`, `5Y`, `MAX`, Line/Candlestick, SMA 50/200, Drawdowns, deduplicated Catalyst markers, Compare symbols), `PositionCalculator` (Shares/Amount + USD/CAD), Entity Graph watch, tabs (`Overview`, `News`, `SEC 8-K`, `Smart Money`), honest `InlineError` retry banners on fetch failures. |
| `/news` | `news/NewsPage.tsx` | Live AI Critical Triage Radar (`triage_pending` spinner → `triage_complete` live morphing, `RadarSkeleton` via `useDelayedLoading`), `Radar News` / `Stock News` mode toggle, `AbortController` + request-sequence guards against stale overwrites, severity & catalyst pill filters, raw verified RSS feed, feedback buttons (`useful` / `false_alarm` / `mute_6h`). |
| `/portfolio` | `portfolio/PortfolioPage.tsx` | Local SQLite holdings manager, live client-side dual USD/CAD P&L recalculation via `computePortfolioSummary`, `SurfaceTile` KPI cards, Add/Edit position sheet (`GlassSheet`), honest error handling (keeps sheet open with inline error or rolls back failed deletions — never fakes local saves). |
| `/smart-money` | `smart-money/SmartMoneyPage.tsx` | Tabs: `SEC 8-K` material filings, `Insiders` (Form 4 with `clusterOnly` toggle), `13F Funds` directory. |
| `/funds/:fundId` & `/smart-money/funds/:fundId` | `smart-money/FundProfilePage.tsx` | Individual 13F institutional fund holdings table & `FundPortfolioChart` (`SurfaceTile` KPIs + animated percentage bars). |
| `/watchlist` | `watchlist/WatchlistAlertsPage.tsx` | Drag-and-drop (`@dnd-kit`) sortable watchlist, add custom US/TSX tickers (normalized via `normalizeTickerSymbol`), per-stock Discord sensitivity pills (`Siren` / `Normal` / `Silent`), custom Watch Topics, price/catalyst alert rules & unread event inbox. |
| `/settings` | `settings/SettingsPage.tsx` | For admins (`user.role === 'admin'`), renders a Flat 2D `GlassSegmentedPill` switcher (`Settings` \| `Admin Portal`, synced with `?tab=admin`) embedding lazy-loaded `<AdminPage embedded />` directly inside Settings (removed eager barrel re-export in `features/settings/index.ts`); non-admins never see the `Admin Portal` option. `Account` card, live `v{APP_VERSION}` badge (`data-testid="app-version-badge"`), 7 WCAG Themes (`SurfaceTile` swatches) + `Always Black System Bars`, Accessibility, Dual Currency & Chart Preferences, Discord Alerts, Blocked Noise Sources (with honest rollback/snackbar on errors), PWA Install guide, validated Backend URL override (`validateApiBaseUrl()`) & cache clear. |
| `/admin` | Redirect | Legacy/deep-link redirect: sends admins (`user.role === 'admin'`) to `/settings?tab=admin` and non-admins to `/`. The lazy-loaded embedded `settings/AdminPage.tsx` provides summary stat pills, `Users` management, `Activity Logs`, and `Server Health` (`AdminServerHealthTab`, with visibility-gated polling paused on `document.visibilityState === 'hidden'` and overlap protection). |

### 5.3 Frontend State, Hooks & Formatting Architecture (CRITICAL FOR BUG TRACING!)
- **`apps/web/src/lib/queryClient.ts`**:
  - Exports the singleton TanStack `queryClient` wired into `main.tsx` and `HomePage.tsx` (replacing the old unexported fallback client), cleared synchronously by `useAuth.ts` on every auth transition so private portfolio/command-center data never leaks across accounts on shared browsers.
- **`apps/web/src/hooks/useAuth.ts`**:
  - `useSyncExternalStore` singleton auth/gate store tracking `unlockStatus`, `isLocked`, `user`, `isApproved`, `isAdmin`, `isChecking` (`false` under `VITEST`), `isSubmitting`, `error`, `errorCode`. Checks `/api/unlock/status` then `/api/auth/me` on mount, exposes `unlock(passphrase)`, `login(username, adminSecret?)`, `register(username)`, `logout()`, `deleteAccount()`, and `refreshSession()`. On `login`, `register`, `logout`, `deleteAccount`, or global `401`/`403` auth errors (`LOCKED`/`AUTH_REQUIRED`/`ACCOUNT_PENDING`/`ACCOUNT_SUSPENDED`), runs `purgeClientCaches()` (calling `queryClient.clear()`, wiping `localStorage` caches + Workbox `meridian-v2-api-cache`), resets per-user stores (`useTheme`, `useWatchlist`, `useAlerts`), and dispatches `popstate` in `resetBrowserPathToRoot()` to keep React Router synchronized. *(Dead `useOwnerSettings.ts`, `usePortfolio.ts`, and `design-system/motion/domDragFeatures.ts` were deleted.)* Exports `resetAuthForTests()`, `seedAuthForTests()` (defaulting `role: 'user', status: 'approved'`), and `seedUnlockStatusForTests()`.
- **`apps/web/src/hooks/useTheme.ts`** *(Single Source of Truth for ALL App, A11y & Homepage Settings)*:
  - Module-level external store subscribed via `useSyncExternalStore`, persisted locally in `localStorage` (`meridian:theme`, `meridian:contrast`, `meridian:palette`, `meridian:density`, `meridian:reducedMotion`, `meridian:primaryCurrency`, `meridian:appSettings`) for instant pre-paint boot and synced bidirectionally with `GET/PUT /api/settings` and SQLite `app_settings` (incl. `homepageLayout` synced with `overviewBubbleCount`, `alwaysBlackSystemBars`, `overviewBubbleSymbols`).
  - **CRITICAL DESIGN:**
    - `useTheme()` **MUST return a `useMemo`-wrapped object** so consumer hooks never re-trigger `useEffect` on every render.
    - `updateSettings(patch)` sends **ONLY the minimal `patch`** (not the full stale settings object) via `PUT /api/settings`, updates local state optimistically, and records `lastLocalMutationAt` to ignore stale in-flight `GET /api/settings` responses for 3 seconds (preventing toggle snap-backs!).
    - `applyDomTheme()` toggles `[data-theme-switching="true"]` across double `requestAnimationFrame` when mutating root theme attributes so multi-surface switches remain atomic without blur/paint glitches.
- **`apps/web/src/hooks/useMarketClock.ts`** *(Isolated 1 Hz Market Countdown Clock)*:
  - Owns the single visibility-aware 1 Hz `setInterval` via `useSyncExternalStore` (auto-stops when idle or hidden), consumed strictly by the memoized `MarketStatusClockPill` in `AppShell.tsx` so active pages and open modals never re-render at 1 Hz. Paired with `onCloseRef` in `design-system/AppSheet.tsx` (`useEffect([isOpen, closeOnEscape])`) to eliminate modal focus-stealing.
- **`apps/web/src/design-system/useSnackbar.ts`**:
  - `useSyncExternalStore` singleton snackbar store (`showSnackbar`, `dismissSnackbar`, `pauseSnackbarTimer`, `resumeSnackbarTimer`, default `durationMs: 6000`) rendered by `AppSnackbarHost` in `AppShell.tsx` for 6-second Undo recovery on destructive UI removals.
- **`apps/web/src/hooks/useLiveQuotes.ts`**:
  - Singleton external store (`useSyncExternalStore`) managing live `quotesBySymbol`, `fx` (`DEFAULT_FX` uses `rate: null, provenance: 'unavailable'` — zero hardcoded FX fallbacks), `macroQuotes`, `marketStatus`, `quotaStatus`, `serverHealthSummary`, `liveTriageItems`, `flashBySymbol`, and `pendingNewsCount`. Provides selector-scoped `useQuote(symbol)` with a referentially stable narrow slice so unrelated symbol ticks do not re-render single-symbol consumers, normalizes all ticker keys via `normalizeTickerSymbol`, and uses ref-counted `Map<string, number>` WS subscriptions sending `{ type: 'unsubscribe', symbols }` when ref-count hits `0`.
  - Auto-connects WebSocket (`/ws`) with exponential backoff + `±25%` jitter (stopping reconnect thrashing on terminal auth/lock close codes `1008/4001/4003/4401/4403`), falling back to SSE (`/api/stream`) and HTTP polling if WS drops.
  - Exposes pub-sub listeners: `onRealtimeAlert`, `onRealtimeNews`, `onRealtimeTriage`, `onRealtimeAnomaly`, `onRealtimeStateSync`, `onRealtimeQuota`.
- **`apps/web/src/hooks/useWatchlist.ts`**:
  - `useSyncExternalStore` store backed by `localStorage` (`meridian:watchlist`) + `/api/watchlist` mutations (`addCustomTicker`, `updateWatchlist`) and realtime `state_sync` updates; normalizes symbols via `normalizeTickerSymbol`, allows emptying the last watchlist item without resurrecting `DEFAULT_WATCHLIST`, and rolls back + surfaces errors if `persistWatchlist` fails.
- **`apps/web/src/hooks/useAlerts.ts`**:
  - `useSyncExternalStore` store for alert rules and alert event history via `/api/alerts`, normalizing symbols via `normalizeTickerSymbol`, subscribing to `onRealtimeAlert`, and filtering `onRealtimeStateSync` strictly to `domain === 'alerts'`.
- **`apps/web/src/hooks/usePwaInstall.ts`**:
  - Tracks standalone PWA display mode and captures `beforeinstallprompt` for the install prompt flow in `SettingsPage.tsx`.
- **`apps/web/src/hooks/usePwaUpdate.ts`, `apps/web/src/components/layout/UpdatePromptModal.tsx` & `ReleaseNotesMarkdown.tsx`** *(hoisted in `App.tsx`, passed to `AppShell.tsx` with standalone test fallback)*:
  - Explicitly registers `dist/sw.js` via `registerSW` (`virtual:pwa-register`, stubbed in `apps/web/vitest.config.ts` for Vitest) and calls `registration.update()` on registration, `visibilitychange` (when `'visible'`), `window` `focus`/`online`, and a 15-minute (`SW_UPDATE_INTERVAL_MS`) interval.
  - **Release Compatibility & Version Check (`HEALTH_CHECK_THROTTLE_MS = 30s`):** Polls public `buildApiUrl('/api/release')` (`cache: 'no-store'`, graceful `buildApiUrl('/api/health')` fallback) on mount & resume and evaluates `compareSemver` / `isMandatoryUpdate(APP_VERSION, info)` from `@meridian/shared`. Exposes reactive `PwaUpdateState`: `updateAvailable`, `isMandatory`, `isModalOpen`, `isSnoozed`, `isUpdating`, `currentVersion`, `targetVersion`, `latestRelease`, `earlierReleases`, `applyUpdate`, `snoozeUpdate`, and `openUpdateModal`.
  - **Optional (Minor/Patch) vs. Mandatory Major Gate:**
    - Minor/patch updates open `UpdatePromptModal` (`AppSheet` `size="sm"` → `"Read more"` dynamic `size="xl"` `.lg-reading-well` lazy-loading `ReleaseNotesMarkdown.tsx` [`react-markdown` + `remark-gfm`] + collapsible `"Earlier releases (N)"`). `"Maybe later"` invokes `snoozeUpdate()` (hides modal for `SNOOZE_DURATION_MS = 15m` and clears snooze on next `visibilitychange` → `'visible'` resume), while `AppShell.tsx` keeps a compact `"Update"` `AppPillButton` in desktop `GlassPillDock` `rightSlot` (`data-testid="header-update-btn"`) and mobile header (`data-testid="mobile-header-update-btn"`).
    - Mandatory updates (`serverMajor > clientMajor` or `client < minSupportedVersion`) hard-lock the entire app in `App.tsx` (covering `UnlockPage`, `LoginPage`, `AccessStatusPage`, and `AppShell`) and render only the non-dismissible `UpdatePromptModal` (`closeOnBackdrop={false}`, `closeOnEscape={false}`, `showCloseButton={false}`, no `"Maybe later"`, `snoozeUpdate()` is a no-op).
  - **Cookie-Safe Update Execution (`applyUpdate()`):** Records `meridian:pwaUpdatedTo` in `sessionStorage`, runs `purgeAllPwaCaches()` (`clearWorkboxPrecaches` alias preserved) to delete **all** `CacheStorage` buckets (Workbox precaches, runtime caches, and chunk caches) while preserving `HttpOnly` auth/unlock cookies (`meridian_session`, `meridian_unlock`) and `localStorage` preferences, triggers bounded `registration.update()` (`1500ms` timeout), activates any waiting Service Worker via `updateSW(true)` with a `1500ms` reload fallback guard — or cleanly unregisters stale Service Workers (`navigator.serviceWorker.getRegistrations()`, `1000ms` timeout) when no waiting worker exists (common on Firefox Android) — and navigates via cache-busting `window.location.replace` (`?_v=<targetVersion>`, preserving path & hash). On mount, `usePwaUpdate` strips `_v` cleanly via `window.history.replaceState` and shows `"Updated to v<version>"` (`tone: 'gain'`) via `showSnackbar`.
- **`apps/web/src/lib/api.ts`**:
  - Pruned typed HTTP client (`apiGet`, `apiPost`, `apiPut`, `apiDelete`, `buildApiUrl`, `validateApiBaseUrl`, plus active Auth/Unlock/Admin helpers) relying strictly on `credentials: 'include'` (`HttpOnly` cookies, no raw passphrase persisted in `localStorage`). Enforces `AbortController` timeouts (`15_000ms` default) on both `apiGet` and `apiMutate`, normalizes ticker paths via `normalizeTickerSymbol`, enforces a centralized `NO_LOCAL_CACHE_PREFIXES` denylist (`/api/portfolio`, `/api/settings`, `/api/watchlist`, `/api/alerts`, `/api/topics`, `/api/noise-blocklist`, `/api/auth`, `/api/admin`, `/api/unlock`) so private user endpoints are never persisted to `localStorage`, wires global `registerAuthErrorHandler()`, and validates custom backend URL overrides via `validateApiBaseUrl()`.
- **`apps/web/src/lib/format.ts`**:
  - Cached USD & CAD `Intl.NumberFormat` and `Intl.DateTimeFormat` (`formatLocalTimeShort`, `formatDateShort`) formatters, nullable FX-safe USD↔CAD helpers (`tryConvertUsdToCad`, rendering `'—'` honestly when FX is `null`/`unavailable`), shared `computeDaysUntil`, and `safeExternalHref()` (`http:`/`https:` scheme allowlist applied to all external `href` bindings).
- **PWA Service Worker (`vite-plugin-pwa`, `apps/web/vite.config.ts`):**
  - Uses `registerType: 'prompt'`, `injectRegister: false` (explicitly managed by `usePwaUpdate.ts`), and `workbox.cleanupOutdatedCaches: true`. Generates `dist/sw.js` precaching built assets with `navigateFallbackDenylist: [/^\/api\//, /^\/ws\b/]` (never intercepts API/WS navigations with `index.html`), Workbox `NetworkOnly` rules for `/api/auth/*`, `/api/unlock`, `/api/unlock/*`, `/api/admin/*`, `/api/health`, `/api/release`, `/api/server/*`, `/api/stream`, `/api/settings`, `/api/watchlist`, `/api/portfolio`, `/api/alerts`, `/api/topics`, and `/api/noise-blocklist`, and `StaleWhileRevalidate` (`meridian-v2-api-cache`, `statuses: [200]` only, purged on lock/logout/401/403) strictly for read-only market/news/SEC endpoints. **Bug-tracing note:** If an installed PWA still shows an older build mid-session, `usePwaUpdate.ts` surfaces `UpdatePromptModal` (plus the persistent top-bar `"Update"` pill button on minor/patch releases, or a non-dismissible hard-lock on major/mandatory releases) without clearing cookies or `localStorage`.

---

## 6. Recipes: How to Add Common Things

Follow these exact file sequences so shared contracts, realtime sync, tests, and documentation stay aligned:

1. **New REST Endpoint:**
   `packages/shared/src/types/*.ts` (add/export request & response types) → `npm run build -w @meridian/shared` → `apps/backend/src/routes/*.ts` (validate with `zod`, mount in `apps/backend/src/app.ts`) → service/storage layer (`apps/backend/src/services/` or `pipelines/` + `storage/sqlite.ts`) → `apps/web/src/lib/api.ts` typed client helper → tests in `apps/backend/src/__tests__/` → update **§4.5**.
2. **New SQLite Table or Column:**
   `apps/backend/src/storage/sqlite.ts` `init()` (`CREATE TABLE IF NOT EXISTS`, plus a versioned `PRAGMA user_version` additive migration block inside `sqlite.ts` — read it first before altering existing tables) → add pruning/cleanup in `runNightlyMaintenance()` if time-series/cache data → update table count in **§4.3** (verify with **§11** command).
3. **New WebSocket Message Type:**
   `packages/shared/src/types/ws.ts` (`WsServerMessage` or `WsClientMessage` union) → `npm run build -w @meridian/shared` → `apps/backend/src/realtime/hub.ts` broadcast helper (`broadcast` or `broadcastToUser`) → `apps/web/src/hooks/useLiveQuotes.ts` handler & pub-sub listener → update **§4.6**.
4. **New Frontend Page / Route:**
   Create `apps/web/src/features/<feature>/*Page.tsx` (with barrel `index.ts`) using canonical Pill-First primitives from `apps/web/src/design-system/` (following [`DESIGN.md` §5](./DESIGN.md#5-universal-control-selection-matrix--component-api-reference) — zero `backdrop-filter` on content layer, zero raw checkboxes/radios or hand-rolled `aria-pressed` buttons, zero cross-feature deep imports) → wire data hooks/REST/WS per [`DESIGN.md` §7](./DESIGN.md#7-full-stack-ui---backend--api-integration-map) → register route in `apps/web/src/App.tsx` → add navigation link in `GlassPillDock.tsx` / `AppShell.tsx` → update **§5.2**.
5. **New UI Toggle, Switch, Segmented Selector, or Tab Control:**
   Consult [`DESIGN.md` §5.1](./DESIGN.md#51-universal-control-selection-matrix-decision-rules-for-future-ais): use `AppPillSwitch` (`variant="card"` for settings rows, `variant="inline"` for compact toolbars), `AppPillSegmentedControl` for mutually exclusive 2–8 option modes/filters/ranges (`role="radiogroup"`), `AppPillTabs` for panel-switching tabs (`role="tablist"`), and `AppPillButton` (`active` + `activeTone`) for independent multi-select/overlay/star/feedback toggles. If persisted in user settings, add the field across `packages/shared/src/types/user.ts` → `apps/backend/src/routes/owner.ts` (`settingsPatchSchema`) → `apps/backend/src/storage/sqlite.ts` (`app_settings`) → `apps/web/src/hooks/useTheme.ts`.
6. **New Environment Variable:**
   Add to `AppConfig` and `loadConfig()` in `apps/backend/src/config.ts` (never read `process.env` directly inside routes/services — enforced by `npm run lint:arch`) → document default/placeholder in `.env.example` → update **§4.2** → ask the user before adding to `labserver` (`~/meridian/.env`).
7. **New Ticker / Fund / Entity Reference Data:**
   Update `packages/shared/data/*.json` (`tickers.json`, `funds.json`, `entity-graph.json`, `macro-symbols.json`, `macro-calendar.json`) → `npm run build -w @meridian/shared`.
8. **New Discord Slash Command:**
   Register command definition in `apps/backend/src/discord/commands.ts` → handle command/button interactions in `apps/backend/src/discord/interactions.ts` (all interactions pass through `bot.ts` fail-closed `ownerUserId` gate) → format dual-currency output in `apps/backend/src/discord/embeds.ts`.
9. **New External Data Source:**
   Research Terms of Service, rate limits, and free-tier rules online first (**§0.3**) → implement under `apps/backend/src/adapters/<domain>/{types,index,<source>}.ts` → enforce `provenance: 'live' | 'cached' | 'unavailable'` fallback (zero fake data) → wire feed freshness into `/api/server/health`.

---

## 7. External Services, Key Dependencies & Official Docs

Before modifying integrations, adding packages, or upgrading versions, check the official docs below for current policies, deprecations, and migration notes.

### 7.1 External Services & APIs
| Service | Used In | Free-Tier / Policy Notes | Official Docs |
|---|---|---|---|
| **Gemini API** | `apps/backend/src/ai/` (`@google/genai` `^0.14.1`) | Free tier protected by `GeminiQuotaGovernor` (triage, fallback, ticker disambiguator, anomaly/search) + 15s `AbortController` timeouts (`geminiTimeout.ts`); verify latest model names, deprecations, RPM/RPD limits, and SDK changes before editing/upgrading | [Docs](https://ai.google.dev/gemini-api/docs) · [Rate Limits](https://ai.google.dev/gemini-api/docs/rate-limits) · [Models](https://ai.google.dev/gemini-api/docs/models) |
| **SEC EDGAR** | `apps/backend/src/adapters/sec/` | `SEC_EDGAR_USER_AGENT` required; polite rate cap `<= 8 req/s` (`SEC_MAX_REQUESTS_PER_SECOND = 8`) enforced via `rateLimiter.ts` | [Accessing EDGAR Data](https://www.sec.gov/os/accessing-edgar-data) |
| **Bank of Canada Valet** | `apps/backend/src/adapters/fx/bankOfCanada.ts` | Primary free official USD/CAD FX feed (no key required; fails cleanly to cached SQLite or nullable `unavailable`) | [Valet API Docs](https://www.bankofcanada.ca/valet/docs) |
| **Yahoo Finance v8** | `apps/backend/src/adapters/market/yahoo.ts`, `fx/yahooFx.ts` | **Unofficial / undocumented** endpoint; can change or rate-limit without notice — keep fallbacks & cached provenance intact | — |
| **Finnhub & FMP (Optional)** | `adapters/market/{finnhub,fmpAnalyst}.ts`, `adapters/news/finnhubNews.ts` | Optional $0 free supplements (`FINNHUB_API_KEY`, `FMP_API_KEY`); FMP consensus uses bounded 200-entry LRU cache and returns `unavailable` when unset | [Finnhub API Docs](https://finnhub.io/docs/api) |
| **StockTwits & Reddit Sentiment** | `apps/backend/src/adapters/news/social.ts` | Free public symbol sentiment feeds wired into `NewsService` (`[]` on failure; zero fake fallback) | — |
| **discord.js v14** | `apps/backend/src/discord/` | Optional 2-way Sentinel bot (`DISCORD_BOT_TOKEN`, fail-closed `DISCORD_OWNER_USER_ID`); Gateway intents & slash command APIs | [Docs](https://discord.js.org/docs) · [Guide](https://discordjs.guide) |
| **Node `node:sqlite`** | `apps/backend/src/storage/sqlite.ts` | Built-in `DatabaseSync`; check stability status for the Node 22/24 version in use | [Node SQLite Docs](https://nodejs.org/api/sqlite.html) |
| **vite-plugin-pwa** | `apps/web/vite.config.ts` | Generates `dist/sw.js` Service Worker; check caching/update strategies | [Vite PWA Docs](https://vite-pwa-org.netlify.app) |
| **Tailscale Serve & Funnel** | `labserver` remote HTTPS (`ops/setup-tailscale-remote.sh`) | Private tailnet HTTPS (`serve`, default) or opt-in public VPN-less HTTPS (`funnel` on `:8443`/`:10000`, requires `SERVER_ACCESS_TOKEN` + tailnet `nodeAttrs` `"funnel"`) | [Tailscale Serve](https://tailscale.com/kb/1312/serve) · [Tailscale Funnel](https://tailscale.com/kb/1223/funnel) · [ACL Syntax](https://tailscale.com/kb/1337/acl-syntax) |
| **GitHub Actions Self-Hosted** | `.github/workflows/ci.yml`, `ops/setup-github-runner.sh` | Runner security, `/usr/local/sbin/meridian-install-unit` sudoers wrapper, and `Nice=10` / `MemoryMax=300M` coexistence drop-in | [Self-Hosted Runners](https://docs.github.com/actions/hosting-your-own-runners) |

### 7.2 Key Package Versions (Verified from `package.json` Files)
> **Upgrade rule:** Research major-version migration guides (e.g., Express 5, React 19, Tailwind 4, Vite 7) online before any upgrade; upgrades are not automatically desirable.

| Workspace | Dependency | Declared Range |
|---|---|---|
| `apps/web` | `react` | `^18.3.1` |
| `apps/web` | `react-router-dom` | `^6.28.0` |
| `apps/web` | `@tanstack/react-query` / `@tanstack/react-virtual` | `^5.62.0` / `^3.11.0` |
| `apps/web` | `motion` | `^15.0.1` |
| `apps/web` | `vite` | `^6.0.0` |
| `apps/web` | `tailwindcss` | `^3.4.17` |
| `apps/web` | `class-variance-authority` / `tailwind-merge` | `^0.7.1` / `^3.7.2` |
| `apps/web` | `@dnd-kit/core` | `^6.3.1` |
| `apps/backend` | `express` | `^4.21.2` |
| `apps/backend` | `ws` | `^8.18.0` |
| `apps/backend` | `zod` | `^3.24.1` |
| `apps/backend` | `discord.js` | `^14.28.1` |
| `apps/backend` | `@google/genai` | `^0.14.1` |
| Root devDependencies | `@playwright/test` / `stylelint` / `colorjs.io` | `^1.65.2` / `^18.1.0` / `^0.7.1` |
| Workspaces | `typescript` / `vitest` | `^5.7.2` / `^3.0.4` |

---

## 8. CI/CD Pipeline & Automatic Semantic Versioning

### 8.1 Automatic Semantic Versioning & Release Notes (`scripts/auto-version.mjs`)
Every push to `master`/`main` automatically calculates, bumps, and documents the release across:
- `package.json`
- `packages/shared/package.json`
- `apps/backend/package.json`
- `apps/web/package.json`
- `packages/shared/src/version.ts` *(includes `APP_MIN_SUPPORTED_VERSION`)*
- `packages/shared/data/releases.json` *(structured `ReleaseManifest`, capped at 25 entries)*

**Classification Rules (`classifyBumpLevel()` — tested in `packages/shared/src/__tests__/autoVersion.test.ts`):**
- Uses `execFileSync('git', args)` (zero shell interpolation), excludes `package-lock.json` and `*.md` documentation files from code diff counts, and always ensures the base version is at least as high as the highest existing `v*` git tag.
1. **`major` (`X.0.0`)**:
   - Any commit since last `v*` tag has `BREAKING CHANGE`, `BREAKING-CHANGE`, `!:`, or `[major]`, **OR**
   - Massive architectural overhaul (`>= 40` files changed AND `>= 2000` lines changed, excluding `package-lock.json`).
2. **`minor` (`0.X.0`)**:
   - Any commit starts with `feat:` / `feat(...):` or contains `[minor]`, **OR**
   - New files added under `apps/web/src/features/` (retaining legacy `pages/` heuristic match for test compatibility), `apps/backend/src/(routes|pipelines|discord)/`, or `packages/shared/src/`, **OR**
   - Substantial update (`>= 10` files changed OR `>= 350` lines changed).
3. **`patch` (`0.0.X`)**:
   - Everything else (bug fixes, styling/UI tweaks, refactors, CI/docs/tests).

**Release Notes & Mandatory Update Detection (`categorizeCommitsForReleaseNotes`, `detectForceUpdate`, `updateReleaseManifest`, `formatGithubOutput`):**
- Strips Conventional Commit prefixes (`feat(scope):`, `fix:`, etc.) and groups commits into `breaking` (`### Breaking Changes`), `features` (`### What's New`), `fixes` (`### Fixes & Improvements`), and `other` (`### Other Changes`) inside `packages/shared/data/releases.json` (`writeVersionFiles()`).
- Emits the exact same `entry.markdown` into `GITHUB_OUTPUT` using a randomized `EOF_<24-hex>` delimiter (`formatGithubOutput()`, defeating static-delimiter injection) so GitHub Releases and the in-app `UpdatePromptModal` match verbatim with zero runtime GitHub API calls or PATs.
- `detectForceUpdate({ level, commits, cliForceUpdate })` marks `forceUpdate: true` and advances `APP_MIN_SUPPORTED_VERSION` / `minSupportedVersion` whenever `level === 'major'`, `--force-update` is passed, or any commit contains `[force-update]`, `BREAKING CHANGE`, `BREAKING-CHANGE`, or `!:`. Clients evaluate `isMandatoryUpdate(APP_VERSION, releaseInfo)` (`serverMajor > clientMajor` or `compareSemver(clientVersion, minSupportedVersion) < 0`).

Supports CLI flags: `--dry-run`, `--level <major|minor|patch>`, `--set <x.y.z>`, `--force-update`, `--github-output`.

### 8.2 GitHub Actions 4-Job Pipeline (`.github/workflows/ci.yml`)
Triggers on `push` to `master`/`main`, `pull_request`, and manual `workflow_dispatch` (with optional `bump_level`, `force_update`, and `skip_deploy` inputs).
Uses `concurrency: group: meridian-${{ github.ref }}` (`cancel-in-progress: true` on PRs, `false` on `master` so deploys serialize cleanly).
Skips commits containing `[skip ci]` or starting with `chore(release):` to prevent infinite release loops!

1. **Job 1 — `ci` (`ubuntu-latest`, Node 24):**
   - Installs deterministically from the cross-platform `package-lock.json` (which includes Linux/Windows/macOS native optional deps for `@rollup/*`, `@esbuild/*`, and `@resvg/*`) via `npm ci --include=dev --no-audit --no-fund` (zero lockfile deletion).
   - Runs: `npm run build -w @meridian/shared` → token drift, UI & architecture fitness gates (`npm run tokens:build`, `git diff --exit-code apps/web/src/styles/tokens.generated.css apps/web/src/design-system/tokens.ts`, `npm run lint:ui`, `npm run lint:arch`, `node --test scripts/lint-arch.test.mjs`) → `npm run typecheck` → `npm run build` → `npm run test` → `npm run smoke`.
2. **Job 2 — `visual-e2e` (`ubuntu-latest`, `needs: ci`):**
   - Runs `npm ci --include=dev --no-audit --no-fund`, installs Playwright Chromium (`npx playwright install --with-deps chromium`), builds `@meridian/shared` + `@meridian/web`, runs `npm run test:e2e` (`scripts/run-e2e.mjs` across `apps/web/e2e/audit.spec.ts` & `pill-nav-ux.spec.ts`), and uploads `apps/web/test-results/` and `apps/web/playwright-report/` as `playwright-visual-audit` artifacts (`retention-days: 14`, `if: always()`).
3. **Job 3 — `release` (`ubuntu-latest`, `needs: [ci, visual-e2e]`, `permissions: contents: write`):**
   - Gated on both `ci` and `visual-e2e` passing. Full checkout (`fetch-depth: 0`), runs `node scripts/auto-version.mjs --github-output` (with `BUMP_OVERRIDE`/`FORCE_UPDATE_INPUT` passed safely via `env:`).
   - Verifies `HEAD == origin/<branch>` (skipping cleanly if a newer push already superseded this run), commits the 6 version/release files (including `packages/shared/data/releases.json`) as `github-actions[bot]` with `chore(release): vX.Y.Z (<bump>) [skip ci]`, pushes the branch commit **first**, then creates and pushes tag `vX.Y.Z` (preventing orphaned tags on non-fast-forward rejections), and creates a GitHub Release via `gh release create` writing `/tmp/release-notes.md` via `env:`-passed `RELEASE_NOTES` (`printf '%s\n' "$RELEASE_NOTES"` — zero heredoc script injection).
4. **Job 4 — `deploy` (`runs-on: [self-hosted, meridian-laptop]`, `needs: [ci, visual-e2e, release]`):**
   - Runs on `labserver` with `PATH="$HOME/.local/node/bin:/usr/local/bin:/usr/bin:/bin:$PATH"`.
   - `cd ~/meridian` → `git fetch origin master --tags` → `git checkout master` → `git reset --hard origin/master` (pulls the newly version-bumped commit!).
   - Executes `./ops/deploy-ubuntu.sh --no-pull` (atomic SQLite hot backup → reproducible `npm ci --include=dev --no-audit --no-fund` → builds shared/backend/web → installs/restarts `meridian.service` via `/usr/local/sbin/meridian-install-unit` when present → strictly probes `http://0.0.0.0:4100/api/health`, failing non-zero via `die` on failure).
   - Verifies live `/api/health` `.version` matches `EXPECTED_VERSION` (`needs.release.outputs.version`, passed via `env:`) and writes the payload to `$GITHUB_STEP_SUMMARY`.

### 8.3 Developer Git Workflow on Windows
Because GitHub Actions pushes a `chore(release): vX.Y.Z [skip ci]` commit back to `origin/master` after every push:
- **ALWAYS run `git pull --ff-only origin master` before committing/pushing new work** from Windows so local history stays fast-forward aligned with the latest auto-bumped version.

---

## 9. Production Home Server (`labserver`) Operations Guide

> **Local Reference:** Read [`./LOCAL_SERVER_INFO.md`](./LOCAL_SERVER_INFO.md) (gitignored) for the real `<server-lan-ip>`, `<server-user>`, `<owner>/<repo>`, and `<deploy-key>` values on your local machine.

### 9.1 Server Identity & Specs
- **Hostname:** `labserver` (Ubuntu Linux `6.8.x` `x86_64`)
- **Resources:** 7.7 GB RAM (~6.9 GB available), 8 GB swap, 137 GB root disk (~122 GB free)
- **LAN IP:** `<server-lan-ip>` (`wlp2s0`, home subnet `10.0.0.0/24`)
- **Coexisting Services on `labserver`:** `pihole-FTL` (ports `53`, `80`, `443`), `dockerd` (`~/projects/*`), `smbd`/`nmbd` (`139`, `445`), SSH on port `4422`. **Never touch ports 53/80/443/4422 or `~/projects/*`!**

### 9.2 How to Contact `labserver` from Windows
- **SSH Config (`~/.ssh/config` on Windows):**
  ```sshconfig
  Host lab
      HostName <server-lan-ip>
      User <server-user>
      Port 4422
  ```
- **Passwordless SSH Key Auth:** Windows `~/.ssh/<deploy-key>.pub` is already installed in `<server-user>@<server-lan-ip>:~/.ssh/authorized_keys`. You can run non-interactive commands immediately via `ssh -o BatchMode=yes lab "..."`.
- **CRITICAL WINDOWS POWERSHELL SSH TIP:**
  Windows PowerShell 5.1 mangles inner double-quotes and sends `\r\n` (CRLF) in heredocs! For any multi-line or quoted bash script sent over SSH from Windows, **ALWAYS base64-encode LF-normalized UTF-8**:
  ```powershell
  $s = @'
  # bash commands here
  '@ -replace "`r`n", "`n"
  $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($s))
  ssh -o BatchMode=yes lab "echo $b64 | base64 -d | bash"
  ```
- **Sudo on `labserver`:** General `sudo` requires `<server-user>`'s password (interactive `ssh -t lab "sudo ..."`). However, `/etc/sudoers.d/meridian-deploy` (generated by `ops/setup-github-runner.sh`) grants **scoped passwordless sudo** strictly for:
  - `/usr/local/sbin/meridian-install-unit` (root-owned `0755` wrapper installed from `ops/meridian-install-unit.sh` that validates `ops/meridian.service` path, non-root `User=`/`Group=`, `NoNewPrivileges=true`, `PrivateTmp=true`, `ProtectSystem=full`, `MemoryMax=350M`, `CPUQuota=40%`, `Nice=10`, and rejects forbidden exec/capability directives — replacing the old wildcard `install *` rule)
  - `/usr/bin/systemctl` (and `/bin/systemctl`) `daemon-reload`, `enable meridian.service`, `restart meridian.service`

### 9.3 Key Paths & Runtimes on `labserver`
- **Node.js 22 LTS:** `~/.local/node/bin/node` (`v22.14.0`) & `npm` (`10.9.2`). **IMPORTANT:** `node` is NOT in `/usr/bin`! Non-interactive SSH shells must prepend `export PATH="$HOME/.local/node/bin:$PATH"`.
- **Meridian Repo:** `~/meridian` (cloned via SSH `git@github.com:<owner>/<repo>.git` using read-only deploy key `~/.ssh/<deploy-key>` configured in `~/.ssh/config`).
- **Production `.env`:** `~/meridian/.env` (`chmod 600`, `HOST=0.0.0.0`, `PORT=4100`, `NODE_ENV=production`, `SERVE_STATIC_WEB=true`, `SQLITE_PATH=./data/meridian.db`, `PUBLIC_BASE_URL` set to the private Tailscale Serve `:8443` HTTPS URL, plus `SEC_EDGAR_USER_AGENT` / Gemini vars).
- **SQLite Database & Backups:** `~/meridian/data/meridian.db` and `~/meridian/data/backups/meridian-deploy-*.db` (auto-pruned to newest 7 backups by `deploy-ubuntu.sh`).
- **GitHub Actions Self-Hosted Runner:** `~/actions-runner` (v2.338.2, name `labserver-meridian`, labels `self-hosted,Linux,X64,meridian-laptop`).

### 9.4 Systemd Services, Power-Loss Auto-Recovery & Networking
- **Meridian Service:** `/etc/systemd/system/meridian.service` — `enabled`, `WantedBy=multi-user.target`, `After=network-online.target tailscaled.service`, `Restart=on-failure`, `RestartSec=5`, `MemoryHigh=300M`, `MemoryMax=350M`, `CPUQuota=40%`, `Nice=10`, `NoNewPrivileges=true`, `PrivateTmp=true`, `ProtectSystem=full`.
- **Meridian Host Helper (`ops/meridian-host-helper.{mjs,service}`, `ops/setup-host-helper.sh`):** Installed as root-owned `0755` `/usr/local/libexec/meridian/meridian-host-helper.mjs`, pinned to `ExecStart=/usr/bin/node /usr/local/libexec/meridian/meridian-host-helper.mjs` with `ProtectHome=true` (refusing user-home/nvm node binaries). Verifies `/usr/local/bin/dell-bios-fan-control` is root-owned (`uid === 0`) and non-group/world-writable, and restricts `service_control` strictly to `meridian.service` (plus optional root-owned `MERIDIAN_ALLOWED_SERVICES`) always intersected with a hard critical `labserver` unit denylist (`sshd`, `ssh`, `pihole-FTL`, `tailscaled`, `meridian-host-helper`, `NetworkManager`, `networking`, `docker`, `smbd`, `systemd-*`).
- **GitHub Runner Service:** `/etc/systemd/system/actions.runner.<owner>-<repo>.labserver-meridian.service` — `enabled`, runs as `<server-user>` (~1.5 MB idle RAM) with `/etc/systemd/system/${RUNNER_SERVICE}.d/coexistence.conf` drop-in enforcing `Nice=10` and `MemoryMax=300M`.
- **24/7 Laptop Reliability & Power-Loss Recovery (live & verified on `labserver` via `ops/setup-tailscale-remote.sh`):**
  - Once Ubuntu boots back up, `tailscaled.service`, `meridian.service`, and the GitHub runner auto-start without login, `tailscale serve` persists across reboots, and SQLite WAL mode protects `./data/meridian.db` from corruption. *(Hardware note: automatic power-on after full battery drain depends on BIOS "Power Management → AC Recovery → Power On".)*
  - Active 24/7 headless overrides on `labserver`: `/etc/systemd/logind.conf.d/99-meridian-24x7.conf` (`HandleLidSwitch=ignore`, `HandleLidSwitchExternalPower=ignore`, `HandleLidSwitchDocked=ignore`, `IdleAction=ignore`), masked `sleep.target`/`suspend.target`/`hibernate.target`/`hybrid-sleep.target`, and `/etc/modprobe.d/iwlwifi-24x7.conf` (`options iwlwifi power_save=0`, `options iwlmvm power_scheme=1`).
- **Side-by-Side Access (Home LAN HTTP + Private Remote Tailscale HTTPS — live & verified):**
  - **Home LAN HTTP:** `http://<server-lan-ip>:4100` (requires UFW LAN rule `sudo ufw allow from 10.0.0.0/24 to any port 4100 proto tcp`; `hsts: false` and dynamic `req.secure` cookie flags keep HTTP LAN working cleanly without breaking HTTPS).
  - **Private Remote HTTPS ($0/month, personal tailnet devices only):**
    - Live via `ops/setup-tailscale-remote.sh` (`tailscale serve --bg --https=8443 http://127.0.0.1:4100`, `tailnet only`, Funnel OFF). The script checks `tailscale serve status` before calling `tailscale funnel --https=8443 off` so it never hangs when Funnel is disabled on the tailnet.
    - Terminates automatic Let's Encrypt TLS on `:8443` (`https://<node>.<tailnet>.ts.net:8443`) without touching Pi-hole's `:443`/`:80`/`:53` or SSH `:4422`.
    - Proxies both HTTPS REST requests (`X-Forwarded-Proto: https` trusted via `trust proxy: 'loopback'` so `meridian_session` gets `; Secure`) and realtime WebSockets (`wss://.../ws`).
    - `PUBLIC_BASE_URL` is configured in `~/meridian/.env`, and UFW rules on `tailscale0` (`8443/tcp`, `4422/tcp`) + `41641/udp` are active without modifying Pi-hole, Samba, LAN `4100`, or Docker rules.
    - **Tailscale Admin Console state:** **MagicDNS** & **HTTPS Certificates** enabled (`login.tailscale.com/admin/dns`), **Key Expiry disabled** on `labserver` (`login.tailscale.com/admin/machines`), and Funnel OFF.
  - **Optional Public VPN-Less Remote HTTPS via Tailscale Funnel (`--funnel` opt-in, $0/month):**
    - Run `sudo bash ops/setup-tailscale-remote.sh --funnel --https-port 8443` (allows ONLY `8443` or `10000`, never Pi-hole's `443`).
    - **Built-in safety guard:** Aborts immediately if `SERVER_ACCESS_TOKEN` is missing or blank in `~/meridian/.env`, and warns if `ADMIN_USERNAME` or `ADMIN_SECRET` is unset.
    - Requires tailnet ACL policy `nodeAttrs` granting `"attr": ["funnel"]` (`https://login.tailscale.com/admin/acls/file`) plus MagicDNS + HTTPS Certificates (`https://login.tailscale.com/admin/dns`). If `tailscale funnel --bg` fails due to missing ACLs, the script prints the exact `nodeAttrs` JSON snippet.
    - Traffic enters via `tailscaled` over loopback (`127.0.0.1:4100`) with `Tailscale-Funnel-Request: ?1` and `X-Forwarded-Proto: https` (no public inbound TCP UFW port opened). Express classifies proxied loopback requests as `remote` (enforcing `SERVER_ACCESS_TOKEN` unlock + approved session on REST & `/ws`), while direct RFC-1918 LAN clients (`http://<server-lan-ip>:4100`) remain seamlessly unlocked.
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
systemctl status actions.runner.<owner>-<repo>.labserver-meridian.service --no-pager

# Manual in-place redeploy on labserver (without triggering GitHub)
cd ~/meridian && ./ops/deploy-ubuntu.sh
```

---

## 10. Bug-Tracing & Debugging Playbook

| Symptom | Most Likely Root Cause | Exact Files & Functions to Inspect |
|---|---|---|
| **A toggle/setting in UI glitches or snaps back after clicking** | Duplicate local `useState`, double-PUT race, or non-memoized hook dependency loop | `apps/web/src/hooks/useTheme.ts` (`updateSettings`, `lastLocalMutationAt`, `useMemo`), `apps/web/src/features/settings/SettingsPage.tsx`, `apps/backend/src/routes/owner.ts` (`PUT /settings`), `apps/backend/src/storage/sqlite.ts` (`updateAppSettings` transaction) |
| **Desktop header items overlap or clip at 1024–1280px** | Unbounded flex slot or missing responsive hide classes | `apps/web/src/components/glass/GlassPillDock.tsx`, `apps/web/src/components/layout/AppShell.tsx` |
| **New AI reintroduced unapproved `backdrop-filter` / blur on content layer or hardcoded `#hex`** | Reintroduced banned Liquid Glass patterns instead of following `DESIGN.md` | See **§0.2**, **§5.1**, [`DESIGN.md`](./DESIGN.md), `scripts/lint-ui-tokens.mjs`, and `apps/web/src/__tests__/liquidGlass.test.tsx` |
| **Browser or installed PWA still shows old UI/CSS after a successful deploy** | Vite PWA Service Worker (`dist/sw.js`) or browser cache served stale `index.html`/`sw.js` | `apps/web/src/hooks/usePwaUpdate.ts`, `apps/web/vite.config.ts`, `apps/backend/src/app.ts` (`no-store, no-cache, must-revalidate, max-age=0` on `sw.js`/`index.html`), or click `"Update Now"` / reload |
| **Windows/Android gets connection timeout on `http://<server-lan-ip>:4100`** | UFW firewall on `labserver` blocking port `4100`, or `HOST=127.0.0.1` instead of `0.0.0.0` | Check `ss -tln \| grep 4100`, `~/meridian/.env` (`HOST=0.0.0.0`), and `sudo ufw status` |
| **Phone/remote device times out on `https://<node>.<tailnet>.ts.net:8443`** | UFW blocking `tailscale0:8443`, MagicDNS/HTTPS Certificates not enabled in Tailscale Admin, or phone Exit Node misconfigured | Check `sudo ufw status` (`8443` on `tailscale0`), `tailscale serve status`, Tailscale Admin DNS settings (MagicDNS + HTTPS Certs ON), and phone Tailscale Exit Node = `None` |
| **CI or `labserver` fails with `Cannot find module @rollup/rollup-linux-x64-gnu` (or `@resvg/resvg-js-*`)** | `npm/cli#4828` Windows-only `package-lock.json` missing Linux optional native binaries | Regenerate a cross-platform `package-lock.json` including Linux/Windows/macOS optional deps (`@rollup/*`, `@esbuild/*`, `@resvg/*`) and verify `npm ci --include=dev --no-audit --no-fund` succeeds on Linux (never delete `package-lock.json` in CI/deploy) |
| **Quotes, charts, or FX show `—` or `Cached`** | Upstream Yahoo v8 or Bank of Canada timeout/rate-limit (zero fake data fallback by design) | `apps/backend/src/adapters/market/yahoo.ts`, `apps/backend/src/adapters/fx/bankOfCanada.ts`, `apps/backend/src/pipelines/market/service.ts`, `GET /api/server/health` (`feeds`) |
| **Stage-2 News Triage not analyzing** | `GEMINI_API_KEY` missing in `.env`, or daily free-tier triage cap / RPM ceiling reached | `apps/backend/src/ai/quotaGovernor.ts`, `apps/backend/src/pipelines/news/triage/geminiTriage.ts`, `GET /api/server/quota` |
| **Gemini calls fail with model not found / `404`** | Deprecated or retired default model name in `GEMINI_TRIAGE_MODEL` or code defaults | Inspect `GEMINI_TRIAGE_MODEL` in `.env` & `apps/backend/src/config.ts`, verify against [Gemini Models Docs](https://ai.google.dev/gemini-api/docs/models) |
| **Discord alerts not sending** | `DISCORD_BOT_TOKEN` blank (disabled by design), Quiet Hours active, or category/profile filtered | `apps/backend/src/discord/bot.ts`, `apps/backend/src/pipelines/news/triage/cooldown.ts`, `SettingsPage.tsx` |
| **`git push` rejected (`non-fast-forward`) from Windows** | GitHub Actions pushed a `chore(release): vX.Y.Z` commit to `origin/master` | Run `git pull --rebase origin master` (or `git pull --ff-only origin master`) then push |
| **PowerShell command fails on `&&` or `\|\|`** | Windows PowerShell 5.1 does not support `&&`/`\|\|` operators | Use `; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }` |

---

## 11. Local Development, Testing & Verification Commands

**Windows PowerShell 5.1 (workspace root `<repo-root>`):**
```powershell
# Always pull latest auto-bumped release commit first
git pull --ff-only origin master

# Build shared contracts first, then typecheck, build, lint UI & architecture, and run all tests
npm run build -w @meridian/shared
npm run typecheck
npm run build
npm run lint:ui
npm run lint:arch
node --test scripts/lint-arch.test.mjs
npm run test

# Design tokens & contrast verification
npm run tokens:build
npm run tokens:check

# Run backend E2E smoke test & Playwright visual/accessibility audit
npm run smoke
npm run test:e2e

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

**Test Suites (184 Vitest unit/integration tests across 20 files + 14 `lint-arch` Node tests + 40 Playwright E2E tests):**
- `@meridian/shared` (25 tests, 2 files): `financial.test.ts` (17 — incl. nullable FX conversions, null-FX portfolio summary, and shared contracts), `autoVersion.test.ts` (8 — incl. release note categorization, force-update detection, manifest updates, and `isMandatoryUpdate`)
- `@meridian/backend` (71 tests, 8 files): `adminGate.test.ts` (7), `auth.test.ts` (9 — incl. pinned `PUBLIC_BASE_URL` CORS assertions), `hostHealthService.test.ts` (6), `market.test.ts` (8 — incl. `alwaysBlackSystemBars`, `overviewBubbleCount`/`overviewBubbleSymbols`, and `homepageLayout` persistence + `/api/settings` sync), `news.test.ts` (15), `securityHardening.test.ts` (10 — covers `ARCH-02`, `ARCH-05`, `ARCH-06`, `ARCH-08`, `ARCH-09`, `ARCH-10`, `ARCH-11`, `ARCH-12`, `ARCH-16`, `ARCH-17`, `ARCH-18`, `ARCH-19`, `ARCH-20`), `smartMoney.test.ts` (9), `v2Core.test.ts` (7)
- `@meridian/web` (88 tests, 10 files): `admin.test.tsx` (3), `archHardening.test.tsx` (10 — covers `ARCH-07`, `ARCH-13`, `ARCH-14`, `ARCH-18`, `ARCH-22`, `ARCH-23`, `ARCH-24`, `ARCH-25`), `auth.test.tsx` (8), `charts.test.tsx` (10), `core.test.tsx` (16), `designSystem.test.tsx` (10 — covers canonical Pill-First primitives, Two-Layer boundary, focus trap, 6s Undo snackbar, `EmptyState`, `InlineError`), `liquidGlass.test.tsx` (4 — tests compatibility wrappers & asserts zero blur/droplet/specular classes), `pwaUpdate.test.tsx` (8 — incl. lazy `ReleaseNotesMarkdown` and bulletproof cache/SW purge), `uxMotionOverhaul.test.tsx` (11 — covers `useScrollNavVisibility`, `inset-y-0` indicator, `leading-snug` mobile labels, `--shadow-*` depth tokens), `uxMotionSystem.test.tsx` (8 — covers `uxRadius`/`uxMotion`/`uxSurface`/`uxFocusRing`, `SurfaceTile`, `PresenceSurface` `inert`+`instantEnter`, `useReducedMotion`, `RouteFocusManager`, `SlidingPillTrack` & mobile `GlassPillDock`, and `AppCustomizationSheet`)
- **Architecture & Ops Fitness Tests (`node --test scripts/lint-arch.test.mjs`):** 3 suites, **14 tests** covering all 5 `scripts/lint-arch.mjs` rules + ratcheted baseline, `ops/meridian-host-helper.mjs` allowlist/denylist/fan-binary verification, `scripts/auto-version.mjs` `features/` & randomized delimiter hardening, and `ops/meridian-install-unit.sh --validate-only`.
- **Playwright Visual & Accessibility E2E (`npm run test:e2e` → `scripts/run-e2e.mjs`, `apps/web/e2e/audit.spec.ts`, `apps/web/e2e/pill-nav-ux.spec.ts`):** **40 passed** (`11` legitimate viewport-project skips) across `desktop-1440`, `desktop-1024`, and `mobile-390` viewports (core route overflow & ErrorBoundary checks in `daylight` & `twilight`, 200% font-scale zoom, chaos-data stress checks, 6-tab mobile dock expand/collapse/sliding-pill/no-clipping verification, `.control-toolbar-surface` `blur(18px)` / `0.50` alpha translucency check, `obsidian` mobile capture, and `AppCustomizationSheet` reload persistence).

---

## 12. GitHub CLI Quick Checks

> **Local Reference:** Read [`./LOCAL_SERVER_INFO.md`](./LOCAL_SERVER_INFO.md) (gitignored) for ready-to-paste `gh` commands with your real `<owner>/<repo>`.

```powershell
gh run list -R <owner>/<repo> --limit 5
gh release list -R <owner>/<repo> --limit 5
gh api repos/<owner>/<repo>/actions/runners --jq '.runners[] | {name, status, labels: [.labels[].name]}'
```

---

## 13. Known Drift, Tech Debt & Open Questions

- **Legacy naming kept for import compatibility:** `apps/web/src/__tests__/liquidGlass.test.tsx` and the `apps/web/src/components/glass/Glass*` wrappers (plus `--glass-*` CSS token aliases) are kept to avoid import churn; they delegate to `apps/web/src/design-system/*`. The `/api/market/overview` API endpoint and `MarketOverview` shared payload contract remain unchanged behind `HomePage.tsx`.
- **Mechanical Architecture Ratchet Baseline (`scripts/lint-arch-baseline.json`, 8 legacy items):** `npm run lint:arch` (`scripts/lint-arch.mjs`) passes with `0` active violations and ratchets 8 pre-existing legacy items (5 `escapeRegex` dynamic `RegExp` calls in `pipelines/news/tagger.ts`, 2 legacy route-to-adapter imports in `routes/news.ts` & `routes/smartMoney.ts`, and `process.env.MERIDIAN_HOST_HELPER_SOCKET` in `services/hostHealthService.ts`) so zero new boundary/secret/home-path regressions can enter.
- **Structural Follow-ups (Non-Urgent Tier 2 Maintainability):**
  - `apps/backend/src/storage/sqlite.ts` (~3,900 LOC) and 7 large frontend components (`HistoricalChart`, `StockDetailPage`, `SettingsPage`, `HomePage`, `WatchlistAlertsPage`, `NewsPage`) remain cohesive single-file modules; decompose incrementally by domain when adding new features rather than rewriting blindly.
  - Playwright E2E (`apps/web/e2e/*`) runs against `installMockApi` with `serviceWorkers: 'block'`; full real-backend verification is covered by `npm run smoke` + Vitest integration tests.
- **Deferred Phase 6 Logic, API & Persistence Follow-ups (remaining items):**
  1. **`WatchlistAlertsPage.tsx` `notifyDiscord` & custom alert tickers:** `notifyDiscord` toggle state is local UI-only and not yet passed to `createRule()`, and the `#alert-symbol` dropdown iterates static `TICKERS` rather than merging custom watchlist symbols.
  2. **`BubbleMarketMap.tsx` empty-watchlist state:** In `watchlist` mode, when `matches.length === 0`, `filteredItems` silently falls back to `items` instead of showing an `EmptyState` prompting the user to pin stocks.
  3. **`StockDetailPage.tsx` sensitivity auto-add:** Changing per-stock Discord alert sensitivity on an unwatched ticker silently appends it to `watchlistItems` (`PUT /api/watchlist`) instead of separating or confirming watch state.
  4. **CAD default alignment:** `DEFAULT_APP_SETTINGS.primaryCurrency` in `packages/shared/src/index.ts` is `'CAD'`, whereas `useTheme.ts` falls back to `'USD'` when `meridian:primaryCurrency` is unset in `localStorage`.
- **Gemini models & SDK version:** Default model strings (`gemini-2.5-flash-lite` triage primary, `gemini-2.5-flash` triage fallback) and `@google/genai` `^0.14.1` may become outdated or deprecated over time — always verify current model availability and SDK docs online (**§7.1**) before changing AI logic.
- **Node.js version skew across environments:** `DECISIONS.md` Part I mentions Node `v26` on Windows, CI runs on Node `24`, and `labserver` production runs Node `22.14.0` (`>=22.0.0` in `package.json`). Keep all code compatible with Node 22 LTS.
- **Live `labserver` `.env` & Funnel activation:** Code and `ops/setup-tailscale-remote.sh --funnel` support VPN-less Tailscale Funnel + passphrase gate + admin approval, while live `labserver` remains in private Tailscale Serve mode (`Funnel OFF`) until the owner sets `SERVER_ACCESS_TOKEN`, `ADMIN_USERNAME`, and `ADMIN_SECRET` in `~/meridian/.env`, adds `"nodeAttrs": [{"target":["autogroup:member"],"attr":["funnel"]}]` in Tailscale Admin ACLs, and runs `sudo bash ops/setup-tailscale-remote.sh --funnel`.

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
- `2026-12-02` — `Android Firefox & Samsung Internet PWA status/navigation bar theming` — `Omitting theme_color from manifest.webmanifest preserves full PWA installability while preventing Firefox Android and Samsung Internet from locking standalone status bars to a static light color; media-tagged <meta name="theme-color" media="(prefers-color-scheme: ...)"> + <meta name="color-scheme" content="light dark"> paired with synchronous head boot + runtime JS updates to all theme-color/color-scheme/apple-status-bar metas and root backgroundColor align system bars with the active theme, while Android's bottom gesture navigation bar remains governed by OS Light/Dark mode and browser edge-to-edge support.` — `https://developer.mozilla.org/en-US/docs/Web/Manifest/theme_color · https://developer.mozilla.org/en-US/docs/Web/HTML/Element/meta/name/theme-color · https://developer.chrome.com/docs/android/custom-tabs/edge-to-edge` — `Removed static theme_color from VitePWA manifest in apps/web/vite.config.ts, added dual media-query theme-color + color-scheme metas in apps/web/index.html, synced all metas + root backgroundColor in index.html & apps/web/src/hooks/useTheme.ts, added min-height: 100dvh in tokens.css, and added --safe-bottom offset to GlassPillDock.tsx.`
- `2026-12-06` — `Scoped Motion (LazyMotion + domDrag), Calm Financial UI Color Restraint & Progressive Disclosure` — `Motion for React supports React 18.2+ and <LazyMotion features={domDrag} strict> keeps initial payload ~5KB while lazy-loading drag+animation (~11KB smaller than domMax); mobile pointer-drag tracks require touch-action: none to avoid scroll fighting; NN/g & Apple HIG color restraint mandate <=3 contrast tiers, never reusing green for unrelated meanings (Live/Match/Discord vs. stock gains), and 2-level progressive disclosure on dense cards.` — `https://motion.dev/docs/react-reduce-bundle-size · https://www.nngroup.com/articles/visual-hierarchy-ux-definition/ · https://www.nngroup.com/articles/progressive-disclosure/ · https://developer.apple.com/design/human-interface-guidelines/color · https://www.carbondesignsystem.com/building-blocks/core/patterns/status-indicators` — `Adopted MotionProvider (LazyMotion + domDrag) for draggable SlidingPillTrack & directional RouteTransition, amended AGENTS.md/DESIGN.md, wired --density-* globally, portaled AppSheet to document.body, made AppPillSegmentedControl horizontally scrollable, and calmed News/Home/Chart/Settings UI.`

---

## 15. Living Change Log (Every AI MUST Append Here on Every Change)

- **`2026-12-09` (`v4.3.0` → next release, Tier 1–2 Security, Multi-User Isolation, Supply-Chain, Reliability, Performance & Architecture Fitness Hardening):**
  - **Ops, CI/CD, Supply Chain & Mechanical Fitness Gate (`ops/`, `.github/workflows/ci.yml`, `scripts/auto-version.mjs`, `scripts/lint-arch.{mjs,test.mjs}`, `scripts/lint-arch-baseline.json`, `package-lock.json`, `package.json`):**
    - Regenerated cross-platform `package-lock.json` (91 Linux/Windows/macOS native optional deps) so `ci`, `visual-e2e`, and `ops/deploy-ubuntu.sh` run deterministic `npm ci --include=dev --no-audit --no-fund` without deleting the lockfile (`ARCH-04`).
    - Hardened `ops/meridian-host-helper.{mjs,service}` & `ops/setup-host-helper.sh` (root-owned `/usr/local/libexec/meridian/`, `/usr/bin/node`, `ProtectHome=true`, root-owned fan binary check, `MERIDIAN_ALLOWED_SERVICES` allowlist + critical `labserver` unit denylist) and added `ops/meridian-install-unit.sh` (`/usr/local/sbin/meridian-install-unit`) + runner coexistence drop-in (`Nice=10`, `MemoryMax=300M`) in `ops/setup-github-runner.sh` (`ARCH-01`, `ARCH-26`).
    - Fixed GitHub Actions heredoc script injection via `env:`-passed `RELEASE_NOTES` + randomized `formatGithubOutput()` delimiters + `execFileSync('git', args)`, updated `auto-version.mjs` to watch `apps/web/src/features/`, gated `release` and `deploy` on `[ci, visual-e2e]`, verified live `/api/health` `.version`, and made `deploy-ubuntu.sh` fail non-zero on failed health probes (`ARCH-03`, `ARCH-15`, `ARCH-26`).
    - Added zero-dep mechanical fitness gate `scripts/lint-arch.mjs` (`npm run lint:arch` + `node --test scripts/lint-arch.test.mjs`, 14 tests) with ratcheted baseline (`8` legacy items, `0` active violations) (`ARCH-26`).
  - **Shared Contracts & Backend Security/Reliability/Performance (`packages/shared/**`, `apps/backend/**`):**
    - Widened FX/marketCap/earnings timing contracts to nullable (`FxRate.rate`, `Quote.priceCad`, `CompanyProfile.marketCapBillions`, `EarningsCalendarItem.timing`) with `tryConvertUsdToCad`/`tryConvertCadToUsd`, added `'alerts'` to `StateSyncDomain`, and removed all hardcoded `1.38`/`1.3842`/synthetic `25B`/`BMO`/`AMC` fallbacks across backend & frontend (`ARCH-18`, `ARCH-22`).
    - Admin-gated `POST /api/server/backup` and omitted absolute host `path` (`ARCH-02`); added `safeRegex.ts` + `requireAdminOrDirectLanOwner` on `/api/noise-blocklist` & `/api/triage/*` and mirrored critical-unit denylist in `routes/admin.ts` (`ARCH-05`); scoped `search` topics & `triage` watchlist filtering per user and routed user-scoped `state_sync`/`alert` frames via `RealtimeHub.broadcastToUser()` (`ARCH-06`); pinned `*.ts.net` CORS/WS origins strictly to `PUBLIC_BASE_URL` when set (`ARCH-08`); added fail-closed `ownerUserId` gate in `discord/bot.ts` (`ARCH-09`).
    - Routed all Gemini calls (incl. `tagger.ts` & fallback) through `GeminiQuotaGovernor` + 15s `withGeminiTimeout()` (`ai/geminiTimeout.ts`) (`ARCH-10`); wired `feedTracker` into `startMarketScheduler()` (`ARCH-11`); made `createHotBackup()` atomic (`.tmp` + `fsyncSync` + `renameSync`) (`ARCH-12`); bounded WS `maxPayload: 64 KiB`, client/sub/backpressure caps, and 4 LRU caches (`ARCH-16`); eliminated unnecessary SQLite writes/N+1 loads (`getRecentOhlcvCloses`, one-time `ensureBaseTickersSeeded`, read-only calendar GET, 5m `last_seen_at` throttle, direct PK article lookup, batched 13F query) (`ARCH-17`); drained HTTP before closing SQLite and added `reconcileStalePendingTriageRows()` on startup (`ARCH-19`); added `PRAGMA user_version` (`v1`/`v2`) migrations, transactional `updateAppSettings()`, and injected `cfg.fmpApiKey` (`ARCH-20`).
  - **Frontend Isolation, Perf, Resilience & Bundle Splits (`apps/web/**`):**
    - Exported singleton `lib/queryClient.ts` cleared on all auth transitions and added centralized `NO_LOCAL_CACHE_PREFIXES` denylist in `lib/api.ts` (`ARCH-07`); isolated 1 Hz clock into `useMarketClock.ts` + `MarketStatusClockPill`, added narrow `useQuote` slice, and moved `AppSheet` `onClose` into `onCloseRef` (`ARCH-13`); hoisted outer `ErrorBoundary` and `usePwaUpdate()` mandatory gate to `App.tsx` using `buildApiUrl()` (`ARCH-14`); deleted dead `useOwnerSettings.ts`, `usePortfolio.ts`, `domDragFeatures.ts`, and pruned unused `api.ts` exports (`ARCH-21`, `ARCH-28`); added ref-counted WS subscriptions + `unsubscribe` + jitter, `'alerts'`-filtered `useAlerts`, `apiMutate` 15s timeout, `NewsPage` `AbortController`, visibility-gated `AdminServerHealthTab` polling, honest error rollback/banners, consistent `normalizeTickerSymbol`, lazy `AdminPage` & `ReleaseNotesMarkdown`, cached CAD/Date `Intl` formatters, `safeExternalHref()`, and `validateApiBaseUrl()` (`ARCH-22`–`ARCH-25`).
  - **Tests & Governance Docs (`AGENTS.md`, `AI_PROJECT_HANDBOOK.md`, `README.md`, `DECISIONS.md`, `DESIGN.md`):**
    - Expanded verified suites to **184 Vitest tests across 20 files** (`+securityHardening.test.ts` [10], `+archHardening.test.tsx` [10], `+financial.test.ts` nullable FX tests), **14 `lint-arch` Node tests**, and **40 Playwright E2E tests** (`npm run smoke` green).
    - Updated `AGENTS.md` (Trigger #2 — added `npm run lint:arch` to Definition of Done, staying at 34 lines), reconciled all doc-vs-code drift across `AI_PROJECT_HANDBOOK.md` (header, §0–§13, §15), `README.md`, `DECISIONS.md` (updated callouts + `ADR-V2-9`), and `DESIGN.md` (`pages/` → `features/`).

- **`2026-12-06` (Pixel-Locked `inset-y-0` Pill Alignment, Descender Headroom, Elevation Depth Tokens & Fast-Scroll Circle-Collapse Mobile Dock):**
  - **Pixel-Locked Nav Alignment & Descender Headroom (`SlidingPillTrack.tsx`, `GlassPillDock.tsx`):** Locked the `SlidingPillTrack` `m.span` indicator vertically with CSS `inset-y-0 left-0` (0px vertical drift on fractional DPR screens), rounded measured `x`/`width` via `Math.round` relative to `trackEl.clientLeft`, defaulted `indicatorClassName` to `bg-[var(--accent)] shadow-[var(--shadow-pill)]`, and added `onDragStateChange?: (dragging: boolean) => void`; changed `GlassPillDock` mobile expanding labels from `leading-none` to `leading-snug py-0.5` (preventing `g`/`p`/`q`/`y` descender clipping) inside symmetric `p-1.5` toolbar + `h-10` buttons.
  - **Fast-Downward-Scroll Circle-Collapse Mobile Dock (`useScrollNavVisibility.ts`, `GlassPillDock.tsx`):** Added passive-scroll `useScrollNavVisibility` hook hiding on fast downward scroll (`velocity >= 0.9px/ms`, travel `>= 48px`, `scrollY > 80`) and immediately revealing on upward scroll (`dy <= -6`), near top (`scrollY <= 40`), or `180ms` scroll idle (paused during pill drag via `onDragStateChange`, disabled under `useReducedMotion()`); wrapped mobile `AppFloatingToolbar` in compositor `<m.div data-testid="glass-pill-dock-mobile-motion">` with circle-collapse `clipPath: inset(0% 42% 0% 42% round 9999px)` exit (`0.18s`) and snappy spring pop-out (`stiffness: 460, damping: 30, mass: 0.75`).
  - **Theme-Aware Elevation Depth Tokens (`tokens.css`, `FlatDataCard.tsx`, `SurfaceTile.tsx`, `AppPillSwitch.tsx`, `AppPillSegmentedControl.tsx`, `AppPillTabs.tsx`, `GlassOrb.tsx`):** Upgraded `--shadow-card`, `--shadow-tile`, `--shadow-vessel`, `--shadow-orb`, `--shadow-pill`, `--shadow-dock`, and `--shadow-overlay` for light (`daylight`/`sand`) and dark/OLED themes using modern `rgb()` syntax (reset to `none` under `[data-contrast="high"]` and `@media (forced-colors: active)`) and wired them across all core primitives.
  - **Tests & Docs (`uxMotionOverhaul.test.tsx`, `DESIGN.md`, `AI_PROJECT_HANDBOOK.md`):** Added unit coverage for `useScrollNavVisibility`, `inset-y-0` indicator, `leading-snug` mobile labels, and `--shadow-*` primitive depth tokens; updated `DESIGN.md` (§1, §5) and `AI_PROJECT_HANDBOOK.md` (§5, §15). Checked `AGENTS.md` against all 6 update triggers — no changes needed.

- **`2026-12-06` (`v4.0.0` → next release, Cached Homepage, Eager Primary-Tab Routing, Firefox Android Magnetic Nav Drag, `0.50` Toolbar Translucency & Concentric `GlassOrb`):**
  - **Cached Homepage, Compact Orb Sublabels & Eager Primary-Tab Routing (`HomePage.tsx`, `App.tsx`, `RouteTransition.tsx`):** Migrated Homepage command-center queries (`overview`, `macroPulse`, `triageItems`, `portfolio`, `calendarEvents`) to TanStack `useQuery` (`staleTime: 60_000`, `gcTime: 10 * 60_000`, `refetchOnWindowFocus: false`) with live WS updates and `Sync` `skipCache: true` refresh; added `formatEventOrbSublabel` (`BoC`, `FOMC`, `CPI`, `Jobs`, `GDP`, `PCE`); eager-imported all 6 primary bottom-dock tabs in `App.tsx` with `<Suspense>` inside `<RouteTransition>` for lazy secondary routes (`StockDetailPage`, `FundProfilePage`); updated `RouteTransition` to smooth `180ms` `±12px` X compositor enter (`ease: [0.22, 1, 0.36, 1]`, `110ms` reduced-motion dissolve).
  - **Firefox Android Nav Drag, `0.0px` Pill Alignment, `0.50` Translucency & Concentric `GlassOrb` (`SlidingPillTrack.tsx`, `GlassPillDock.tsx`, `GlassOrb.tsx`, `scripts/build-tokens.mjs`, `tokens.css`, `tokens.generated.css`, `tokens.ts`):** Added `touch-none select-none` on draggable tracks and child `[data-pill-id]` buttons (plus CSS `[data-pill-draggable='true'] [data-pill-id]` override), attached temporary `window` `pointermove`/`pointerup`/`pointercancel` listeners on `pointerdown`, lowered `DRAG_THRESHOLD_PX` to `4px`, and subtracted `trackEl.clientLeft`/`trackEl.clientTop` for `0.0px` padding-box alignment; lowered `--control-toolbar-bg` alpha to `0.50` (`0.54` OLED) and bumped `--control-toolbar-blur` to `18px` / `--control-toolbar-saturate` to `175%` (`294/294` WCAG/APCA contrast pairs passing, opaque fallbacks preserved); unified `GlassOrb` outer track and progress arc onto a single `inset-0 h-full w-full` SVG origin with `max-w-[78%]` centered truncated `text-xs` labels.
  - **Docs Sync (`DESIGN.md`, `AI_PROJECT_HANDBOOK.md`):** Updated `DESIGN.md` (§1, §3, §5, §8) and `AI_PROJECT_HANDBOOK.md` (header, §5, §15). Checked `AGENTS.md` against all 6 update triggers — no changes needed.

- **`2026-12-06` (`v4.0.0` → next release, Scroll-Lock Fix, Universal `ScrollablePillShell`, Magnetic Draggable Nav Pill with Live Preview, Calm Financial UI Restraint & Bulletproof PWA Update Purge):**
  - **Scroll-Lock Fix & Universal Phone-Width `ScrollablePillShell` (`apps/web/src/design-system/ScrollablePillShell.tsx`, `AppPillSegmentedControl.tsx`, `AppPillTabs.tsx`, `RouteFocusManager.tsx`):** Deleted `element.scrollIntoView()` from `AppPillSegmentedControl` (eliminating vertical scroll-yank on 1 Hz live ticks); wrapped both `AppPillSegmentedControl` and `AppPillTabs` in `ScrollablePillShell` (intact `max-w-full overflow-hidden` rounded capsule, internal `overflow-x-auto` track with reactive left/right edge depth fades, and horizontal-only `scrollTo({ left })` strictly on post-mount value changes); added client-side scroll-to-top reset in `RouteFocusManager` (skipping initial cold load & `#hash` URLs).
  - **Synchronous `domDrag` & Magnetic Draggable `SlidingPillTrack` (`MotionProvider.tsx`, `SlidingPillTrack.tsx`, `GlassPillDock.tsx`, `RouteTransition.tsx`):** Switched `MotionProvider` to synchronous `domDrag` import into `<LazyMotion features={domDrag} strict>`; rebuilt `SlidingPillTrack` with deterministic resting geometry (`>= 36px` floor, single `260ms` settle), magnetic detent scrubbing (`0.35` pull, layout locked while finger is down, guaranteed spring-snap on release/cancel), pop-out lens scale lift (`1 -> 1.07`), and floating elevated live page-title preview (`data-testid="sliding-pill-drag-preview"`) via `getDragLabel`; tuned `RouteTransition` to non-blocking `160ms` `±10px` X compositor enter inside `overflow-x-clip`.
  - **Calm Financial Color Restraint (`HomePage.tsx`, `HomeMarketsStrip.tsx`, `HomePortfolioCard.tsx`, `NewsPage.tsx`, `NewsCard.tsx`, `AdminPage.tsx`, `WatchlistAlertsPage.tsx`):** Replaced heavy green/red boxes on Homepage with calm unboxed typographic deltas and muted header icons; eliminated duplicate 9-badge inline radar cards in `NewsPage` by routing through unified 2-level `<NewsCard>` (`testIdPrefix`); calmed Admin Portal summary stats, `approved` badges, and row action pills; replaced loud Watchlist alert pill chrome with quiet muted inline copy.
  - **Bulletproof In-App PWA Update Cache & SW Purge (`apps/web/src/hooks/usePwaUpdate.ts`, `apps/web/src/__tests__/pwaUpdate.test.tsx`):** Added `purgeAllPwaCaches()` (`clearWorkboxPrecaches` alias preserved) clearing all `CacheStorage` buckets while preserving `HttpOnly` cookies & `localStorage`; upgraded `applyUpdate()` with bounded `registration.update()` (`1500ms`), `updateSW(true)` with `1500ms` fallback guard, stale Service Worker unregistration (`navigator.serviceWorker.getRegistrations()`, `1000ms` timeout) when no waiting SW exists, cache-busting `window.location.replace` (`?_v=<targetVersion>`), and boot-time `_v` query stripping via `window.history.replaceState` (`pwaUpdate.test.tsx` expanded to 8 tests).
  - **Docs Sync (`DESIGN.md`, `AI_PROJECT_HANDBOOK.md`):** Documented `ScrollablePillShell`, magnetic `SlidingPillTrack` + drag preview, synchronous `domDrag`, Calm UI restraint, and bulletproof PWA purge across `DESIGN.md` and `AI_PROJECT_HANDBOOK.md` (§5, §15). Checked `AGENTS.md` against all 6 update triggers — no changes needed.

- **`2026-12-06` (`v3.0.0` → next release, Scoped Motion Draggable Pill Dock, Directional Page Transitions, Global Density Wiring, Calm UI Restraint & Feature-Module Isolation):**
  - **Scoped Motion Runtime, Draggable Nav Pill & Directional Transitions (`apps/web/src/design-system/motion/`, `GlassPillDock.tsx`, `App.tsx`):** Added `motion` (`motion/react` via `MotionProvider` with `<LazyMotion features={domDrag} strict>` + `<MotionConfig reducedMotion="user">`); replaced the racing `clip-path`/`ResizeObserver` `SlidingPillTrack.tsx` with a compositor `transform` spring indicator + `touch-action: none` pointer-draggable tab switching (wired into `GlassPillDock.tsx`); upgraded `RouteTransition.tsx` to directional `<AnimatePresence mode="wait" initial={false}>` slide/crossfade transitions in `App.tsx`.
  - **Global Density Wiring, Sheet Portal & Mobile Overflow Fixes (`ux.ts`, `FlatDataCard.tsx`, `SurfaceTile.tsx`, `AppSheet.tsx`, `AppPillSegmentedControl.tsx`, `HistoricalChart.tsx`):** Wired `--density-card-pad`, `--density-section-gap`, and `--density-row-py` globally into `uxSurface`, `uxDensityStack`, `uxDensityRow`, `FlatDataCard`, `SurfaceTile`, and page stacks; portaled `AppSheet` to `document.body` at `z-[60]` with `max-h-[85dvh]`, `min-h-0 overscroll-contain touch-pan-y`, and `html`+`body` scroll lock (fixing bottom-nav overlap and Firefox Android scroll-fighting); wrapped `AppPillSegmentedControl` in a `max-w-full overflow-x-auto` scroll shell with auto-scroll-into-view; fixed `HistoricalChart` OHLCV container (`uxRadius('nested')`) and wrapping toolbar so `SMA` never clips.
  - **Calm Financial UI & Two-Level Progressive Disclosure (`AppStatusBadge.tsx`, `NewsCard.tsx`, `NewsFeed.tsx`, `AppShell.tsx`, `features/{home,news,stock-detail,settings}/`):** Added `tone="quiet"` on `AppStatusBadge`, flattened `NewsCard` onto a 2-layer `SurfaceTile` with primary scan + tap-to-expand `Details` panel (no colored card borders or 9-badge walls), removed redundant bright-green `• Live` badges across Home/News/StockDetail/Chart/Shell (reserving green/red strictly for price deltas and real errors/degraded states), and replaced raw debug theme copy in `SettingsPage`.
  - **Isolated Feature Modules, Mechanical Lint Gates & Docs (`apps/web/src/features/*`, `scripts/lint-ui-tokens.mjs`, `AGENTS.md`, `DESIGN.md`, `apps/web/src/__tests__/uxMotionOverhaul.test.tsx`):** Migrated all 12 pages from `apps/web/src/pages/` into isolated `apps/web/src/features/<feature>/` modules with barrel `index.ts` exports and `React.lazy()` code-splitting for authenticated pages; added `no-raw-form-toggles`, `no-cross-feature-deep-import`, and `no-nested-flat-data-card` rules to `scripts/lint-ui-tokens.mjs`; amended `AGENTS.md` (Trigger #1 — scoped `LazyMotion` + `domDrag` allowance) and updated `DESIGN.md`.

- **`2026-12-05` (`v2.4.0` → next release, Global Concentric UX/Radius System, Compositor Motion Architecture, Expanding Translucent Pill Nav & Customizable Homepage):**
  - **Tokens, Radius Formula & Style Constraints (`tokens/*.tokens.json`, `scripts/build-tokens.mjs`, `scripts/lint-ui-tokens.mjs`, `apps/web/tailwind.config.ts`, `apps/web/src/styles/tokens.css`):** Separated W3C DTCG motion tokens (`motion.duration.*`, `motion.easing.*` incl. 17-pt `linear()` `springSnappy`, `motion.spatial.*`), computed concentric `--radius-nested` (`card - 6px`) and `--radius-well` (`card - 8px`), increased `.control-toolbar-surface` translucency (`blur(15px) saturate(160%)`, `--control-toolbar-bg` `0.70`/`0.72` OLED alpha), implemented "reduce, do not erase" reduced-motion rules, added `[data-theme-switching="true"]` double-`rAF` transition lock, resolved `ARCH-06` (`midnight`/`emerald`/`obsidian` darkMode + shadows), and enforced `no-raw-tailwind-radius` across all non-test TS/TSX files (`294/294` WCAG/APCA contrast pairs passing).
  - **Global UX Layer, Motion Primitives & Customization Sheet (`apps/web/src/design-system/`):** Added `ux.ts` (`uxRadius`, `uxMotion`, `uxSurface`, `uxFocusRing`), polymorphic `SurfaceTile`, `AppCustomizationSheet`, and `design-system/motion/*` (`useReducedMotion`, `usePresence` + `PresenceSurface` with native `inert` & `instantEnter`, `SlidingPillTrack` curved `clip-path` indicator, `RouteTransition`, `RouteFocusManager`, `useDelayedLoading`). Upgraded `GlassPillDock` mobile bar to collapse inactive tabs to icon-only while smoothly expanding only the active label inside `SlidingPillTrack`.
  - **Homepage Rename & Cross-Device SQLite Persistence (`packages/shared`, `apps/backend`, `apps/web`):** Renamed top-level `"Overview"` route UI -> `"Home"` / `"Homepage"` (`HomePage.tsx`, `components/home/*`, `/api/market/overview` API preserved), added `HomepageLayoutConfig` + `normalizeHomepageLayout` with SQLite `app_settings` persistence (resolving `ARCH-01` across `alwaysBlackSystemBars`, `overviewBubbleCount`, `overviewBubbleSymbols`, and `homepage_layout_json`), wired `<AppCustomizationSheet>` on Homepage, consolidated 1 Hz `useLiveQuotes` tick timers (`ARCH-07`), anchored the mobile top-left logo without boxy chrome, removed redundant top page title headers across primary tabs (`sr-only` `<h1>`), and flattened 3-layer card-in-well-in-card nesting onto `<SurfaceTile>` across all pages.
  - **Tests & Docs (`apps/web/src/__tests__/uxMotionSystem.test.tsx`, `apps/web/e2e/pill-nav-ux.spec.ts`, `apps/web/e2e/audit.spec.ts`, `DESIGN.md`, `README.md`, `AI_PROJECT_HANDBOOK.md`):** Added Vitest & Playwright suites covering `ux.ts`/`SurfaceTile`/`PresenceSurface`/`AppCustomizationSheet`/6-tab mobile pill expansion/dock translucency (`blur(15px)`)/Obsidian screenshot. Checked `AGENTS.md` against all update triggers — no changes needed.

- **`2026-12-03` (`v2.3.0` → next release, Admin Server Health Polish, Full Service Controls, Fan Mode Tracking & Top Bar Logout Removal):**
  - Fixed `ops/meridian-host-helper.mjs` socket half-open bug (`net.createServer({ allowHalfOpen: true })`) so JSON responses are always flushed before closing; added `currentFanMode` tracking (`get_state` + `fan` responses) and `service_control` (`restart` / `stop` / `kill` with strict `^[a-zA-Z0-9@_.-]+\.service$` validation and `execFile` fixed arg arrays).
  - Updated `apps/backend/src/services/hostHealthService.ts` and `apps/backend/src/routes/admin.ts` to list all running `systemd` services (pinned key services first, then alphabetical), return `currentFanMode` in `GET /api/admin/server/health`, and expose `POST /api/admin/server/service` (audit-logged as `admin_service_control`).
  - Updated `apps/web/src/components/admin/AdminServerHealthTab.tsx` with active fan-mode pill highlighting + RPM mode label, custom refresh interval seconds input (`2–300s`), and a searchable list of all running services with Restart / Stop / Kill controls (confirmation modal on Stop/Kill).
  - Removed the Log Out button from both desktop and mobile top bars in `apps/web/src/components/layout/AppShell.tsx` (Log Out remains in Settings → Account). Checked `AGENTS.md` against all 6 update triggers — no changes needed.

- **`2026-12-03` (`v2.2.0` → next release, Overview Overhaul, Radar/Stock News Split, 7 WCAG Themes, Black System Bars & Admin Server Health/Fan Controls):**
  - **Shared Contracts (`packages/shared`):** Added `overviewBubbleCount`, `overviewBubbleSymbols`, `alwaysBlackSystemBars`, expanded `ThemeMode` to 7 themes (`daylight`, `sand`, `twilight`, `midnight`, `emerald`, `obsidian`, `oled`, plus `system`), added `AnalystConsensusSummary` & `StockNewsFeedResponse` (`types/news.ts`), and added `AdminHostHealthResponse`, `HostHardwareSnapshot`, `HostHardwareAverages`, `HostServiceStatus`, `HostProcessInfo`, `FanSpeedLevel`, and admin server audit events (`types/user.ts`).
  - **Phase 1 — Overview Overhaul (`apps/web/src/components/overview/`, `BubbleMarketMap.tsx`, `MarketOverviewPage.tsx`, `StockDetailPage.tsx`):** Extracted `OverviewMarketsStrip` (plain **Markets** heading, clickable `<button>` tiles navigating to `/stock/:symbol`), `OverviewLiveNewsCard` (renamed **Live News**, capped at 2 items), and `OverviewPortfolioCard` (removed individual holding pills from Overview; displays high-level Total Value, Earned, Spent, and Trajectory). Added `1–10` customizable bubble count & stock picker to `BubbleMarketMap` persisted in `AppSettings`. Updated `StockDetailPage` to detect macro/index/commodity symbols via `getMacroSymbol(symbol)` and render live price, interactive chart, and news while hiding equity-only panels.
  - **Phase 2 — News Pill Toggle & `$0` Sentiment (`apps/backend/src/adapters/market/fmpAnalyst.ts`, `routes/news.ts`, `config.ts`, `apps/web/src/pages/NewsPage.tsx`):** Added optional free-tier `FMP_API_KEY` analyst consensus adapter (6h cache, 180/day cap, `provenance: 'unavailable'` when unset), added `GET /api/news/stock` (strict company-only filtering + investor sentiment + optional FMP consensus), and added a top `Radar News` | `Stock News` pill toggle on `/news` preserving the 6-item mobile bottom dock.
  - **Phase 3 — 4 New WCAG Themes, Black System Bars & Top Bar Cleanup (`tokens/`, `scripts/build-tokens.mjs`, `scripts/check-contrast.mjs`, `vite.config.ts`, `index.html`, `useTheme.ts`, `AppShell.tsx`, `SettingsPage.tsx`):** Added 4 W3C DTCG themes (**Midnight Navy**, **Emerald Slate**, **Warm Obsidian**, **Soft Sand**) verified across **294/294** WCAG 2.2 AA & APCA Lc contrast pairs; set PWA manifest `theme_color` and `background_color` to `#000000` with dark-theme black system bars + `"Always Black System Bars"` switch in Settings; removed desktop/mobile top-bar Sun/Moon theme toggle and desktop `SRV` orb; relocated Server & Daily AI Status + DB Backup strictly into the Admin Portal.
  - **Phase 4 — Admin Server Health & Sandboxed Host Helper (`apps/backend/src/services/hostHealthService.ts`, `routes/admin.ts`, `app.ts`, `ops/meridian-host-helper.{mjs,service}`, `ops/setup-host-helper.sh`, `apps/web/src/components/admin/AdminServerHealthTab.tsx`, `AdminPage.tsx`):** Added admin-only `/api/admin/server/{health,fan,backup,restart-meridian,reboot,shutdown}` endpoints (fail-closed admin gate, Zod validation, `activity_logs` auditing), unprivileged Linux hardware/thermal/fan/battery/GPU/service/process readers with 24h rolling averages, root-owned local Unix socket helper (`/run/meridian-host/control.sock`) preserving `NoNewPrivileges=true` on `meridian.service`, and Admin Portal **Server Health** tab with Dell fan speed controls (`Auto/Off/Low/Medium/High`) and typed-confirmation modals for Restart/Reboot/Power Off. Checked `AGENTS.md` against all 6 update triggers — no changes needed.

- **`2026-12-02` (`v2.2.0` → next release, Android Firefox & Samsung Internet PWA Status/Navigation Bar Theme Fix):**
  - Removed static `theme_color: '#F7F8FA'` from `VitePWA` manifest in `apps/web/vite.config.ts` so installed Android PWAs (Firefox & Samsung Internet) do not lock system bars to a static light color when Meridian is in dark (`twilight`/`oled`) mode.
  - Added `<meta name="color-scheme" content="light dark">` and `prefers-color-scheme`-tagged `<meta name="theme-color">` defaults (`#F7F8FA` light, `#0F1115` dark) in `apps/web/index.html`, and updated both the synchronous `<head>` boot script and `applyDomTheme()` in `apps/web/src/hooks/useTheme.ts` to update all `meta[name="theme-color"]` tags, `meta[name="color-scheme"]`, `meta[name="apple-mobile-web-app-status-bar-style"]`, and `document.documentElement.style.backgroundColor`.
  - Added `min-height: 100dvh` to `html, body` in `apps/web/src/styles/tokens.css`, added `var(--safe-bottom)` clearance to the mobile bottom pill dock in `apps/web/src/components/glass/GlassPillDock.tsx`, added a multi-meta theme sync unit test in `apps/web/src/__tests__/core.test.tsx`, and updated `packages/shared/src/__tests__/autoVersion.test.ts` to assert `RELEASE_MANIFEST.latestVersion === APP_VERSION` instead of hardcoded `'2.1.0'`.
  - Recorded browser findings in §14 Research Log; checked `AGENTS.md` against all 6 update triggers — no changes needed.

- **`2026-12-02` (`v2.1.0` → next release, Automated Release Notes Pipeline, Interactive PWA Update Popup & Mandatory Major Update Gate):**
  - Added release manifest & semver compatibility contracts in `packages/shared/src/types/release.ts` (`ReleaseType`, `ReleaseNotesSection`, `ReleaseEntry`, `ReleaseManifest`, `ReleaseInfoResponse`, `compareSemver`, `isMandatoryUpdate`), `packages/shared/src/version.ts` (`APP_MIN_SUPPORTED_VERSION`), `packages/shared/data/releases.json` (seeded `2.1.0` & `2.0.0`), and `packages/shared/src/index.ts` (`RELEASE_MANIFEST`, `getReleaseInfo()`).
  - Enhanced `scripts/auto-version.mjs` (`categorizeCommitsForReleaseNotes`, `detectForceUpdate`, `updateReleaseManifest`, `--force-update` flag, `releases.json` generation, verbatim `notes<<EOF` output) and `.github/workflows/ci.yml` (`workflow_dispatch` `force_update` input + `git add packages/shared/data/releases.json`).
  - Added public uncached `GET /api/release` (auth/unlock-exempt, `Cache-Control: no-store, no-cache, must-revalidate, max-age=0`) and `releaseType` / `minSupportedVersion` on `GET /api/health` in `apps/backend/src/app.ts` (+ `routes/owner.ts`, `routes/auth.ts`), and added `/api/release` `NetworkOnly` rule in `apps/web/vite.config.ts`.
  - Built interactive update UX (`apps/web/src/hooks/usePwaUpdate.ts`, `apps/web/src/components/layout/UpdatePromptModal.tsx`, `apps/web/src/components/layout/AppShell.tsx`): compact `AppSheet` (`size="sm"`) expandable to `size="xl"` `.lg-reading-well` markdown + collapsible `"Earlier releases (N)"`; minor/patch `"Maybe later"` 15m snooze + `visibilitychange` resume + persistent desktop/mobile header `"Update"` `AppPillButton`; mandatory major hard-lock omitting workspace `<Outlet />` and navigation chrome (`closeOnBackdrop={false}`, `closeOnEscape={false}`, `showCloseButton={false}`); cookie-safe `/workbox-precache/i` purge + `"Updated to v<version>"` toast.
  - Updated tests (`packages/shared/src/__tests__/autoVersion.test.ts` +4, `apps/web/src/__tests__/pwaUpdate.test.tsx` 6 tests, `apps/backend/src/__tests__/v2Core.test.ts` — **135 Vitest tests total**: shared 24, backend 55, web 56) and updated `DESIGN.md` (§7.2, §7.6), `DECISIONS.md` (`ADR-V2-8`), `AGENTS.md` (Trigger #5 — Release notes & mandatory update workflow line), and `AI_PROJECT_HANDBOOK.md` (header `v2.1.0`, §3, §4.5, §5.3, §8.1–§8.2, §11, §15).

- **`2026-12-02` (`v2.0.0` → next release, PWA Auto-Update & Cache-Busting for Installed Mobile PWAs):**
  - Switched `VitePWA` (`apps/web/vite.config.ts`) to `registerType: 'prompt'`, `injectRegister: false`, and `workbox.cleanupOutdatedCaches: true`, and added `vite-plugin-pwa/client` types (`apps/web/src/vite-env.d.ts`) + `stub-virtual-pwa-register` (`apps/web/vitest.config.ts`).
  - Strengthened static PWA headers in `apps/backend/src/app.ts` (`Cache-Control: no-store, no-cache, must-revalidate, max-age=0` on `sw.js`, `registerSW.js`, `manifest.webmanifest`, `index.html`, and `*` SPA fallback while keeping `/assets` `immutable` for `1y`).
  - Added `apps/web/src/hooks/usePwaUpdate.ts` (wired into `AppShell.tsx`): checks `registration.update()` on mount, `visibilitychange` (`visible`), `focus`, `online`, and 15m interval; compares `/api/health` (`no-store`) `version` vs `APP_VERSION` (30s throttle) with `/workbox-precache/i`-only cache purge fallback (preserving `HttpOnly` cookies & `localStorage`); guards against reload loops via `sessionStorage` (`meridian:pwaReloadAttempt`, `meridian:pwaUpdatedTo`); auto-applies on open/resume (10s window, no focused input) and shows `"New version v<version> available"` / `"Update Now"` or `"Updated to v<version>"` snackbars via `showSnackbar`.
  - Added `apps/web/src/__tests__/pwaUpdate.test.tsx` (5 tests; **130 Vitest tests total**: shared 20, backend 55, web 55) and updated `AI_PROJECT_HANDBOOK.md` (§4.1, §5.3, §10, §11, §15).

- **`2026-12-02` (`v2.0.0` → next release, 100% Pill-First UI Uniformity, Full-Stack Theme/A11y Persistence & Architecture Docs):**
  - Enhanced canonical Pill-First primitives (`apps/web/src/design-system/` & `apps/web/src/components/glass/`): added `variant?: 'card' | 'inline'` to `AppPillSwitch`, added `active?: boolean` (`aria-pressed`) + `activeTone?: 'accent' | 'gain' | 'loss' | 'warn'` to `AppPillButton` / `GlassButton`, verified compact `size="sm"` icon+label 2-way toggles in `AppPillSegmentedControl`, and expanded `apps/web/src/__tests__/designSystem.test.tsx` (10 tests).
  - Migrated every remaining hand-rolled toggle, segmented control, and pill toggle button across `HistoricalChart`, `PositionCalculator`, `FundPortfolioChart`, `NewsFeed`, `NewsCard`, `NewsPage`, `MarketOverviewPage`, `StockDetailPage`, `SettingsPage`, and `UnlockPage` onto canonical primitives (zero raw `<input type="checkbox|radio">`, zero hand-rolled `<button aria-pressed>`, zero custom segmented toggle `<div>`s), updating `charts.test.tsx` and `core.test.tsx` for upgraded `radiogroup`/`radio` semantics.
  - Completed end-to-end persistence for all 5 Pill-First theme & accessibility settings (`theme` incl. `'oled'`, `contrastLevel`, `colorblindPalette`, `density`, `reducedMotionOverride`): added shared types & defaults in `packages/shared/src/types/user.ts` & `index.ts` (deprecating `glassQuality` with `'reduced'` default), expanded `settingsPatchSchema` in `apps/backend/src/routes/owner.ts`, added non-destructive SQLite `app_settings` columns/migrations in `apps/backend/src/storage/sqlite.ts`, updated `apps/web/src/hooks/useTheme.ts` for native bidirectional `GET/PUT /api/settings` sync (removing legacy `oled` → `twilight` downgrade and clearing all 5 local keys on logout), and scrubbed remaining Liquid Glass comments in `chartRenderer.ts` / `geminiTriage.ts`.
  - Updated documentation for future AI sessions: added **§5 Universal Control Selection Matrix & Component API Reference** and **§7 Full-Stack UI ↔ Backend & API Integration Map** to [`DESIGN.md`](./DESIGN.md); marked `ADR-V2-6` as superseded and added **`ADR-V2-7`** in [`DECISIONS.md`](./DECISIONS.md); synced [`AI_PROJECT_HANDBOOK.md`](./AI_PROJECT_HANDBOOK.md) (`v2.0.0`, §5, §6, §11 **125 Vitest tests**, §13 removed resolved Phase 6 item #1, §15). Checked `AGENTS.md` against all 6 update triggers — no changes needed.

- **`2026-12-01` (`v1.0.0` → next release, Repo cleanup, privacy scrub, unused dep/file removal & login/auth hardening):**
  - Removed temporary/generated clutter (`prompt.md`, `debug.log`, `apps/web/debug.log`, `test-results/`, `apps/web/test-results/`, `apps/web/playwright-report/`) and superseded docs (`PROJECT_PROMPT.md`, `PROJECT_PROMPT_V2.md`, `DESIGN_GUIDE.md`).
  - Removed unused `AppPillChip.tsx`, `AppPillInput.tsx`, and `AppPillSelect.tsx` primitives (plus exports/tests in `apps/web/src/design-system/index.ts` and `designSystem.test.tsx`), removed unused `@base-ui/react` from `apps/web/package.json` + regenerated `package-lock.json`, and updated `DESIGN.md`, `README.md`, `AGENTS.md`, and `package.json` description to Pill-First wording.
  - Scrubbed personal/private paths, IPs, usernames, repo slugs, SSH key names, and HTTP-response `.env`/`DISCORD_BOT_TOKEN` mentions across tracked docs, ops, backend responses, UI, and tests (moving real local/server reference details into gitignored `LOCAL_SERVER_INFO.md` linked from §9 and §12), and updated `scripts/lint-ui-tokens.mjs` to invoke `stylelint.mjs` directly via `process.execPath` (eliminating Node `DEP0190`).
  - Hardened backend & frontend auth/access gates: rejected revoked/expired session cookies on LAN instead of falling back to `DEFAULT_USER_ID`, blocked passwordless login for stale `role = 'admin'` rows, disconnected active WS/SSE streams via `disconnectUser()` on logout/force-logout/suspend/delete, added self force-logout guard (`400 CANNOT_MODIFY_SELF`), normalized trailing slashes on `/api/unlock*`, fixed `parseErrorResponse()` single body read, kept `AccessStatusPage` mounted during Check Status (`silent` refresh), guarded double-submits + empty admin key, cleared `meridian:theme`/`meridian:primaryCurrency` and reset `/` path on logout, added SSE `{ withCredentials: true }`, and added backend/frontend regression tests (**123 Vitest tests passing**: `@meridian/shared` 20, `@meridian/backend` 55, `@meridian/web` 48; `npm run smoke` + `npm run test:e2e` green).

- **`2026-12-01` (`v1.0.0` → next release, Pill-First Financial Workstation UI & Plain-English Overhaul Phases 0–5):**
  - Implemented W3C DTCG 2025.10 token architecture (`tokens/*.tokens.json` → `scripts/build-tokens.mjs` → `apps/web/src/styles/tokens.generated.css` & `apps/web/src/design-system/tokens.ts`) plus dual WCAG 2.2 AA / APCA Lc verification (`scripts/check-contrast.mjs`).
  - Built canonical Pill-First design-system primitives (`apps/web/src/design-system/*`: `AppPillButton`, `AppPillChip`, `AppStatusBadge`, `AppPillSwitch`, `AppPillSegmentedControl`, `AppPillTabs`, `AppPillInput`, `AppPillSelect`, `AppFloatingToolbar`, `FlatDataCard`, `AppSheet`, `AppSnackbarHost`/`useSnackbar` 6s Undo, `EmptyState`, `InlineError`) and updated `apps/web/src/components/glass/*` as thin compatibility wrappers enforcing the Two-Layer Elevation Boundary (`[data-layer="content"]` 100% opaque zero-blur vs `.control-toolbar-surface` navigation docks with opaque fallbacks).
  - Added theme & accessibility modes in `apps/web/src/hooks/useTheme.ts`, `apps/web/index.html`, `tokens.css`, and `SettingsPage.tsx`: `OLED Black` (`oled`), `High Contrast` (`data-contrast="high"`), `Colorblind-Safe (Blue/Orange)` (`data-palette="blue_orange"`), `Spacing Density` (`compact | comfortable | spacious`), two-tone `:focus-visible`, `@media (forced-colors: active)`, `.coarse-hit-target` (`>=48px` coarse touch), `>=16px` mobile inputs, `▲`/`▼` directional cues, `US$`/`CA$` explicit dual pricing, and beginner-friendly plain-English labels across pages.
  - Added automated UI/visual quality gates (`scripts/lint-ui-tokens.mjs` via `npm run lint:ui`, `stylelint.config.mjs`, `scripts/run-e2e.mjs` + `apps/web/e2e/audit.spec.ts` via `npm run test:e2e`, and CI `ci` token/lint checks + `visual-e2e` artifact job in `.github/workflows/ci.yml`) and `apps/web/src/__tests__/designSystem.test.tsx` (11 tests; **121 Vitest tests total** across `@meridian/shared` 20, `@meridian/backend` 52, `@meridian/web` 49).
  - Created [`DESIGN.md`](./DESIGN.md), updated `AGENTS.md` (Triggers #1 & #2 — Two-Layer Pill UI invariant & `npm run lint:ui` / `npm run test:e2e` in Definition of Done, 33 lines), and synced `AI_PROJECT_HANDBOOK.md` (header `v1.0.0`, §0, §2, §5, §7.2, §8.2, §10, §11, §13 with deferred Phase 6 follow-ups, §15).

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
  - Created root `AGENTS.md` pointing agents to `AI_PROJECT_HANDBOOK.md` and prepended stale-doc warning banners to `README.md` and legacy docs.
- **`2026-11-28` (`v0.2.2`):**
  - Updated `apps/backend/src/app.ts`: allowed RFC-1918 private LAN IPs (`10.x.x.x`, `192.168.x.x`, `172.16-31.x.x`) and `.local`/`.lan`/`.home` origins in `isOriginAllowed()`, and disabled `hsts` and `crossOriginOpenerPolicy` in `helmet()` so mobile browsers accessing `http://<server-lan-ip>:4100` over home LAN are never forced onto HTTPS or blocked by CORS on `PUT`/`POST` mutations.
  - Hardened `.github/workflows/ci.yml` and `scripts/auto-version.mjs` against rapid back-to-back pushes: release job now verifies `HEAD == origin/<branch>` before committing and pushes branch commit BEFORE creating/pushing the git tag (preventing orphaned tags on non-fast-forward rejections); `auto-version.mjs` excludes `*.md` docs from code diff line counts and always bumps strictly above the highest existing `v*` tag.
- **`2026-11-28` (`v0.2.1`):**
  - Deleted entire `apps/web/src/engine/liquidGlass/` (11 files) and converted all UI tokens, primitives (`components/glass/*`), charts (`HistoricalChart.tsx`), and all 8 pages to a fast, flat 2D pill-shaped UI with zero `backdrop-filter`, zero JS springs, and zero sliding droplets.
  - Fixed `SettingsPage.tsx` duplicate state & double-PUT races, memoized `useTheme.ts` with minimal `PUT /api/settings` patches, fixed `useOwnerSettings.ts` re-fetch loop, and fixed desktop top header spacing/overlap (`1024px–1440px`) + `gemini-quota-orb` sizing (`34px`).
  - Added automatic semantic versioning (`scripts/auto-version.mjs`, `packages/shared/src/version.ts`, `autoVersion.test.ts`), exposed `version`/`buildSha`/`releasedAt` on `/api/health` and `/api/server/health`, and added live version badge to `SettingsPage.tsx`.
  - Replaced local stubbed `discord.js` & `@resvg/resvg-js` packages with real npm packages (`discord.js@^14.28.1`, `@resvg/resvg-js@2.6.2`) and added Linux `npm/cli#4828` workaround in `.github/workflows/ci.yml` and `ops/deploy-ubuntu.sh`.
  - Provisioned `labserver` (`<server-user>@<server-lan-ip>:4422`): installed Node `v22.14.0` in `~/.local/node`, registered read-only GitHub deploy key, cloned to `~/meridian`, configured production `.env` (`HOST=0.0.0.0`, `PORT=4100`), installed & started GitHub Actions self-hosted runner (`v2.338.2`, `labserver-meridian`) + scoped `/etc/sudoers.d/meridian-deploy`, and verified first end-to-end CI → Auto-Version (`v0.2.1`) → Live Laptop Deploy.
  - Created this living `AI_PROJECT_HANDBOOK.md`.

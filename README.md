# Meridian — Live Stock, News Sentiment & AI Research Platform

Meridian is a full-stack financial research platform for tracking the **Top 100 U.S.-listed equities** plus the **S&P 500 (`^GSPC`)** benchmark across **Responsive Web (PWA)** and **Android (Capacitor 6)**.

> **Platform scope:** Web (PWA) and Android only. iOS targets, packages, and configurations are explicitly out of scope.
> **Disclaimer:** Market projections, sentiment analytics, and AI summaries are informational estimates only, not financial advice.

---

## Quick Test & Run

Start or verify the entire Meridian stack (auto-bootstraps `.env`, builds `@meridian/shared`, backfills 5-year 100-ticker SQLite history if needed, and runs live checks) in one command:

```powershell
# Windows PowerShell launcher (installs node_modules if missing and starts backend :4000 + web :5173)
.\start-meridian.ps1

# Start and open http://localhost:5173 in your browser automatically
.\start-meridian.ps1 -Open

# Run full end-to-end verification (typecheck, tests, web PWA build, 5Y DB check, live API + WS /ws probe)
.\start-meridian.ps1 -Smoke
```

Cross-platform npm scripts (Windows, macOS, and Linux):

```bash
# 1-command local launcher (supports -- --open and -- --no-backfill)
npm run quickstart

# 1-command full verification & live API/WebSocket smoke suite
npm run smoke
```

- **Web App:** `http://localhost:5173` (press `Ctrl+K` / `Cmd+K` for Command Palette)
- **Backend Health:** `http://localhost:4000/api/health`
- **Visual System Spec:** See [DESIGN_GUIDE.md](DESIGN_GUIDE.md) (**Obsidian Carbon** dark & **Financial Broadsheet** light specification).

---

## Core Capabilities

- **Live Dual-Currency Pricing (USD + CAD):** 60-second central scheduler refreshes share prices, daily changes, day high/low, and volume alongside live USD/CAD FX rates (Bank of Canada Valet API, Open ER, Yahoo FX) with tabular numerals, up/down tick animations, and explicit delayed/stale badges when upstream feeds fall back.
- **NYSE/NASDAQ Market Hours & Countdown:** Exact `America/New_York` session tracking (`Pre-Market`, `Market Open`, `After-Hours`, `Closed`) including U.S. market holidays, DST transitions, and local countdown timers.
- **5+ Year Historical Depth & Precision SVG Charts:** Backfilled daily OHLCV bars (`>= 1,250` trading days per symbol) supporting `1D`, `5D`, `1M`, `6M`, `YTD`, `1Y`, `5Y`, and `MAX` ranges, line and candlestick modes, volume bars, `SMA 50` / `SMA 200` overlays, peak-to-trough drawdown shading, normalized multi-ticker + `^GSPC` compare mode, and range metrics (`Total Return %`, `CAGR`, `Max Drawdown`, `Annualized Volatility`).
- **Multi-Source News & Event-Reaction Sentiment:** 60-second aggregation across CNBC, Yahoo Finance, MarketWatch, SEC EDGAR 8-K Atom, GlobeNewswire RSS, Finnhub, and Marketaux (headlines, snippets, and canonical source links only). Includes entity ticker tagging, story deduplication (`Reported by N sources`), sticky `"N new stories"` feed banner, and combined news + social (Reddit/StockTwits) sentiment gauge, timeline, and pre/post event reaction tracking.
- **Short-Term Trajectory & Long-Term Projections:** Short-term news/momentum confidence cone with clickable news catalyst markers, alongside 3M/6M/12M P10/P50/P90 Monte Carlo GBM cones plotted directly against Wall Street 12-month analyst targets and recent rating changes.
- **Smart Money Tracking:**
  - **Institutional Filings:** SEC Form 13F-HR, 13D, and 13G holdings and quarter-over-quarter changes across 12 marquee funds (with mandatory 45-day post-quarter-end lag notice) plus dedicated fund portfolio pages.
  - **Insider & Congressional Trades:** SEC Form 4 insider buys/sells with cluster-buy detection and U.S. House/Senate STOCK Act disclosures.
  - **Investor News Stream:** Dedicated stream for activist stakes, fund letters, and notable investor commentary.
- **Context-Aware Gemini AI Research Assistant:** Server-side `@google/genai` streaming SSE chatbot supporting Flash (`gemini-2.5-flash`) and Pro deep-analysis (`gemini-2.5-pro`) tiers, live `ScreenContextSnapshot` injection (`Viewing: NVDA · 5Y chart · ...`), 10 on-demand function-calling tools, optional Google Search grounding, tappable in-app citation links, stop-generation, and regeneration.
- **Watchlist, Alerts, Search & Themes:** Drag-and-drop reorderable watchlist with sparklines, 7 alert rule types with Web Push (VAPID) + Android FCM dispatch, `Ctrl/Cmd + K` command palette across tickers/funds/politicians, sector treemap heatmap, earnings calendar, guest (`X-Client-Id`) + optional account sync, and 3-way `System / Dark / Light` themes.

---

## Architecture & Workspace Layout

```text
meridian/
├── packages/shared/       # @meridian/shared — TypeScript contracts, React prop types,
│                          #   Top 100 + ^GSPC tickers.json, 12 13F funds.json, financial math & marketHours
├── apps/backend/          # @meridian/backend — Express REST API, WebSocket (/ws) + SSE (/api/stream),
│                          #   node:sqlite / Postgres+TimescaleDB storage, Redis/memory cache, schedulers, Gemini AI
├── apps/web/              # @meridian/web — React 18 + Vite 6 + Tailwind CSS + VitePWA + SVG financial charts
├── apps/android/          # @meridian/android — Capacitor 6 Android native shell (Android only; no iOS)
├── scripts/               # Zero-dependency Node ESM quickstart & E2E smoke test runners
├── start-meridian.ps1     # Windows 1-command launcher (-Open, -Smoke)
├── DESIGN_GUIDE.md        # Obsidian Carbon & Financial Broadsheet design system specification
├── docker-compose.yml     # Optional production stack (TimescaleDB + Redis + backend + web)
├── .github/workflows/ci.yml # Node typecheck/build/test CI + Java 17 Android debug APK CI
├── .env.example           # Documented environment configuration template
└── DECISIONS.md           # Architectural, data compliance, and UI/UX design decisions
```

---

## Prerequisites

- **Node.js `>= 22.0.0`** and **npm `>= 10.0.0`** (developed and verified on **Node v26.13.1** and **npm 12.2.2**). Uses Node's built-in `node:sqlite` (`DatabaseSync`) with zero native C++ addons.
- **Optional (Production DB/Cache):** Docker + Docker Compose for **PostgreSQL + TimescaleDB (`pg16`)** and **Redis 7**.
- **Optional (Local Android APK/AAB Builds):** **JDK 17** and **Android Studio / Android SDK** (`ANDROID_HOME`). Automated Android CI builds run via `.github/workflows/ci.yml`.

---

## Environment Variables

Copy `.env.example` to `.env` at the repository root. **All API keys stay strictly on the server** and are never bundled into web or Android client artifacts.

| Variable | Scope | Default / Notes |
|---|---|---|
| `PORT` | Server | `4000` — HTTP & WebSocket server port |
| `NODE_ENV` | Server | `development` (`development \| production \| test`) |
| `CORS_ORIGIN` | Server | `http://localhost:5173,http://localhost:4173,https://localhost,capacitor://localhost,http://localhost` |
| `DATABASE_URL` | Server | Optional PostgreSQL/TimescaleDB URI; falls back to `node:sqlite` when empty |
| `REDIS_URL` | Server | Optional Redis URI for shared cache & pub/sub; falls back to in-memory cache when empty |
| `SQLITE_PATH` | Server | `./data/meridian.db` — SQLite database path when `DATABASE_URL` is unset |
| `GEMINI_API_KEY` | Server | Google AI Studio Gemini API key for `/api/chat/stream` |
| `GEMINI_MODEL_FAST` | Server | `gemini-2.5-flash` — Default fast model |
| `GEMINI_MODEL_DEEP` | Server | `gemini-2.5-pro` — Deep analysis toggle model |
| `FINNHUB_API_KEY` | Server | Optional Finnhub key for quotes, news, and analyst targets |
| `POLYGON_API_KEY` | Server | Optional Polygon.io key for quotes and OHLCV history |
| `FMP_API_KEY` | Server | Optional Financial Modeling Prep key for analyst consensus & smart money |
| `TWELVE_DATA_API_KEY` | Server | Optional Twelve Data key |
| `MARKETAUX_API_KEY` | Server | Optional Marketaux financial news key |
| `QUIVER_API_KEY` | Server | Optional Quiver Quantitative key for congressional disclosures |
| `SEC_EDGAR_USER_AGENT` | Server | Required descriptive User-Agent per SEC EDGAR policy (e.g. `MeridianResearchPlatform/1.0 (contact@domain.com)`) |
| `VAPID_PUBLIC_KEY` | Server | Optional Web Push VAPID public key (`GET /api/user/push/vapid-key`) |
| `VAPID_PRIVATE_KEY` | Server | Optional Web Push VAPID private key |
| `VAPID_SUBJECT` | Server | `mailto:alerts@meridian-research.example` |
| `FCM_SERVER_KEY` | Server | Optional Firebase Cloud Messaging server key for Android push delivery |
| `JWT_SECRET` | Server | HMAC-SHA256 signing secret for optional user account auth |
| `VITE_API_BASE_URL` | Client | `http://localhost:4000` (Vite dev proxies `/api` and `/ws` automatically) |
| `VITE_WS_URL` | Client | `ws://localhost:4000/ws` |

---

## Quick Start (Local Development)

Meridian runs out of the box with zero external database or API keys (using `node:sqlite`, in-memory cache, public RSS/Bank of Canada/EDGAR feeds, and resilient delayed fallbacks when keys are absent):

```bash
# 1. Copy environment template (add GEMINI_API_KEY / provider keys if available)
cp .env.example .env

# 2. Install workspace dependencies
npm install

# 3. Build shared types, Top 100 universe, and financial math
npm run build -w @meridian/shared

# 4. Backfill >= 5 years of daily OHLCV history for all 100 equities + ^GSPC
npm run backfill

# 5. Start backend (:4000) and Vite web frontend (:5173) concurrently
npm run dev
```

Open **`http://localhost:5173`** in your browser. On startup, `apps/backend` also verifies 5-year history backfill and starts the 60-second central market/FX/news schedulers.

---

## Backend API Overview

| Prefix / Endpoint | Responsibility |
|---|---|
| `GET /api/health` | Storage (`sqlite`/`postgres`), cache (`memory`/`redis`), WS clients, market status |
| `GET /api/stream` · `WS /ws` | Live SSE and WebSocket push (`quote_update`, `fx_update`, `news_available`, `alert_triggered`, `market_status`, `heartbeat`) |
| `/api/market/*` | `GET /status`, `/fx`, `/tickers`, `/tickers/:symbol`, `/tickers/:symbol/history`, `/compare`, `/overview`, `/earnings` |
| `/api/news` · `/api/sentiment/:symbol` | `GET /news`, `/news/counts`, `/news/:id`, `/sentiment/:symbol` |
| `/api/projections/:symbol` | Short-term trajectory + catalyst pins, 3M/6M/12M P10/P50/P90 bands, Wall Street analyst consensus |
| `/api/smart-money/*` | `GET /tickers/:symbol`, `/funds`, `/funds/:fundId`, `/insiders`, `/congress`, `/alerts` |
| `/api/search?q=` | Global search across Top 100 tickers, 13F funds, and congressional politicians |
| `/api/user/*` | `GET /me`, `POST /register`, `POST /login`, `GET\|PUT /settings`, `GET\|PUT /watchlist`, `GET\|POST /alerts`, `DELETE /alerts/:id`, `POST /alerts/:id/read`, `POST /push/subscribe`, `GET /push/vapid-key` |
| `/api/chat/*` | `POST /stream` (rate-limited SSE with Gemini tool calling & grounding), `POST /suggestions` |

---

## Production Deployment (`docker-compose.yml`)

To run the full stack backed by **PostgreSQL + TimescaleDB** and **Redis**:

1. Create `.env` from `.env.example` with production `JWT_SECRET`, `GEMINI_API_KEY`, provider keys, and `CORS_ORIGIN`.
2. Start the stack:

```bash
docker compose up -d
```

- `postgres` (`timescale/timescaledb:latest-pg16`) automatically initializes `apps/backend/db/schema.postgres.sql` with TimescaleDB hypertables on `ohlcv_daily` and `quotes`.
- `redis` (`redis:7-alpine`) handles shared response caching and pub/sub across instances.
- Place an HTTPS reverse proxy (Caddy, Nginx, or cloud load balancer) in front of the web and backend services to terminate TLS (`https://` and `wss://`, required for Web Push service workers and production Android builds).

---

## Testing, Typechecking & Building

```bash
# Typecheck all workspaces
npm run typecheck

# Build shared library, backend, and web PWA
npm run build

# Run all workspace test suites (@meridian/shared, @meridian/backend, @meridian/web)
npm test
```

Individual workspace checks:

- `npm test -w @meridian/shared` — financial math, universe registry, and NYSE/NASDAQ market-hours tests
- `npm test -w @meridian/backend` — storage, adapters, news/sentiment, smart money, projections, AI chat, and route integration tests
- `npm test -w @meridian/web` — core UI, dual-currency, theme, charts, news/smart-money tables, and chat widget tests

---

## PWA & Android App (Capacitor 6)

### Progressive Web App (PWA)

`apps/web` uses `vite-plugin-pwa` (`apps/web/vite.config.ts`) to emit a Web App Manifest (`manifest.webmanifest`) and Workbox service worker (`dist/sw.js` with `/sw-push.js` push handler). Serving `apps/web/dist` over HTTPS (or `localhost` in dev/preview) enables browser/Android **"Install App"** support and offline cached read fallback.

### Android Build (`apps/android`)

Android packaging is configured in `apps/android/capacitor.config.ts` (`appId: com.meridian.research`, `appName: Meridian`, `webDir: ../web/dist`, `androidScheme: https`) with 5 Capacitor plugins (`@capacitor/app`, `@capacitor/haptics`, `@capacitor/network`, `@capacitor/push-notifications`, `@capacitor/status-bar`), `MainActivity.kt` (`enableEdgeToEdge()` with system-bar + IME inset padding), `Theme.Material3.DayNight.NoActionBar` DayNight themes, predictive back (`android:enableOnBackInvokedCallback="true"`), and `network_security_config.xml` (HTTPS-only externally; cleartext permitted strictly for `10.0.2.2`, `localhost`, and `127.0.0.1`).

1. **Sync built web assets into the native Android project:**

```bash
npm run android:sync
```

2. **Build a Debug APK** (requires JDK 17 + Android SDK / `ANDROID_HOME`; automated in `.github/workflows/ci.yml`):

```bash
cd apps/android/android
./gradlew assembleDebug
```

Debug APK output: `apps/android/android/app/build/outputs/apk/debug/app-debug.apk`.

3. **Build a Release App Bundle (AAB):**

```bash
cd apps/android/android
./gradlew bundleRelease
```

4. **Push Notifications (FCM) & Emulator Backend URL:**
   - For FCM push notifications, copy your Firebase `google-services.json` into `apps/android/android/app/google-services.json` (gitignored; see `apps/android/android/app/google-services.json.example`) and set `FCM_SERVER_KEY` in the backend `.env`. `apps/android/android/app/build.gradle` applies the Google Services plugin conditionally only when `google-services.json` is present.
   - When running in the Android Emulator against a local backend on your host machine, native Android defaults to `http://10.0.2.2:4000` (configurable inside Meridian **Settings → Backend Endpoint (Android / Custom)**, or via `VITE_API_BASE_URL` for physical devices over HTTPS).

See [apps/android/README.md](apps/android/README.md) for full Android Studio and Gradle details.

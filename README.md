> [!NOTE] Authoritative references: see [`AI_PROJECT_HANDBOOK.md`](./AI_PROJECT_HANDBOOK.md) for current architecture, auth, and operations, and [`DESIGN.md`](./DESIGN.md) for the Pill-First Flat 2D UI system. Production binds `0.0.0.0:4100` (local default `127.0.0.1:4100`).

# Meridian V2 — Personal Market Intelligence Server, Dynamic Critical-News Discord Sentinel & Pill-First Web App

Meridian V2 is a **$0/month, self-hosted personal market intelligence server, event-driven Critical-News Discord Sentinel, and installable Pill-First Web/Mobile PWA** engineered to run 24/7 on a **repurposed broken Ubuntu laptop (coexisting politely alongside sibling projects)** or Windows home server.

> **Disclaimer:** Market analytics, SEC filing summaries, and AI triage briefings are informational only and do not constitute financial or investment advice.

---

## Key V2 Highlights

1. **Focused Universe (Top 12 Bellwethers + Unlimited Custom US/TSX/ETF Tickers):**
   - Preloads the Top 12 mega-cap bellwethers (`NVDA`, `AAPL`, `MSFT`, `AMZN`, `GOOGL`, `META`, `TSLA`, `AVGO`, `BRK-B`, `JPM`, `LLY`, `AMD`) **plus** any custom ticker added on the fly via the Web UI or Discord `/watch add` — including **Canadian TSX stocks/ETFs** (`XEQT.TO`, `VFV.TO`, `SHOP.TO`, `RY.TO`) and **US ETFs** (`SPY`, `QQQ`).
   - Eliminates wasted polling on unused stocks, cutting Yahoo Finance request volume by **~75–85%** while delivering faster anomaly detection on the holdings you actually track.
2. **100% Real, $0 Free Data (Strict Zero-Fake-Data Policy):**
   - Zero fabricated news headlines, zero synthetic OHLCV chart bars, zero invented Wall Street analyst targets, zero fake social percentages, zero hardcoded FX fallbacks, and zero fabricated SEC/Congress trades.
   - Every response carries explicit `provenance: 'live' | 'cached' | 'unavailable'` and `asOf: ISOString`.
3. **Dynamic 3-Stage Critical News Funnel & Live AI Analysis Pulse → Two-Way Discord Bot:**
   - Catches breaking catalysts 24/7 — including **C-suite executive governance/conduct news** (e.g., *"Jensen Huang..."* mapped automatically to `NVDA` via `entity-graph.json`), **SEC Form 8-K material events** (Items `5.02`, `4.02`, `1.05`, `1.01`, `2.02`), **supply-chain shocks** (`TSMC`, `ASML`, `SK Hynix`, `Foxconn`), and **intraday price/volume anomalies** (`>= ±2.5%` in 15m or `>= 3.0x` relative volume).
   - Filters 95%+ of daily noise locally in `< 1ms` for `0` tokens (Stage 0 + Stage 1), then micro-batches high-signal candidates to the **Google Gemini API Free Tier** (`gemini-2.5-flash-lite` primary / `gemini-2.5-flash` fallback) protected by `GeminiQuotaGovernor` (daily `triage` & `anomaly_search` buckets, sliding `GEMINI_MAX_RPM`, Pacific-Time midnight reset, and 15s per-call timeouts).
   - **Live AI Analysis Pulse:** When viewing the News Radar live, newly arrived stories appear immediately with a **circular orbital spinner** (`triage_pending`) that smoothly resolves into scored intelligence capsules (**Severity**, **Impact**, **Relevancy %**, **Surprise Factor**, **Time Horizon**, **Corroboration**, **Matched Entity**) the instant Gemini finishes (`triage_complete`).
4. **Local SQLite Waitlist Auth, Admin Portal & Polite Ubuntu Coexistence:**
   - Single Node.js 22+ process (`node apps/backend/dist/index.js`) bound to `0.0.0.0:4100` in production (local default `127.0.0.1:4100`) serving the REST API, WebSocket hub, built PWA bundle (`apps/web/dist`), adaptive pollers, and Discord bot under `250 MB` RAM.
   - Single-file `node:sqlite` WAL database (`./data/meridian.db`) with username-only waitlist accounts (`users`, `user_sessions`, `activity_logs`), env-configured `ADMIN_USERNAME`/`ADMIN_SECRET` admin portal (`/settings?tab=admin`), DB-backed `HttpOnly` sessions, per-user `user_id` scoping (`DEFAULT_USER_ID = 'default'` LAN/Discord/smoke fallback), and a remote-only `SERVER_ACCESS_TOKEN` gate for Tailscale Funnel (bypassed on direct RFC-1918 LAN & loopback; zero regular-user passwords, JWTs, Postgres, Redis, or Docker Compose) plus atomic nightly `VACUUM INTO` rolling 7-day hot backups (`./data/backups/`).
   - First-class `ops/meridian.service` (`systemd`) enforcing `MemoryMax=350M`, `CPUQuota=40%`, `Nice=10`, and `NODE_OPTIONS=--max-old-space-size=256` alongside a root-owned `/usr/local/libexec/meridian/` host-helper allowlist so Meridian never starves or disrupts sibling services on the laptop.
   - Private **Tailscale Serve** (`tailscale serve --bg --https=8443 http://127.0.0.1:4100`) or opt-in gated **Tailscale Funnel** provides zero-port-forwarding mobile Home-Screen PWA access.
5. **7 WCAG Themes, Global Concentric UX System & Translucent Pill Navigation:**
   - Built on a W3C DTCG token pipeline (`tokens/*.tokens.json`), concentric radius/surface helpers (`ux.ts`, `<SurfaceTile>`), separated compositor motion primitives (`PresenceSurface`, `SlidingPillTrack`, `RouteTransition`), and a Customizable Homepage (`<AppCustomizationSheet>`): 100% opaque 2-layer Flat 2D content paired with a translucent `blur(18px)` (`0.50` alpha) floating navigation dock where inactive mobile tabs collapse cleanly to icons and the active pill smoothly expands and slides.
   - Full specification: [DESIGN.md](DESIGN.md) · Architectural decisions: [DECISIONS.md](DECISIONS.md).

---

## Single-Process Home-Server Architecture

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                REPURPOSED BROKEN LAPTOP (Ubuntu or Windows)             │
│                Single Process: node apps/backend/dist/index.js          │
│                Port: 4100 | RAM: ~120–240 MB | CPUQuota: 40%            │
│                                                                         │
│  ┌─────────────────────┐  ┌─────────────────────┐  ┌─────────────────┐  │
│  │ Express 4 + Static  │  │ Event-Driven Engine │  │ Discord.js Bot  │  │
│  │ • /api/* REST       │  │ • 3-Regime Poller   │  │ • Rich Alerts   │  │
│  │ • /ws Live Events   │  │ • Conditional RSS   │  │ • Action Buttons│  │
│  │ • apps/web/dist PWA │  │ • SEC 8-K / Form 4  │  │ • Slash Cmds    │  │
│  │ • Local Auth + Gate │  │ • Anomaly Detector  │  │ • Watchdog Ping │  │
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
                ▼ (Zero Port-Forwarding; LAN / Tailscale) ▼ (Outbound HTTPS/WSS)
   ┌─────────────────────────┐              ┌─────────────────────────────┐
   │ Phone Home-Screen PWA   │              │ Discord Gateway + $0 Feeds  │
   │ via Tailscale Serve     │              │ • Gemini API Free Tier      │
   │ https://<host>.ts.net   │              │ • Yahoo v8 / BoC / SEC EDGAR│
   │        :8443            │              │ • Google News & Wire RSS    │
   └─────────────────────────┘              └─────────────────────────────┘
```

### Monorepo Layout

```text
meridian/
├── packages/shared/       # @meridian/shared — V2 contracts, TOP_12_BELLWETHERS, entity-graph.json,
│                          #   macro-symbols.json, macro-calendar.json, portfolio P&L & anomaly math
├── apps/backend/          # @meridian/backend — Single-process Express + WS + static PWA server,
│                          #   node:sqlite WAL storage, waitlist auth/admin, 3-stage AI triage, Discord bot
├── apps/web/              # @meridian/web — React 18 + Vite 6 + Pill-First Design System (`features/`),
│                          #   BubbleMarketMap, GlassPillDock, GlassOrb, Catalyst HistoricalChart
├── ops/
│   ├── meridian.service         # Ubuntu systemd unit (MemoryMax=350M, CPUQuota=40%, Nice=10)
│   ├── deploy-ubuntu.sh         # Idempotent Ubuntu build (`npm ci`), hot backup & systemd deploy script
│   ├── meridian-host-helper.*   # Root-owned allowlisted host telemetry/fan/service helper (`/usr/local/libexec/meridian/`)
│   ├── meridian-install-unit.sh # Validated unit installer wrapper (`/usr/local/sbin/meridian-install-unit`)
│   ├── ecosystem.config.cjs     # Optional PM2 single-process config (max_memory_restart: 300M)
│   └── install-windows-task.ps1 # Windows Task Scheduler 24/7 startup/logon installer
├── scripts/
│   ├── quickstart.mjs           # V2 workspace bootstrap, readiness checker (--check) & launcher
│   ├── lint-ui-tokens.mjs       # Two-Layer Pill UI, token, Stylelint & contrast fitness gate (`lint:ui`)
│   ├── lint-arch.mjs            # Mechanical backend/shared/web architecture & secret gate (`lint:arch`)
│   └── smoke.mjs                # End-to-end zero-fake-data, build, single-port PWA & API/WS verification
├── start-meridian.ps1     # Windows launcher (-Mode prod [default], -Mode dev, -BackfillForce, -Smoke)
├── DESIGN.md              # Pill-First Financial Workstation Design System
└── DECISIONS.md           # V1 archived context + V2 Architectural Decision Records (ADR-V2-1..9)
```

---

## 100% Real, $0/Month Data & Intelligence Feeds

| Subsystem | $0 Free Upstream Source | Polling & Quota Strategy |
|---|---|---|
| **Live Equity & ETF Quotes (US & TSX)** | Yahoo Finance v8 Chart JSON (`query1.finance.yahoo.com`) + optional free Finnhub WebSocket | Focused Universe (Top 12 + Watchlist/Portfolio): `30–45s` market hours, `2–3m` pre/after, **paused** overnight/weekends |
| **5-Year Historical OHLCV & Earnings Dates** | Yahoo Finance v8 Daily Bars & Calendar Events | Verified `data_source = 'yahoo'`; auto-purges legacy synthetic rows via `--force` backfill |
| **Global Macro Pulse Strip** | Yahoo Finance (`^GSPC`, `^IXIC`, `^DJI`, `^GSPTSE`, `^TNX`, `^VIX`, `GC=F`, `CL=F`, `DX-Y.NYB`, `BTC-USD`) | Streamed over `/api/macro` and WebSocket `macro` frames |
| **Live USD/CAD Exchange Rate** | Bank of Canada Valet API (`FXUSDCAD`) → Open ER-API → Yahoo `USDCAD=X` | Every `15m` market hours, `30m` extended, `4h` overnight (nullable `unavailable` when all feeds fail; never hardcoded) |
| **Executive & Company Breaking News** | Dynamic Per-Ticker & Per-Executive **Google News RSS** + **Yahoo Per-Ticker RSS** (`entity-graph.json`) | Every `30–45s` market hours (`3m` weekends) with HTTP `ETag`/`If-Modified-Since` (`304 Not Modified`) |
| **Financial Newswires & Social Sentiment** | 7+ RSS feeds (CNBC Breaking/Markets, Yahoo Finance, MarketWatch, GlobeNewswire, PR Newswire, SEC 8-K Atom) + StockTwits & Reddit social sentiment | Every `90s` market hours (`10m` overnight) with conditional GET caching |
| **SEC Form 8-K Material Events** | SEC EDGAR Atom Feed + Item Code Decoder (`5.02`, `4.02`, `1.05`, `1.01`, `2.02`, `8.01`) | Every `30–45s` (`<= 8 req/s` token-bucket rate limiter + mandatory `SEC_EDGAR_USER_AGENT`) |
| **SEC Form 4 Insiders & 13F Funds** | SEC EDGAR `data.sec.gov` XML (`Form 4` & `13F-HR`) | Form 4 every `15m` for tracked universe; 13F fetched **lazily on-demand** and cached 24h in SQLite |
| **Macro Economic Calendar** | Official 2026–2027 FOMC, US CPI, Non-Farm Payrolls, and Bank of Canada schedule (`macro-calendar.json`) | Merged with live Yahoo earnings dates into `/api/calendar` Countdown Orbs |
| **AI Critical Triage & Catalyst Explainers** | Google Gemini API Free Tier (`gemini-2.5-flash-lite` primary triage + `gemini-2.5-flash` fallback & Search Grounding for anomaly/`/why`) | Micro-batched (~15–40 calls/day); governed by SQLite `GeminiQuotaGovernor` (`triage` & `anomaly_search` buckets, midnight PT reset, 15s timeouts) |

---

## Quick Start & Command Reference

### Prerequisites

- **Node.js `>= 22.0.0`** and **npm `>= 10.0.0`** (uses built-in `node:sqlite` `DatabaseSync` — zero C++ build tools or Docker required).

### Core npm Scripts

```bash
# 1. Copy environment template and configure GEMINI_API_KEY / DISCORD_BOT_TOKEN
cp .env.example .env

# 2. Install workspace dependencies
npm install

# 3. Validate V2 environment & SQLite readiness (non-interactive dry-run, exits 0)
node scripts/quickstart.mjs --check

# 4. Build all workspaces (@meridian/shared -> @meridian/backend -> @meridian/web)
npm run build

# 5. Force real 5-year Yahoo Finance OHLCV backfill (purges any legacy synthetic bars)
npm run backfill:force

# 6. Start single-process production server on http://127.0.0.1:4100
#    (serves REST API + WebSocket /ws + built PWA + Discord Sentinel Bot)
npm run start:server

# 7. Run hot-reloading development mode (backend + Vite dev server)
npm run dev

# 8. Trigger an atomic live SQLite hot backup (VACUUM INTO ./data/backups/)
npm run backup:db

# 9. Run full typecheck, UI & architecture lint gates, tests, and E2E smoke verification
npm run typecheck
npm run lint:ui
npm run lint:arch
npm test
npm run smoke
```

### Windows PowerShell Launchers

```powershell
# Default: build if missing and start single-process production server on http://127.0.0.1:4100
.\start-meridian.ps1

# Force 5Y real Yahoo backfill, start production server, and open http://127.0.0.1:4100
.\start-meridian.ps1 -Mode prod -BackfillForce -Open

# Run in hot-reload development mode (http://localhost:5173)
.\start-meridian.ps1 -Mode dev -Open

# Run the end-to-end smoke suite
.\start-meridian.ps1 -Smoke

# Register Meridian V2 as a 24/7 Windows Scheduled Task at user logon
.\ops\install-windows-task.ps1 -Build -StartNow
```

---

## Environment Configuration (`.env`)

Copy `.env.example` to `.env`. All secrets remain strictly on the server and are never bundled into browser assets.

| Variable | Default | Description |
|---|---|---|
| `NODE_ENV` | `production` | `production` enables single-port static PWA serving and production optimizations |
| `HOST` | `127.0.0.1` | Local loopback default (`0.0.0.0` in `labserver` production `.env` for LAN + Tailscale access) |
| `PORT` | `4100` | Single HTTP + WebSocket port (avoids `3000`/`4000`/`8080` conflicts on Ubuntu) |
| `SQLITE_PATH` | `./data/meridian.db` | Single-file `node:sqlite` WAL database path |
| `SERVE_STATIC_WEB` | `true` | Serve built `apps/web/dist` PWA directly from Express on `:4100` |
| `PUBLIC_BASE_URL` | *(empty)* | Your Tailscale HTTPS URL (e.g. `https://ubuntu-laptop.your-tailnet.ts.net:8443`) for CORS pinning & Discord deep links |
| `GEMINI_API_KEY` | *(empty)* | Free key from [Google AI Studio](https://aistudio.google.com/apikey) |
| `GEMINI_TRIAGE_MODEL` | `gemini-2.5-flash-lite` | Primary model for Stage-2 micro-batched news triage |
| `GEMINI_DAILY_CAP_TRIAGE` | `400` | Daily Gemini request ceiling (resets at midnight `America/Los_Angeles` / Pacific Time) |
| `GEMINI_MAX_RPM` | `10` | Sliding 60-second requests-per-minute governor across all Gemini calls |
| `DISCORD_BOT_TOKEN` | *(empty)* | Discord Bot token from [Discord Developer Portal](https://discord.com/developers/applications) (optional; server runs cleanly if empty) |
| `DISCORD_GUILD_ID` | *(empty)* | Your personal Discord Server (Guild) ID for instant slash-command registration |
| `DISCORD_OWNER_USER_ID` | *(empty)* | Required Discord User ID authorizing slash commands/buttons (fail-closed) and `<@user>` mobile push mentions on `CRITICAL` alerts |
| `DISCORD_CHANNEL_CRITICAL` | *(empty)* | `#critical-alerts` channel ID (`CRITICAL` alerts with `@owner` mention) |
| `DISCORD_CHANNEL_WATCHLIST` | *(empty)* | `#watchlist-pulse` channel ID (`HIGH` severity watchlist/portfolio catalysts & calendar reminders) |
| `DISCORD_CHANNEL_FILINGS` | *(empty)* | `#sec-filings` channel ID (SEC Form 4 insider cluster buys & material 8-K filings) |
| `DISCORD_CHANNEL_HEALTH` | *(empty)* | `#server-health` channel ID (startup status & problem-only hardware/feed/quota watchdog) |
| `SEC_EDGAR_USER_AGENT` | `MeridianPersonalServer/2.0 (your-email@example.com)` | Mandatory descriptive User-Agent with contact email per SEC EDGAR fair-access policy |
| `FINNHUB_API_KEY` | *(empty)* | Optional $0 free-tier enhancer unlocking real-time 50-ticker US WebSocket ticks |
| `FMP_API_KEY` | *(empty)* | Optional $0 free-tier enhancer for analyst consensus on `GET /api/news/stock` (honestly `unavailable` when unset) |
| `SERVER_ACCESS_TOKEN` | *(empty)* | Remote-only passphrase gate (`HttpOnly` cookie) for Tailscale Funnel; bypassed automatically on direct RFC-1918 LAN & loopback |
| `ADMIN_USERNAME` / `ADMIN_SECRET` | *(empty)* | Env-configured admin account & timing-safe secret unlocking the Admin Portal (`/settings?tab=admin`, waitlist approval, logs, host health) |

---

## Free-Tier Setup Guides ($0.00/Month)

### 1. Google Gemini API Free Tier

1. Visit **[Google AI Studio](https://aistudio.google.com/apikey)** and sign in with your Google account.
2. Click **Create API Key** (stays on the free tier when not attached to a paid billing project).
3. Paste the key into `.env` as `GEMINI_API_KEY=...`.
4. Meridian's `GeminiQuotaGovernor` automatically tracks all Gemini requests (`triage` & `anomaly_search` buckets, including ticker disambiguation and fallback calls) in SQLite (`gemini_quota_usage`), paces calls to `GEMINI_MAX_RPM=10`, enforces 15-second timeouts (`geminiTimeout.ts`), and resets daily counters at **midnight Pacific Time**.

### 2. Two-Way Discord Bot Sentinel

1. Go to the **[Discord Developer Portal](https://discord.com/developers/applications)** → **New Application** (e.g., `Meridian Sentinel`).
2. Open the **Bot** tab:
   - Click **Reset Token** and copy it into `.env` as `DISCORD_BOT_TOKEN=...`.
   - Under **Privileged Gateway Intents**, enable **Message Content Intent** (optional; slash commands and button interactions work via `Guilds` intent).
3. Open **OAuth2 → URL Generator**:
   - Check scopes: `bot` and `applications.commands`.
   - Check bot permissions: `View Channels`, `Send Messages`, `Create Public Threads`, `Send Messages in Threads`, `Embed Links`, `Attach Files`, `Read Message History`, `Use Slash Commands`.
   - Open the generated invite URL and add the bot to your personal Discord server.
4. In Discord (**User Settings → Advanced → Enable Developer Mode**):
   - Right-click your server icon → **Copy Server ID** → `DISCORD_GUILD_ID`.
   - Right-click your username → **Copy User ID** → `DISCORD_OWNER_USER_ID`.
   - Create 4 channels (`#critical-alerts`, `#watchlist-pulse`, `#sec-filings`, `#server-health`), right-click each → **Copy Channel ID**, and paste into `.env`. *(If you only configure `DISCORD_CHANNEL_CRITICAL`, all categories fall back cleanly to that channel.)*

#### Discord Slash Commands

| Command | Description |
|---|---|
| `/quote <symbol>` | Live USD + CAD price, day change, 52W range, relative volume, your portfolio P&L (if owned), and latest verified headline |
| `/why <symbol>` | Instant AI Catalyst Explainer combining cached quotes, SEC 8-K/Form 4 filings, triaged news, and Gemini Google Search Grounding |
| `/watch add <symbol>` | Dynamically validate & add any US/TSX/ETF ticker (`AMD`, `XEQT.TO`, `VFV.TO`, `SPY`), backfill 5Y history, and sync live to the Web UI |
| `/watch remove <symbol>` | Remove a symbol from your watchlist |
| `/watch list` | List all tracked watchlist tickers and their alert sensitivity (`siren` / `normal` / `silent`) |
| `/watch topic "<query>" [tickers]` | Add a custom executive, supply-chain, or macro watch topic (e.g., `/watch topic "TSMC Arizona" NVDA,AAPL`) |
| `/portfolio [summary\|add\|remove]` | View total portfolio value & Today's P&L in CAD and USD, or log/update a position straight from your phone |
| `/digest [hours]` | On-demand (never cron-spammed!) Gemini catch-up of the top `CRITICAL` and `HIGH` events over the last `N` hours (default `12h`) |
| `/mute <1h\|4h\|8h\|until_open\|unmute>` | Temporarily pause non-`CRITICAL` alerts |
| `/server` | Live Broken-Laptop telemetry: uptime, Node RAM RSS, SQLite size, last hot backup, feed freshness, and Gemini Free-Tier Quota bar |

#### Interactive Discord Alert Buttons

Every `CRITICAL` or `HIGH` alert embed includes four action buttons below the card:
- **`🔍 Deep Dive (Gemini)`** — Runs a Search-Grounded Gemini follow-up and replies in a thread with bull/bear thesis and key levels.
- **`📈 5D Chart`** — Attaches a crisp 5-day trajectory & SMA chart image rendered in `< 10ms` without headless Chrome.
- **`🔕 Mute Story 6h`** — Mutes follow-up syndications of the same `cluster_key` for 6 hours in `alert_cooldowns`.
- **`🚫 False Alarm (Train Filter)`** — Marks `user_feedback = 'false_alarm'` and adds the clickbait domain/title pattern to `noise_blocklist` so the Stage-0 filter permanently blocks similar noise.

---

## Ubuntu Broken-Laptop 24/7 Coexistence Guide

Meridian V2 is engineered to coexist politely on an Ubuntu laptop that is **already running another project**:

### 1. One-Command Deploy & `systemd` Supervision

```bash
# Make the deploy script executable (once)
chmod +x ops/deploy-ubuntu.sh

# Pull, run atomic SQLite hot backup (VACUUM INTO), build all workspaces,
# run --force 5Y real Yahoo backfill, and install/restart meridian.service:
./ops/deploy-ubuntu.sh --backfill
```

What `ops/meridian.service` enforces:
- **Loopback Isolation:** `HOST=127.0.0.1` and `PORT=4100` (avoids `3000`, `4000`, `5173`, `8080`).
- **Hard Kernel Resource Caps:** `MemoryHigh=300M`, `MemoryMax=350M`, `CPUQuota=40%`, `Nice=10`, `IOSchedulingClass=best-effort`, `OOMScoreAdjust=300`, and `NODE_OPTIONS=--max-old-space-size=256`.
- **Automatic Crash Recovery:** `Restart=on-failure`, `RestartSec=5`, structured logging via `journalctl -u meridian -f`.

Useful `systemd` commands:

```bash
sudo systemctl status meridian.service
journalctl -u meridian -f
sudo systemctl restart meridian.service
```

*(Optional PM2 Alternative: If you prefer PM2 over `systemd`, run `npm run build && pm2 start ops/ecosystem.config.cjs && pm2 save`.)*

---

## Broken-Laptop Lid-Closed Power & 60% Battery Charge Runbook

When running an old laptop with a broken screen closed 24/7 on AC power, apply these three Ubuntu hardware safeguards:

### 1. Keep Ubuntu Awake When the Lid Is Closed (`/etc/systemd/logind.conf`)

Edit `/etc/systemd/logind.conf`:

```ini
[Login]
HandleLidSwitch=ignore
HandleLidSwitchExternalPower=ignore
HandleLidSwitchDocked=ignore
```

Apply without rebooting:

```bash
sudo systemctl restart systemd-logind
```

### 2. Turn Off the Broken Screen Backlight (Saves 3–6W & Heat)

For headless console blanking after 60 seconds:

```bash
# Immediate console blanking
sudo setterm --blank 1 --powerdown 2 </dev/tty1 >/dev/tty1 2>/dev/null || true

# Or via DPMS on X11/Wayland
xset dpms force off 2>/dev/null || true
```

To make console blanking permanent across reboots, add `consoleblank=60` to `GRUB_CMDLINE_LINUX_DEFAULT` in `/etc/default/grub` and run `sudo update-grub`.

### 3. Cap Battery Charge at 60% (Prevents 24/7 AC Li-Ion Swelling)

Most ThinkPad, ASUS, Dell, Framework, and modern Linux kernels expose `charge_control_end_threshold` under `/sys/class/power_supply/BAT0` (or `BAT1`):

```bash
# Check if your laptop battery controller supports charge thresholds
ls /sys/class/power_supply/BAT*/charge_control_end_threshold

# Set upper charge limit to 60% immediately
echo 60 | sudo tee /sys/class/power_supply/BAT0/charge_control_end_threshold
```

To persist the 60% threshold across reboots, create `/etc/udev/rules.d/99-battery-threshold.rules`:

```udev
SUBSYSTEM=="power_supply", KERNEL=="BAT0", ATTR{charge_control_end_threshold}="60"
```

### 4. SQLite Flash/SSD Wear Protection & Automatic Nightly Backups

Meridian protects laptop SSD/eMMC longevity automatically:
- `node:sqlite` runs in `WAL` mode with `synchronous = NORMAL`, `temp_store = MEMORY`, and `cache_size = -16000` (~16 MB RAM cap).
- Quotes are only written when price/volume changes and are batched inside a single `BEGIN IMMEDIATE ... COMMIT` transaction per polling cycle.
- Every night at **03:15 AM ET**, Meridian checkpoints and truncates the WAL file (`PRAGMA wal_checkpoint(TRUNCATE)`), runs `PRAGMA optimize`, prunes expired noise rows, and writes an atomic hot backup to `./data/backups/meridian-YYYY-MM-DD.db` (`VACUUM INTO`), keeping the newest **7 daily backups**.

---

## Private Phone Home-Screen PWA via Tailscale Serve (`:8443`)

Install **[Tailscale](https://tailscale.com/)** (free private WireGuard mesh VPN) on both your Ubuntu laptop and your phone.

Because your laptop hosts another Ubuntu project that may already use port `:80` or `:443`, expose Meridian on a dedicated Tailscale HTTPS port (`:8443`):

```bash
# Proxy https://<laptop-name>.<tailnet>.ts.net:8443 -> http://127.0.0.1:4100 in the background
sudo tailscale serve --bg --https=8443 http://127.0.0.1:4100

# Verify active Tailscale Serve URL
tailscale serve status
```

1. Copy the printed `https://<laptop-name>.<tailnet>.ts.net:8443` URL into your `.env` as:
   ```dotenv
   PUBLIC_BASE_URL=https://<laptop-name>.<tailnet>.ts.net:8443
   ```
   and restart Meridian (`sudo systemctl restart meridian`). Every Discord alert embed will now include a one-tap **`Open in Meridian PWA →`** deep link.
2. On your phone (connected to Tailscale):
   - **iOS Safari:** Open `https://<laptop-name>.<tailnet>.ts.net:8443` → tap **Share** → **Add to Home Screen**.
   - **Android Chrome:** Open `https://<laptop-name>.<tailnet>.ts.net:8443` → tap the menu (or in-app prompt) → **Install App / Add to Home Screen**.
3. Because Tailscale provides a trusted Let's Encrypt TLS certificate and encrypts traffic end-to-end inside your personal tailnet, the PWA launches full-screen from your Home Screen with **zero exposed router ports** (and optional remote Tailscale Funnel adds the `SERVER_ACCESS_TOKEN` unlock gate + local SQLite waitlist auth).

---

## Verification & Testing

```bash
# Validate environment, Node >= 22, and SQLite readiness (dry-run)
node scripts/quickstart.mjs --check

# Build shared contracts & full workspace TypeScript check
npm run build -w @meridian/shared
npm run typecheck
npm run build

# UI design-system/contrast gate & mechanical architecture/secret fitness gate
npm run lint:ui
npm run lint:arch
node --test scripts/lint-arch.test.mjs

# Run all unit & integration tests (@meridian/shared, @meridian/backend, @meridian/web)
npm test

# End-to-end smoke verification (builds all workspaces, boots single-process server,
# verifies zero-fake-data compliance, static PWA delivery, REST endpoints & WebSocket)
npm run smoke

# Playwright visual & accessibility E2E audit
npm run test:e2e
```

# Meridian V2 Restructure Execution Blueprint

> **Status:** Awaiting User Approval (Zero application source code edited)
> **Base Commit:** `d569c13` (`master`, synced via `git fetch --all --prune && git pull --ff-only`)
> **Target Execution Branch:** `feat/meridian-v2-restructure` (to be branched from `d569c13` after approval)
> **Grounding Specs:**
> - `financial-news-verification-engine-2026-12.pdf` (Financial News Verification & Market-Impact Engine, Late-2026)
> - `consumer-finance-pwa-standards-2026-12.pdf` (Consumer Finance PWA Foundational Standards, AC-01..AC-22, ARCH-01..06)
> - Live Repository Inspection (`package.json`, `AGENTS.md`, `DESIGN.md`, `.agents/rules/backdrop-root-and-pill-motion.md`, `ops/meridian.service`, `ops/meridian-install-unit.sh`, `apps/backend/src/*`, `apps/web/src/*`, `packages/shared/src/*`, `scripts/lint-*.mjs`)

---

## 1. Executive Summary & Locked Decisions

### 1.1 Core Product Goal
Transform Meridian V2 from an overbuilt multi-widget terminal into a calm, fast, high-trust Wealthsimple-style consumer financial news verification and market-impact PWA answering three investor questions per story:
1. **Is this real?** Deterministic 1–10 cross-source verification score + explicit 4-tier non-P&L categorical badge (`Confirmed`, `Corroborated`, `Single Source`, `Unverified / Disputed`) + direct clickable primary source chips **above** every summary + tap-to-open Level-2 Nutrition Label audit breakdown.
2. **Why does it affect my US or Canadian (`.TO`) stocks/ETFs?** Cached 2-hop exposure graph (`FACTOR_DIRECT`, `SUPPLY_CHAIN` damped at `0.70`, `ETF_LOOKTHROUGH` including `XEQT.TO` and `VFV.TO`, and `FX_UNHEDGED`).
3. **Did the market already react?** Wire-anchored intraday timing state across US 23/5 sessions and TSX RTH with a 180-second Yahoo quote lag guard + calm monitoring framing (zero buy/sell/short advice or price targets).

### 1.2 Locked Answers to the 3 Architecture Forks
1. **Default ONNX Embedding Model:** `Xenova/bge-small-en-v1.5` (`dtype: 'q8'`, 384-dim, `pooling: 'cls'`, `normalize: true`, `tau_high = 0.86`, `tau_med = 0.81`, macro factor threshold `0.82`, ~1.0 GB peak RSS). Overridable via `MERIDIAN_EMBED_MODEL` env var if bilingual `onnx-community/embeddinggemma-2-ONNX` (`q4`) is ever needed later.
2. **Alert Delivery After Discord Removal:** In-app Alerts inbox + live WebSocket/SSE only for v1. Default alerts trigger strictly on `Confirmed` / `Corroborated` clusters affecting tracked holdings or explicit user price thresholds. Zero VAPID / Web Push prompts.
3. **Custom Theme Studio in Settings:** Keep Custom Theme Studio inside Appearance Settings alongside built-in palettes (`daylight`, `sand`, `twilight`, `midnight`, `emerald`, `obsidian`, `oled`, `system`, `custom`), retaining `meridian:customTheme` and `meridian:customThemeVars` in the `localStorage` migration allowlist.

### 1.3 Engineering Discipline & Hard Invariants
- **Tier 2 Cohesive Monolith:** Deep modules with narrow interfaces; zero shallow pass-through wrappers, DI containers, abstract factories, or single-implementation `Manager`/`Strategy` layers unless backed by a real runtime or test seam.
- **Boundary Validation & Hygiene:** Parse untrusted input once at boundaries with Zod 4; use discriminated unions over tangled boolean flags; zero empty `catch {}` blocks, silent error-swallowing fallbacks, `@ts-ignore`, or `eslint-disable`.
- **Single-Process Runtime & Storage:** Node.js 22+ TypeScript ESM + built-in `node:sqlite` (`DatabaseSync` WAL only). **No** Postgres, Redis, Kafka, Docker, `SQLTagStore` (CVE-2026-58041), or FTS5.
- **`$0/month` Budget & Zero Fake Data:** Free feeds + Gemini Free Tier only; never fabricate prices, OHLCV bars, quotes, news, or filings (`provenance: 'cached'` or `unavailable` / `—`).
- **`labserver` Coexistence & Chesterton's Fences:**
  - Raise systemd RAM cap from `350M` to **`2G`** (`MemoryMax=2G`, `MemoryHigh=1600M`, `NODE_OPTIONS=--max-old-space-size=768`, `ORT_DISABLE_TELEMETRY=1`) while preserving port `4100`, `CPUQuota=40%`, `Nice=10`, `NoNewPrivileges=true`, `PrivateTmp=true`, `ProtectSystem=full`, and Pi-hole/SSH/Samba/Docker coexistence.
  - Preserve embedded Admin Portal (`AdminPage`, `AdminServerHealthTab`, waitlist approvals, activity logs, atomic `VACUUM INTO` hot backups) and `/run/meridian-host/control.sock` root host-helper isolation (Dell BIOS fan, allowlisted systemd units, typed-confirmation power actions).
  - Preserve TCP-anchored direct-LAN owner access, W3C DTCG OKLCH tokens, Firefox Android zero-ancestor Backdrop-Root rule (`.agents/rules/backdrop-root-and-pill-motion.md`), and viewport-guarded Playwright E2E checks.
- **Explicit Out-of-Scope Boundary:** Discord integration, brokerage auto-sync/trade execution, React 19 upgrade, SharedWorker SSE multiplexer (NH-01), offline mutation outbox (NH-05), paid financial APIs, scraping SEDAR+.

---

## 2. Live Code vs. Docs Discrepancy Log

All claims in existing docs and prompt references were verified directly against live repository files at `d569c13`:

| # | Location | Doc / Expected Claim | Live Code Reality | Planned Resolution |
|---|----------|----------------------|-------------------|--------------------|
| D-01 | `apps/web/vite.config.ts` | Prompt listed `apps/web/src/vite.config.ts` | Vite config lives at `apps/web/vite.config.ts` | Edit `apps/web/vite.config.ts` in Phase 4 |
| D-02 | `AI_PROJECT_HANDBOOK.md:1-15` | Header states `v5.0.0` (2026-12-09) | Live `package.json` & git tag are `v5.1.0` (`021df07`) | Update handbook + §15 changelog in Phase 5 |
| D-03 | `ops/meridian-install-unit.sh:166` | Updating `ops/meridian.service` to `2G` assumed sufficient | Root validator explicitly rejects any unit without `MemoryMax=350M` (`die "Unit rejected: missing coexistence cap MemoryMax=350M."`) | Update `ops/meridian-install-unit.sh` to enforce `MemoryMax=2G` in Phase 1; document one-time `sudo install` refresh of `/usr/local/sbin/meridian-install-unit` on `labserver` before deploying |
| D-04 | `AGENTS.md:14` | Hard invariant specifies `MemoryMax=350M` | Must change to `MemoryMax=2G` for local ONNX embeddings | Update `AGENTS.md` (Trigger #1: hard invariant changed) in Phase 5 |
| D-05 | `apps/web/index.html:161-169` | AC-11 prohibits `black-translucent` + `100dvh` iOS standalone chin gap | Inline boot script dynamically sets `<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">` when `useBlackBars` is enabled | Pin `apple-mobile-web-app-status-bar-style` to `default` (never `black-translucent`) in Phase 4 |
| D-06 | `apps/web/vite.config.ts:49-96` | AC-20/21 require `/auth/` & file-ext denylist, `purgeOnQuotaError`, `LOGOUT` purge, `share_target` | Currently uses `generateSW` with `workbox.navigateFallbackDenylist: [/^\/api\//, /^\/ws\b/]`, no `purgeOnQuotaError`, no `share_target`, and no `LOGOUT` SW handler | Switch to `strategies: 'injectManifest'` (`srcDir: 'src'`, `filename: 'sw.ts'`) in Phase 4, add `share_target` to manifest, and configure `NavigationRoute` denylist + `purgeOnQuotaError: true` + `LOGOUT` cache purge inside `apps/web/src/sw.ts` (since `vite-plugin-pwa` ignores `workbox.*` under `injectManifest`) |
| D-07 | `apps/backend/src/app.ts:786` | ARCH-01 requires baseline Helmet CSP + conditional HSTS without breaking HTTP LAN | `helmet({ contentSecurityPolicy: false, hsts: false, crossOriginEmbedderPolicy: false })` disables both; `app.set('trust proxy', 'loopback')` is set at line 784 | Enable strict Helmet CSP with static `upgradeInsecureRequests: null` and `hsts: false`, plus per-request HTTPS middleware (`req.secure \|\| req.headers['x-forwarded-proto'] === 'https'`) appending `upgrade-insecure-requests` & `Strict-Transport-Security` only on production HTTPS traffic in Phase 1 |
| D-08 | `apps/backend/src/storage/sqlite.ts:387,640-780` | AC-01/02/05 require FK read-back assert, PRECIS canonical username, `ON DELETE CASCADE`, session `public_id` | Sets `PRAGMA foreign_keys = ON` without asserting `=== 1`; `users.username` uses ASCII `COLLATE NOCASE`; user-owned tables lack `REFERENCES users(id) ON DELETE CASCADE`; `DEFAULT_USER_ID = 'default'` is seeded without a `users` row; confirmed zero `INSERT OR REPLACE` / `REPLACE INTO` statements | Add boot FK assert in Phase 1; run Migration v4 (11 engine tables) in Phase 2 and safe 12-step Migration v5 (Account/Session/FK cascades + Discord drops, seeding `'default'` row cleanly) in Phase 3 |
| D-09 | `apps/backend/src/routes/auth.ts` & `realtime/hub.ts` | AC-04/06 require `204` + `Clear-Site-Data` + session-scoped WS/SSE disconnect | `POST /api/auth/logout` returns `200` JSON and disconnects entire user rather than single session; WS hub lacks `sessionId` map, `Origin` check on upgrade, `maxPayload <= 64KB`, `perMessageDeflate: false`, and 30m revalidation | Harden `hub.ts` and `auth.ts` in Phase 3 |
| D-10 | `apps/backend/src/adapters/fx/index.ts` | Yahoo `USDCAD=X` primary intraday FX | Current order is `[BankOfCanadaFxProvider, OpenErFxProvider, YahooFxProvider]` | Reorder to `[YahooFxProvider, BankOfCanadaFxProvider, OpenErFxProvider]` in Phase 1 |
| D-11 | `apps/backend/src/pipelines/news/tagger.ts:765` | Gemini 3.5+/4 rejects `temperature` (HTTP 400) | Passes `temperature: 0` in `generateContent` config | Remove `temperature` in Phase 1/2 and upgrade `@google/genai` to `^2.32.0` |
| D-12 | `apps/backend/package.json` & `packages/shared/package.json` | Engine & shared export schema require Zod 4, `@google/genai@^2.32.0`, `feedsmith`, `fast-xml-parser >= 5.3.6`, ONNX | Backend has `@google/genai@^0.14.1`, `zod@^3.24.1`, `fast-xml-parser@^4.5.1`, `discord.js`, `@resvg/resvg-js`; `packages/shared/package.json` has zero runtime `dependencies` (no `zod`); 4 backend routes call deprecated `parsed.error.flatten()` (`routes/auth.ts` does not import `zod`) | Remove Discord deps & upgrade `zod@^4.6.7` in both `apps/backend/package.json` and `packages/shared/package.json` in Phase 1 (replacing `.flatten()` with `z.flattenError()` in `news.ts`/`owner.ts`/`smartMoney.ts`/`triage.ts`); add `fast-xml-parser >= 5.3.6` root override |
| D-13 | `apps/web/src/main.tsx:12` & `apps/web/src/App.tsx:122` | AC-13 uses `<ScrollRestoration>` | Live app uses `<BrowserRouter>` + `<Routes>` (`react-router-dom@^6.28.0`), where `<ScrollRestoration>` throws an invariant error at runtime | Migrate `main.tsx` + `App.tsx` to `createBrowserRouter` + `<RouterProvider>` in Phase 4 so `<ScrollRestoration getKey={l => l.pathname} />` runs inside a data router |

---

## 3. Exhaustive Grep Maps

### 3.1 Discord & `@resvg/resvg-js` Removal Map

**Files to DELETE completely (7 files):**
- `apps/backend/src/discord/bot.ts`
- `apps/backend/src/discord/chartRenderer.ts`
- `apps/backend/src/discord/commands.ts`
- `apps/backend/src/discord/embeds.ts`
- `apps/backend/src/discord/index.ts`
- `apps/backend/src/discord/interactions.ts`
- `apps/backend/src/discord/watchdog.ts`

**Packages to REMOVE (`apps/backend/package.json`):**
- `discord.js` (line 21)
- `@resvg/resvg-js` (line 19)

**Environment Variables to REMOVE (`.env.example` lines 11, 21–28 & `apps/backend/src/config.ts` lines 49, 166–173):**
- `DISCORD_BOT_TOKEN`
- `DISCORD_GUILD_ID`
- `DISCORD_OWNER_USER_ID`
- `DISCORD_CHANNEL_CRITICAL`
- `DISCORD_CHANNEL_WATCHLIST`
- `DISCORD_CHANNEL_FILINGS`
- `DISCORD_CHANNEL_HEALTH`

**Retired API Routes (return `410 Gone` JSON `{ error: 'endpoint_retired', message: 'Discord integration has been removed from Meridian.' }`):**
- `POST /api/triage/test-discord` (`apps/backend/src/routes/triage.ts:171-196` — remove auth bypass, keep handler returning `410 Gone` with `Cache-Control: no-store`)

**SQLite Columns to DROP (via Migration v5 table rebuilds in Phase 3; strip reads/writes in Phase 1):**
- `news_triage.dispatched_to_discord` (`sqlite.ts:666, 2255, 2270, 2289, 2314`)
- `app_settings.discord_alert_profile` (`sqlite.ts:717, 731, 3337, 3483, 3518`)
- `app_settings.discord_categories_json` (`sqlite.ts:717, 732, 3338-3342, 3484-3485, 3497, 3519, 3549-3550`)
- `alert_rules.notify_discord` (`sqlite.ts:762, 3854, 3887, 3894, 3903`)
- `alert_events.discord_message_id` (`sqlite.ts:1108, 1233, 3929, 3933, 3944, 3970`)
- `alert_events.discord_channel_id` (`sqlite.ts:1109, 1121, 1128, 1260-1261, 3934, 3945, 3971`)

**Every Remaining File Referencing Discord (exact line numbers to clean in Phase 1):**
- **Backend:**
  - `apps/backend/src/app.ts` (45 matches: lines 39, 93, 108, 413–414, 461–473, 521–530, 590–612, 737–757, 779, 848, 887, 897, 904, 1036)
  - `apps/backend/src/index.ts` (lines 60–63: remove Discord shutdown hook)
  - `apps/backend/src/types/container.ts` (lines 582–611, 625: remove `DiscordBotService` & `AppServices.discord`)
  - `apps/backend/src/routes/owner.ts` (lines 250–263, 348, 554–559, 871: strip `discordAlertProfile`, `discordCategories`, `notifyDiscord`)
  - `apps/backend/src/routes/server.ts` (lines 22, 69–75, 95–100, 118–120, 159–168: remove Discord metrics & backup notification)
  - `apps/backend/src/routes/triage.ts` (lines 13, 46, 171–196: return `410 Gone` for `POST /test-discord`)
  - `apps/backend/src/services/ownerStateService.ts` (lines 388, 484–485)
  - `apps/backend/src/pipelines/news/triage/index.ts` (22 matches: lines 103, 124, 147, 167, 183, 214–215, 349, 461, 503–516, 698, 730–761, 903, 916)
  - `apps/backend/src/pipelines/news/triage/cooldown.ts` (10 matches: lines 95, 121, 184, 237–244, 271, 301, 322)
  - `apps/backend/src/pipelines/news/triage/dedup.ts` (line 197 comment)
  - `apps/backend/src/pipelines/news/triage/geminiTriage.ts` (line 296 comment)
- **Shared (`packages/shared`):**
  - `packages/shared/src/types/user.ts` (lines 116–130, 174–175, 279, 294–295, 350–352)
  - `packages/shared/src/types/news.ts` (line 100 `dispatchedToDiscord`)
  - `packages/shared/src/types/ws.ts` (line 93 `discordConnected`)
  - `packages/shared/src/index.ts` (lines 301–302 default `discordAlertProfile`/`discordCategories`)
  - `packages/shared/src/__tests__/financial.test.ts` (line 169)
- **Web (`apps/web`):**
  - `apps/web/src/components/admin/AdminServerHealthTab.tsx` (lines 605–611: replace "Database & Discord" card with Database & Feed Circuit Breakers, update `/ 350MB Cap` -> `/ 2048MB Cap`)
  - `apps/web/src/features/settings/SettingsAlertsSection.tsx` (30 matches: remove Discord profile/categories/test button; keep Quiet Hours + Verification Tier alert threshold + in-app Alerts inbox controls)
  - `apps/web/src/features/settings/SettingsPage.tsx` (lines 26, 86, 202, 247–248)
  - `apps/web/src/features/watchlist/WatchlistAlertsPage.tsx` (lines 191, 284, 864–866)
  - `apps/web/src/features/news/NewsPage.tsx` (lines 291, 447)
  - `apps/web/src/features/portfolio/PortfolioPage.tsx` (line 111)
  - `apps/web/src/features/stock-detail/StockDetailPage.tsx` (lines 544, 703)
  - `apps/web/src/components/news/NewsCard.tsx` (lines 391, 393)
  - `apps/web/src/hooks/useAlerts.ts` (lines 140, 147)
  - `apps/web/src/hooks/useLiveQuotes.ts` (line 32)
  - `apps/web/src/hooks/useTheme.ts` (lines 297–299, 625–627, 853–855)
  - `apps/web/src/lib/api.ts` (lines 773, 780: remove `sendTestDiscordAlert()`)
- **Ops, Scripts & Tests:**
  - `ops/meridian.service` (lines 7, 32), `ops/deploy-ubuntu.sh` (lines 154, 359, 372), `ops/ecosystem.config.cjs` (lines 6, 31), `ops/install-windows-task.ps1` (line 259)
  - `scripts/quickstart.mjs` (21 matches), `scripts/smoke.mjs` (lines 391, 541–542, 584–585), `scripts/auto-version.mjs` (lines 15, 292)
  - `scripts/lint-arch.mjs` (keep Discord token secret-leak regex as defense-in-depth; update remediation string at line 438) & `scripts/lint-arch.test.mjs` (lines 173, 185)
  - Backend tests: `adminGate.test.ts` (8), `auth.test.ts` (14), `market.test.ts` (3), `securityHardening.test.ts` (17), `v2Core.test.ts` (31)
  - Web tests & fixtures: `apps/web/e2e/fixtures/mockApi.ts` (7), `charts.test.tsx` (3), `core.test.tsx` (3), `customThemeAndSettings.test.tsx` (1), `uxMotionOverhaul.test.tsx` (1)

---

### 3.2 Removed Widgets, Standalone Pages & Raw LLM Metadata Map

| Retired Surface | Files to DELETE (Phase 4) | Files to EDIT / Fold | Retired Route Handling (AC-20) |
|-----------------|---------------------------|----------------------|--------------------------------|
| **7-Widget Homepage Builder** | `apps/web/src/features/home/HomePage.tsx`, `apps/web/src/components/home/HomeMarketsStrip.tsx`, `apps/web/src/components/home/HomeLiveNewsCard.tsx`, `apps/web/src/components/home/HomePortfolioCard.tsx`, `apps/web/src/design-system/AppCustomizationSheet.tsx` | `packages/shared/src/types/user.ts` & `index.ts` (remove `HomepageSectionId`, `HomepageLayoutConfig`, `overviewBubbleCount`, `overviewBubbleSymbols`), `apps/web/src/design-system/index.ts`, `apps/web/src/hooks/useTheme.ts` (103 matches), `apps/backend/src/routes/owner.ts` (lines 170–195, 230–242, 493–553) | `/` becomes Calm Verified **Feed** (`FeedPage.tsx`); `/home` redirects via `<Navigate to="/" replace />` + one-time toast |
| **`BubbleMarketMap`** | `apps/web/src/components/glass/BubbleMarketMap.tsx` | `apps/web/src/components/glass/index.ts`, `apps/web/src/__tests__/liquidGlass.test.tsx` | Removed cleanly |
| **Standalone Smart Money & 13F Treemaps** | `apps/web/src/features/smart-money/SmartMoneyPage.tsx`, `apps/web/src/features/smart-money/FundProfilePage.tsx`, `apps/web/src/features/smart-money/index.ts`, `apps/web/src/components/smartMoney/FundPortfolioChart.tsx`, `apps/web/src/components/smartMoney/InstitutionalTable.tsx` | **KEEP & FOLD** `Sec8kTable.tsx` and `InsiderTable.tsx` (migrate off `Glass*` to `design-system/*`) into `StockDetailPage.tsx` filings accordion and Verification Engine (`PRIMARY_REGULATORY` SEC 8-K + Form 4 sources). Retire `/api/smart-money/funds*` -> `410 Gone`; keep `/api/smart-money/8k` & `/api/smart-money/insiders` (or expose under `/api/filings/:symbol`) | `/smart-money` & `/funds/:fundId` -> `<Navigate to="/stocks" replace />` + one-time toast `"Smart Money & 13F treemaps were retired; SEC 8-K & Form 4 filings now live inside each Stock Detail page and Feed verification."` |
| **`SentimentPanel` Mood Dials** | `apps/web/src/components/charts/SentimentPanel.tsx` | `apps/web/src/features/stock-detail/StockDetailPage.tsx` (10 matches), `apps/web/src/__tests__/charts.test.tsx` (15 matches), `apps/web/vite.config.ts:81` (remove `/api/sentiment/` cache), retire `GET /api/sentiment/:symbol` -> `410 Gone` | Removed cleanly |
| **Raw LLM Metadata on User Cards** | — | `NewsCard.tsx` / new `StoryCard.tsx`: never render `modelUsed`, `stageReached`, `localScore`, or raw confidence decimals on user-facing cards; replace with 4-tier epistemic badge + rounded 1–10 score + transparent Level-2 Nutrition Label | Enforced by UI unit & Playwright E2E assertions |

---

### 3.3 Legacy `components/glass/*` Retirement Map (ARCH-06)

**All 9 files in `apps/web/src/components/glass/` to DELETE in Phase 4:**
1. `BubbleMarketMap.tsx` (deleted — retired widget)
2. `GlassBadge.tsx` -> replace with `AppStatusBadge` (`design-system/AppStatusBadge.tsx`)
3. `GlassButton.tsx` -> replace with `AppPillButton` (`design-system/AppPillButton.tsx`)
4. `GlassOrb.tsx` -> replace with lightweight flat SVG `MetricRing` in `design-system/MetricRing.tsx` (zero specular orb CSS, 100% Flat 2D on `[data-layer="content"]`)
5. `GlassPillDock.tsx` -> replace with semantic `<nav aria-label="Primary">` using `AppFloatingToolbar` (mobile bottom bar) + slim desktop rail (AC-16, `<a aria-current="page">`, zero `role="tablist"`)
6. `GlassSegmentedPill.tsx` -> replace with `AppPillSegmentedControl` (`design-system/AppPillSegmentedControl.tsx`)
7. `GlassSheet.tsx` -> replace with `AppSheet` (`design-system/AppSheet.tsx`, upgraded to `<dialog>`/`CloseWatcher` per AC-10)
8. `GlassVessel.tsx` -> replace with `FlatDataCard` (`design-system/FlatDataCard.tsx`)
9. `index.ts` (deleted)

**Complete 30-file Import Migration Inventory (verified via repo grep):**
- **Migrated to `design-system/*` (21 surviving files):**
  `AdminServerHealthTab.tsx`, `HistoricalChart.tsx`, `DualPrice.tsx`, `ErrorBoundary.tsx`, `PositionCalculator.tsx`, `AppShell.tsx`, `CommandPalette.tsx`, `OfflineBanner.tsx`, `NewsCard.tsx` (superseded by `StoryCard.tsx`), `NewsFeed.tsx`, `InsiderTable.tsx`, `Sec8kTable.tsx`, `AccessStatusPage.tsx`, `LoginPage.tsx`, `UnlockPage.tsx`, `PortfolioPage.tsx` (folded into `StocksPage.tsx`), `AdminPage.tsx`, `SettingsAlertsSection.tsx`, `SettingsAppearanceSection.tsx`, `SettingsMarketSection.tsx`, `SettingsPage.tsx`, `SettingsSystemSection.tsx`, `StockDetailPage.tsx`, `WatchlistAlertsPage.tsx` (folded into `StocksPage.tsx`).
- **Deleted with retired widgets/tests (9 files):**
  `SentimentPanel.tsx`, `BubbleMarketMap.tsx`, `HomeLiveNewsCard.tsx`, `HomePortfolioCard.tsx`, `HomePage.tsx`, `FundPortfolioChart.tsx`, `InstitutionalTable.tsx`, `FundProfilePage.tsx`, `SmartMoneyPage.tsx`, plus legacy `liquidGlass.test.tsx` (replaced by design-system + epistemic badge tests; update `uxMotionOverhaul.test.tsx` & `uxMotionSystem.test.tsx`).

---

### 3.4 All 8 `scripts/lint-arch-baseline.json` Debt Items (ARCH-04)

Burn down `scripts/lint-arch-baseline.json` to **`[]`** in Phase 1 (and run `node scripts/lint-arch.mjs --no-baseline` in CI):

| # | Rule | File & Line | Offending Pattern | Exact Zero-Ceremony Fix |
|---|------|-------------|-------------------|-------------------------|
| 1 | `backend-no-dynamic-regexp` | `apps/backend/src/pipelines/news/tagger.ts:140` | `new RegExp(\`\\b${escapeRegex(fund.name)}\\b\`, 'i')` | Replace with pure deterministic `containsTokenBoundary(text, term, caseSensitive)` using `indexOf` + ASCII alphanumeric boundary check (`isWordChar`) |
| 2 | `backend-no-dynamic-regexp` | `apps/backend/src/pipelines/news/tagger.ts:141` | `new RegExp(\`\\b${escapeRegex(fund.manager)}\\b\`, 'i')` | Same `containsTokenBoundary()` helper |
| 3 | `backend-no-dynamic-regexp` | `apps/backend/src/pipelines/news/tagger.ts:174` | `new RegExp(\`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])\`, flags)` in `buildBoundaryRegex` | Replace `AliasRule.regex` / `patterns: RegExp[]` with `{ term: string; lowerTerm: string; caseSensitive: boolean }` + `containsTokenBoundary()` (faster, zero ReDoS surface) |
| 4 | `backend-no-dynamic-regexp` | `apps/backend/src/pipelines/news/tagger.ts:636` | `new RegExp(\`\\$${escapeRegex(sym)}\\b\`)` | Replace with `containsCashtag(combinedText, sym)` literal scan |
| 5 | `backend-no-dynamic-regexp` | `apps/backend/src/pipelines/news/tagger.ts:648` | `new RegExp(\`\\b${escapeRegex(coreName)}\\b\`, 'i')` | Replace with `containsTokenBoundary(combinedText, coreName, false)` |
| 6 | `backend-route-no-adapter-import` | `apps/backend/src/routes/news.ts:18` | `import { fetchFmpAnalystConsensus } from '../adapters/market/fmpAnalyst.js'` | Move `getAnalystConsensus(symbol)` method onto `NewsService` (`pipelines/news/service.ts`) and call it from `routes/news.ts` |
| 7 | `backend-route-no-adapter-import` | `apps/backend/src/routes/smartMoney.ts:9` | `import { SEC_13F_LAG_NOTICE } from '../adapters/sec/edgar.js'` | Move `SEC_13F_LAG_NOTICE` constant to `@meridian/shared` (or read `payload.lagNotice` from `SmartMoneyService`) |
| 8 | `backend-no-direct-process-env` | `apps/backend/src/services/hostHealthService.ts:146` | `constructor(socketPath = process.env.MERIDIAN_HOST_HELPER_SOCKET \|\| DEFAULT_HOST_HELPER_SOCKET)` | Add `hostHelperSocket: string` to `AppConfig` (`apps/backend/src/config.ts`) and pass `config.hostHelperSocket` into `new HostHealthService(config.hostHelperSocket)` |

Additionally, extend `scripts/lint-arch.mjs` so `backend-no-dynamic-regexp` also scans `apps/backend/src/engine/**` and `backend-route-no-adapter-import` forbids `routes/**` from importing `engine/extract/**` directly except through `services/` or `engine/verify/checkRumor.ts`.

---

### 3.5 Complete `localStorage` Key Inventory & Migration Allowlist (AC-21)

Synchronous `migrateLocalStorage()` runs in `apps/web/src/main.tsx` **before** `createRoot().render()`, keyed on `meridian:storage_version` (target version `2`).

| Key / Prefix | Current Owner | Category | Disposition in v2 | Purged on `LOGOUT`? |
|--------------|---------------|----------|-------------------|---------------------|
| `meridian:storage_version` | NEW (`lib/storageMigration.ts`) | Schema version | **KEEP** (set to `'2'`) | No |
| `meridian:theme` | `index.html`, `useTheme.ts` | Device UI pref | **KEEP** | No (device visual pref; or reset on account switch) |
| `meridian:customTheme` | `index.html`, `useTheme.ts` | Device UI pref (locked KEEP) | **KEEP** | No |
| `meridian:customThemeVars` | `index.html`, `useTheme.ts` | Device UI pref (locked KEEP) | **KEEP** | No |
| `meridian:contrast` | `index.html`, `useTheme.ts` | Device A11y pref | **KEEP** | No |
| `meridian:palette` | `index.html`, `useTheme.ts` | Device A11y pref | **KEEP** | No |
| `meridian:density` | `index.html`, `useTheme.ts` | Device UI pref | **KEEP** | No |
| `meridian:reducedMotion` | `index.html`, `useTheme.ts` | Device A11y pref | **KEEP** | No |
| `meridian:alwaysBlackSystemBars` | `index.html`, `useTheme.ts` | Device UI pref | **PRUNE** (retired with `black-translucent` chin-gap fix, AC-11) | N/A |
| `meridian:primaryCurrency` | `useTheme.ts` | User pref | **KEEP** | Yes (reset on logout) |
| `meridian:privacyMode` | NEW (`usePrivacyMode.ts`, AC-14) | Device privacy pref | **KEEP** | No (safe default) |
| `meridian:shortcutsDisabled` | NEW (`shortcuts.ts`, AC-22) | Device A11y pref | **KEEP** | No |
| `meridian:sampleMode` | NEW (AC-17) | Onboarding flag | **KEEP** | Yes |
| `meridian:dismissedToasts` | NEW (AC-20) | One-time route redirect notices | **KEEP** | Yes |
| `meridian:pwaUpdatedTo` | `usePwaUpdate.ts` | PWA update toast | **KEEP** | No |
| `meridian:apiBaseUrl` | `lib/api.ts` | Runtime API override | **KEEP** | No |
| `meridian:logoutBroadcast` | NEW (AC-07 fallback) | Cross-tab logout signal | **KEEP** | Ephemeral |
| `meridian:appSettings` | `useTheme.ts` | Cached user settings JSON | **PRUNE** (strip stale `discord*`/`homepageLayout` keys; TanStack Query manages server state) | Yes |
| `meridian:watchlist` | `useWatchlist.ts` | Cached user watchlist | **PRUNE** (moved to TanStack Query + server SQLite) | Yes |
| `meridian:serverUnlockToken` | `lib/api.ts` | Legacy token | **PRUNE** (HttpOnly cookie only) | Yes |
| `meridian:cache:*` | `lib/api.ts` | Legacy manual fetch cache | **PRUNE** (replaced by TanStack Query `offlineFirst` + SW cache) | Yes |

Any `meridian:*` key not in the v2 allowlist is deterministically removed on boot inside `migrateLocalStorage()`.

---

## 4. Architecture Split, Security Hardening, Ops & SQLite Migrations

### 4.1 `sqlite.ts` (4,156 LOC) Split Design (ARCH-02)

Decompose `apps/backend/src/storage/sqlite.ts` into cohesive, deep domain repositories sharing a single synchronous `node:sqlite` `DatabaseSync` handle (`storage/db.ts`). Keep a thin `SqliteStorage` class in `storage/sqlite.ts` that implements `StorageAdapter` by delegating to the 5 domain repos — preserving clean call sites without speculative abstractions.

```
apps/backend/src/storage/
├── db.ts                  # DatabaseSync init, WAL pragmas, PRAGMA foreign_keys=ON + assert === 1,
│                          # BEGIN IMMEDIATE helper, atomic VACUUM INTO hot backup, nightly maintenance
├── migrations.ts          # Schema DDL (v1..v5), pre-migration VACUUM INTO backup, 12-step safe rebuild
│                          # helpers, PRAGMA foreign_key_check assertion
├── repos/
│   ├── marketRepo.ts      # tickers, quotes, fx_rates, ohlcv_bars, macro_quotes, calendar_events
│   ├── newsEngineRepo.ts  # feed_sources, robots_cache, articles, provenance_edges, event_clusters,
│   │                      # macro_factors, ticker_profiles, exposure_edges, cluster_market_impacts,
│   │                      # active_halts, api_quota_ledger, legacy news_articles/news_triage/feed_etags
│   ├── filingsRepo.ts     # sec_8k_events, insider_trades (13F funds/holdings retained read-only or pruned)
│   ├── userAccountRepo.ts # users (PRECIS canonical), reserved_usernames, user_sessions (public_id/metadata),
│   │                      # account_audit_log, activity_logs, atomic cascade delete
│   └── ownerStateRepo.ts  # app_settings, watchlist, portfolio_positions, custom_watch_topics,
│                          # noise_blocklist, alert_rules, alert_events, account export/import transaction
└── sqlite.ts              # Thin ~180 LOC facade composing the 5 repos + exporting DEFAULT_USER_ID
```

**Boot & Transaction Invariants (`storage/db.ts`):**
- Always execute `PRAGMA foreign_keys = ON;` outside any transaction, then immediately run:
  ```ts
  const fk = db.prepare('PRAGMA foreign_keys').get() as { foreign_keys?: number } | undefined;
  if (fk?.foreign_keys !== 1) {
    throw new Error('FATAL: SQLite PRAGMA foreign_keys enforcement failed to activate');
  }
  ```
- Provide `withImmediateTransaction<T>(db, fn)` using `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK` for every multi-statement write (account delete, import, username change, cluster merge, migration).
- Ban `INSERT OR REPLACE` / `REPLACE INTO` across all repos (use `INSERT ... ON CONFLICT(...) DO UPDATE SET ...`).
- Ban `SQLTagStore` (`db.createTagStore`) anywhere in the repo (CVE-2026-58041).

---

### 4.2 `app.ts` (1,051 LOC) Split Design (ARCH-03)

Decompose `apps/backend/src/app.ts` into 4 focused wiring modules + a ~180 LOC `app.ts` assembler:

```
apps/backend/src/
├── app.ts                             # Thin createApp() assembler & start/stop lifecycle (~180 LOC)
└── bootstrap/
    ├── securityMiddleware.ts          # Helmet CSP + conditional HSTS (ARCH-01), CORS, compression,
    │                                  # Accept-CH client-hints header, body parsers, error handler
    ├── realtimeUpgrade.ts             # HTTP -> WS upgrade handler: Origin allowlist, session cookie
    │                                  # validation, sessionId attachment, maxPayload=65536,
    │                                  # perMessageDeflate=false, 30m periodic session revalidation
    ├── serviceWiring.ts               # Instantiates storage, cache, FX, Market, News/Verification Engine,
    │                                  # Filings, OwnerState, HostHealthService(config.hostHelperSocket),
    │                                  # QuotaGovernor, FeedFreshness + CircuitBreaker registry
    └── routeWiring.ts                 # Mounts /api/* routers, retired 410 Gone routes, SPA static fallback
                                       # with Cache-Control: no-cache on index.html & sw.js
```

---

### 4.3 Security Hardening (ARCH-01 & AC-06)

**Helmet Baseline CSP + Strictly Per-Request HTTPS HSTS / `upgrade-insecure-requests` (`bootstrap/securityMiddleware.ts`):**
```ts
const isProd = config.nodeEnv === 'production';

// 1. Static Helmet baseline: NEVER emit static HSTS or upgrade-insecure-requests so
//    direct RFC-1918 HTTP LAN traffic (http://192.168.x.x:4100) is never forced to HTTPS.
app.use(
  helmet({
    crossOriginEmbedderPolicy: false,
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"], // inline theme-boot script in index.html; migrate to SHA-256 hash in Phase 4
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        fontSrc: ["'self'", 'data:'],
        connectSrc: ["'self'", 'ws:', 'wss:'],
        frameAncestors: ["'none'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        upgradeInsecureRequests: null,
      },
    },
    hsts: false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  }),
);

// 2. Per-request HTTPS upgrade & HSTS: relies on `app.set('trust proxy', 'loopback')`
//    so `req.secure` / loopback-forwarded `x-forwarded-proto: https` is true ONLY on
//    Tailscale Serve/Funnel or direct TLS, and strictly false on direct HTTP LAN.
app.use((req, res, next) => {
  const fwdProto = typeof req.headers['x-forwarded-proto'] === 'string'
    ? req.headers['x-forwarded-proto'].split(',')[0]?.trim().toLowerCase()
    : '';
  const isHttps = Boolean(req.secure || fwdProto === 'https');
  if (isProd && isHttps) {
    res.setHeader(
      'Strict-Transport-Security',
      'max-age=31536000; includeSubDomains',
    );
    const csp = res.getHeader('Content-Security-Policy');
    if (typeof csp === 'string' && !csp.includes('upgrade-insecure-requests')) {
      res.setHeader(
        'Content-Security-Policy',
        `${csp}; upgrade-insecure-requests`,
      );
    }
  }
  next();
});
```
*(Note: In Phase 4, compute the exact SHA-256 hash of `index.html`'s inline theme-boot script and replace `'unsafe-inline'` in `scriptSrc` with `'sha256-...'` so CSP blocks arbitrary inline scripts completely. Phase 1 tests MUST verify that `NODE_ENV=production` over plain HTTP omits both `Strict-Transport-Security` and `upgrade-insecure-requests`, while HTTPS emits both.)*

**WebSocket Hardening (`bootstrap/realtimeUpgrade.ts` & `realtime/hub.ts`):**
- `new WebSocketServer({ noServer: true, maxPayload: 64 * 1024, perMessageDeflate: false })`
- Validate `req.headers.origin` against configured allowed origins (same-origin host, `PUBLIC_BASE_URL`, private LAN/localhost in dev/LAN) before calling `wss.handleUpgrade(...)`; reject mismatches with `HTTP/1.1 403 Forbidden`.
- Attach `meridianUserId` AND `meridianSessionHash` (and `publicSessionId`) to the upgraded request.
- Maintain `sessionConnections: Map<string, Set<WsClientMeta | SseClientMeta>>` in `hub.ts`.
- Add `disconnectSession(tokenHash: string): number`: immediately closes matching WS sockets with `ws.close(1008, 'Session expired')` and writes `event: session_revoked\ndata: {"reason":"session_revoked"}\n\n` before calling `res.end()` on matching SSE streams.
- Run a 30-minute periodic sweep on active authenticated connections verifying the session still exists and is unexpired in SQLite; close stale sockets with `1008`.

---

### 4.4 Ops 2G Memory Cap, `meridian-install-unit.sh`, `AdminServerHealthTab` & FX Switch

1. **`ops/meridian.service`:**
   - Update `Description=Meridian V2 — Calm Personal Financial News Verification & Market-Impact PWA` (remove Discord Sentinel).
   - Change `MemoryHigh=300M` -> `MemoryHigh=1600M` and `MemoryMax=350M` -> `MemoryMax=2G`.
   - Change `Environment=NODE_OPTIONS=--max-old-space-size=256` -> `Environment=NODE_OPTIONS=--max-old-space-size=768`.
   - Add `Environment=ORT_DISABLE_TELEMETRY=1`.
   - Keep `CPUQuota=40%`, `Nice=10`, `NoNewPrivileges=true`, `PrivateTmp=true`, `ProtectSystem=full`, `PORT=4100`, `HOST=127.0.0.1` untouched.
2. **`ops/meridian-install-unit.sh`:**
   - Update line 8 comment and line 166 assertion from `MemoryMax=350M` -> `MemoryMax=2G`.
   - **Deployment Runbook Note:** Before the first CI deploy of Phase 1 to `labserver`, refresh the root-owned installer once:
     `sudo install -o root -g root -m 0755 ops/meridian-install-unit.sh /usr/local/sbin/meridian-install-unit`
3. **`ops/deploy-ubuntu.sh` & `ops/ecosystem.config.cjs`:**
   - Update post-deploy banner (`MemoryMax=2G | CPUQuota=40% | Nice=10 | Heap<=768M`), remove Discord reminders, update PM2 `max_memory_restart` to `'2G'`.
4. **`AdminServerHealthTab.tsx`:**
   - Replace `350MB Cap` orb math with `app.memoryCapBytes` (2048 MB), warn threshold at 1536 MB (`75%`), danger at 1843 MB (`90%`).
   - Replace "Database & Discord" tile with **"Database & Verification Feeds"** showing SQLite size, WAL health, and active feed circuit-breaker summary (e.g., `12/12 Feeds Healthy` or `1 Circuit Open: GDELT`).
   - Render per-feed circuit breaker chips (`CLOSED` healthy / `HALF_OPEN` probing / `OPEN` cooldown + fallback mode).
   - Migrate all `GlassOrb` instances to flat `MetricRing` (`design-system/MetricRing.tsx`).
5. **Dual USD/CAD FX Priority Switch (`apps/backend/src/adapters/fx/index.ts`):**
   - Reorder providers to `[new YahooFxProvider(), new BankOfCanadaFxProvider(), new OpenErFxProvider()]`.
   - Ensure `YahooFxProvider` sends minimal `User-Agent: Mozilla/5.0` (avoiding desktop browser UA 429s) and caches for 60s.
   - Preserve null-safe fallback to cached SQLite `fx_rates` (`provenance: 'cached'`) or `null` (`provenance: 'unavailable'`) — zero fake rates.

---

### 4.5 SQLite Migration v4 (Phase 2) & Migration v5 (Phase 3) Exact DDL

**Pre-Migration Protocol (AC-21) & Monotonic Ordering:**
Migrations are strictly monotonic with phase delivery order so a database upgraded in Phase 2 (`user_version = 4`) always executes Phase 3 (`user_version = 5`):
1. Before applying any migration `v -> v+1`, if the DB is file-backed (not `:memory:`), run atomic `VACUUM INTO '<backupDir>/meridian-pre-v<target>-<timestamp>.db'`.
2. For additive table creation (**Migration v4 in Phase 2**), wrap DDL in `BEGIN IMMEDIATE` / `COMMIT` and finish with `PRAGMA user_version = 4;`.
3. For 12-step table rebuilds (**Migration v5 in Phase 3**): set `PRAGMA foreign_keys = OFF;` **outside** the transaction, then open `BEGIN IMMEDIATE`, run 12-step rebuild (create new table -> copy rows -> drop old -> rename -> recreate indexes/triggers), `PRAGMA user_version = 5;`, `COMMIT`, set `PRAGMA foreign_keys = ON;`, assert `PRAGMA foreign_keys === 1`, and assert `PRAGMA foreign_key_check` returns **0 rows**.

#### Migration v4 (Phase 2) — Verification & Market-Impact Engine (`user_version = 4`)
Creates the 11 engine tables specified in `financial-news-verification-engine-2026-12.pdf`:
```sql
CREATE TABLE IF NOT EXISTS feed_sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT NOT NULL UNIQUE,
  tier TEXT NOT NULL CHECK (tier IN (
    'PRIMARY_REGULATORY','ISSUER_WIRE','EDITORIAL_T1',
    'EDITORIAL_T2','SECONDARY_TRADE','UNVERIFIED_SOCIAL'
  )),
  domain TEXT NOT NULL,
  poll_interval_sec INTEGER NOT NULL DEFAULT 120,
  etag TEXT,
  last_modified TEXT,
  last_polled_at INTEGER,
  last_success_at INTEGER,
  circuit_state TEXT NOT NULL DEFAULT 'CLOSED' CHECK (circuit_state IN ('CLOSED','HALF_OPEN','OPEN')),
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  circuit_open_until INTEGER,
  enabled INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS robots_cache (
  origin TEXT PRIMARY KEY,
  robots_txt TEXT NOT NULL,
  crawl_delay_ms INTEGER NOT NULL DEFAULT 2000,
  fetched_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS event_clusters (
  id TEXT PRIMARY KEY,
  partition_key TEXT,                           -- 'FED' | 'BOC' | 'ECB' | NULL
  canonical_title TEXT NOT NULL,
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  wire_anchor_at INTEGER,
  anchor_embedding BLOB,                        -- Float32Array (384 * 4 = 1536 bytes for bge-small-en-v1.5)
  verification_score REAL NOT NULL DEFAULT 1.0,
  verification_tier TEXT NOT NULL DEFAULT 'unverified_disputed'
    CHECK (verification_tier IN ('confirmed','corroborated','single_source','unverified_disputed')),
  verification_audit_json TEXT NOT NULL,        -- VerificationAuditJson
  paywall_limited INTEGER NOT NULL DEFAULT 0,
  synthesis_json TEXT,                          -- ClusterSynthesis (validated by Zod 4 + ForceBench)
  synthesis_model TEXT,                         -- Internal telemetry only; NEVER rendered on user cards
  synthesis_generated_at INTEGER,
  article_count INTEGER NOT NULL DEFAULT 1,
  independent_source_count INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_event_clusters_recent ON event_clusters(last_seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_event_clusters_tier ON event_clusters(verification_tier, last_seen_at DESC);

CREATE TABLE IF NOT EXISTS articles (
  id TEXT PRIMARY KEY,
  canonical_url TEXT NOT NULL UNIQUE,
  raw_url TEXT NOT NULL,
  domain TEXT NOT NULL,
  source_id TEXT REFERENCES feed_sources(id) ON DELETE SET NULL,
  source_name TEXT NOT NULL,
  source_tier TEXT NOT NULL CHECK (source_tier IN (
    'PRIMARY_REGULATORY','ISSUER_WIRE','EDITORIAL_T1',
    'EDITORIAL_T2','SECONDARY_TRADE','UNVERIFIED_SOCIAL'
  )),
  extraction_status TEXT NOT NULL CHECK (extraction_status IN (
    'FULL_TEXT','PAYWALL_STUB','RSS_ONLY','BLOCKED_ROBOTS','FETCH_ERROR'
  )),
  title TEXT NOT NULL,
  normalized_title TEXT NOT NULL,
  wire_origin_tag TEXT,                         -- 'BUSINESS_WIRE'|'GLOBENEWSWIRE'|'PRN'|'NEWSFILE'|'CNW'|'REUTERS'|'AP'|NULL
  excerpt TEXT NOT NULL,
  verbatim_passage TEXT,
  content_sha256 TEXT,
  word_count INTEGER NOT NULL DEFAULT 0,
  minhash_sig BLOB,                             -- Uint32Array(128) = 512 bytes
  embedding BLOB,                               -- Float32Array(384) = 1536 bytes
  outbound_links_json TEXT NOT NULL DEFAULT '[]',
  flags_json TEXT NOT NULL DEFAULT '{}',        -- { anonSourcesOnly, promoOrLawfirmWire, officialDenial }
  entities_json TEXT NOT NULL DEFAULT '[]',
  tickers_json TEXT NOT NULL DEFAULT '[]',
  cluster_id TEXT REFERENCES event_clusters(id) ON DELETE SET NULL,
  collapsed_into_article_id TEXT REFERENCES articles(id) ON DELETE SET NULL,
  published_at INTEGER NOT NULL,
  ingested_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_articles_cluster ON articles(cluster_id, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_articles_ingested ON articles(ingested_at DESC);
CREATE INDEX IF NOT EXISTS idx_articles_sha256 ON articles(content_sha256);

CREATE TABLE IF NOT EXISTS provenance_edges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cluster_id TEXT NOT NULL REFERENCES event_clusters(id) ON DELETE CASCADE,
  from_article_id TEXT NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  to_article_id TEXT REFERENCES articles(id) ON DELETE CASCADE,
  to_domain TEXT,
  edge_type TEXT NOT NULL CHECK (edge_type IN (
    'HYPERLINK_CITE','LEXICAL_ATTRIBUTION','WIRE_SYNDICATION','SOCIAL_ECHO'
  )),
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_provenance_cluster ON provenance_edges(cluster_id);

CREATE TABLE IF NOT EXISTS macro_factors (
  id TEXT PRIMARY KEY,                          -- e.g. 'BOC_POLICY_RATE','FED_FUNDS','WTI_CRUDE','US_SEMI_EXPORT'
  label TEXT NOT NULL,
  description TEXT NOT NULL,
  embedding BLOB,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ticker_profiles (
  symbol TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  exchange TEXT NOT NULL,                       -- 'NASDAQ'|'NYSE'|'TSX'|'TSXV'|'ARCA'
  currency TEXT NOT NULL CHECK (currency IN ('USD','CAD')),
  asset_type TEXT NOT NULL CHECK (asset_type IN ('EQUITY','ETF','INDEX')),
  sector TEXT,
  cik TEXT,
  is_fx_hedged INTEGER NOT NULL DEFAULT 0,
  us_weight REAL DEFAULT 0,
  ca_weight REAL DEFAULT 0,
  intl_weight REAL DEFAULT 0,
  em_weight REAL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS exposure_edges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_key TEXT NOT NULL,                     -- macro_factor.id OR upstream ticker/entity OR ETF underlying
  target_symbol TEXT NOT NULL REFERENCES ticker_profiles(symbol) ON DELETE CASCADE,
  edge_kind TEXT NOT NULL CHECK (edge_kind IN (
    'FACTOR_DIRECT','SUPPLY_CHAIN','ETF_LOOKTHROUGH','FX_UNHEDGED'
  )),
  weight REAL NOT NULL,                         -- 0.0..1.0 (e.g. XEQT -> XTOT 0.3130)
  direction TEXT NOT NULL DEFAULT 'MIXED' CHECK (direction IN ('POSITIVE','NEGATIVE','MIXED')),
  rationale TEXT NOT NULL,
  UNIQUE(source_key, target_symbol, edge_kind)
);
CREATE INDEX IF NOT EXISTS idx_exposure_target ON exposure_edges(target_symbol);
CREATE INDEX IF NOT EXISTS idx_exposure_source ON exposure_edges(source_key);

CREATE TABLE IF NOT EXISTS cluster_market_impacts (
  cluster_id TEXT NOT NULL REFERENCES event_clusters(id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  hop_count INTEGER NOT NULL CHECK (hop_count IN (0, 1, 2)),
  exposure_score REAL NOT NULL,
  exposure_path_json TEXT NOT NULL,             -- ["TSMC CoWoS","SUPPLY_CHAIN (0.70)","NVDA"]
  market_session TEXT NOT NULL,
  timing_state TEXT NOT NULL,
  quote_price REAL,
  quote_currency TEXT,
  delta_since_wire_pct REAL,
  intraday_z_score REAL,
  relative_volume REAL,
  quote_lag_sec INTEGER,
  quote_delay_warning INTEGER NOT NULL DEFAULT 0,
  pead_watch INTEGER NOT NULL DEFAULT 0,
  evaluated_at INTEGER NOT NULL,
  PRIMARY KEY (cluster_id, symbol)
);
CREATE INDEX IF NOT EXISTS idx_cluster_impacts_symbol ON cluster_market_impacts(symbol, evaluated_at DESC);

CREATE TABLE IF NOT EXISTS active_halts (
  symbol TEXT PRIMARY KEY,
  exchange TEXT NOT NULL,                       -- 'NASDAQ'|'NYSE'|'TSX'|'CIRO'
  reason_code TEXT NOT NULL,
  halted_at INTEGER NOT NULL,
  resumed_at INTEGER,
  source_url TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS api_quota_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL,                       -- 'gemini_lite'|'gemini_strong'|'finnhub'|'gdelt'|'gnews_decode'
  window_key TEXT NOT NULL,                     -- e.g. '2026-12-12' (PT) or '2026-12-12T18' (hourly)
  request_count INTEGER NOT NULL DEFAULT 0,
  error_429_count INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  UNIQUE(provider, window_key)
);

PRAGMA user_version = 4;
```

#### Migration v5 (Phase 3) — Account/Session Lifecycle, FK Cascades & Discord Column Removal (`user_version = 5`)
```sql
-- Executed with PRAGMA foreign_keys = OFF before BEGIN IMMEDIATE:
-- 0. Ensure sentinel 'default' user exists if any owner tables hold user_id = 'default'
INSERT OR IGNORE INTO users (id, username, role, status, created_at, last_login_at)
VALUES ('default', 'local-owner', 'admin', 'approved', datetime('now'), datetime('now'));

-- 1. Rebuild users with RFC 8265 PRECIS canonical username & 30-day rename cooldown
CREATE TABLE users_v5 (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  username_canonical TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('approved', 'pending', 'suspended')),
  username_changed_at TEXT,
  created_at TEXT NOT NULL,
  last_login_at TEXT NOT NULL
);
INSERT INTO users_v5 (id, username, username_canonical, role, status, username_changed_at, created_at, last_login_at)
SELECT id, username, lower(trim(username)), role, status, NULL, created_at, last_login_at FROM users;
-- (Post-SQL JS step normalizes username_canonical via NFKC + PRECIS UsernameCaseMapped helper and verifies uniqueness)
DROP TABLE users;
ALTER TABLE users_v5 RENAME TO users;
CREATE INDEX idx_users_status ON users(status);

-- 2. Reserved & quarantined usernames (AC-03)
CREATE TABLE reserved_usernames (
  username_canonical TEXT PRIMARY KEY,
  reason TEXT NOT NULL CHECK (reason IN ('system_reserved', 'prior_username_quarantine')),
  previous_user_id TEXT,
  expires_at TEXT,
  created_at TEXT NOT NULL
);

-- 3. Immutable account audit log (AC-03 / AC-08)
CREATE TABLE account_audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  action TEXT NOT NULL,
  old_value TEXT,
  new_value TEXT,
  ip_prefix TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_account_audit_user ON account_audit_log(user_id, created_at DESC);

-- 4. Rebuild user_sessions with opaque public_id, device/browser metadata, ip_prefix, last_reauth_at (AC-05)
CREATE TABLE user_sessions_v5 (
  token_hash TEXT PRIMARY KEY,
  public_id TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_label TEXT NOT NULL DEFAULT 'Unknown device',
  browser_label TEXT NOT NULL DEFAULT 'Unknown browser',
  ip_prefix TEXT,
  created_at TEXT NOT NULL,
  last_active_at TEXT NOT NULL,
  last_reauth_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
INSERT INTO user_sessions_v5 (token_hash, public_id, user_id, created_at, last_active_at, last_reauth_at, expires_at)
SELECT token_hash, lower(hex(randomblob(12))), user_id, created_at, created_at, created_at, expires_at
FROM user_sessions
WHERE user_id IN (SELECT id FROM users);
DROP TABLE user_sessions;
ALTER TABLE user_sessions_v5 RENAME TO user_sessions;
CREATE INDEX idx_user_sessions_user ON user_sessions(user_id);
CREATE INDEX idx_user_sessions_expires ON user_sessions(expires_at);

-- 5. Rebuild app_settings: ON DELETE CASCADE + drop discord_alert_profile, discord_categories_json,
--    overview_bubble_count, overview_bubble_symbols_json, homepage_layout_json
CREATE TABLE app_settings_v5 (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  theme TEXT NOT NULL DEFAULT 'daylight',
  custom_theme_json TEXT,
  contrast_level TEXT NOT NULL DEFAULT 'standard',
  colorblind_palette TEXT NOT NULL DEFAULT 'default',
  density TEXT NOT NULL DEFAULT 'comfortable',
  reduced_motion_override INTEGER NOT NULL DEFAULT 0,
  primary_currency TEXT NOT NULL DEFAULT 'USD',
  default_chart_range TEXT NOT NULL DEFAULT '1M',
  show_moving_averages INTEGER NOT NULL DEFAULT 1,
  show_drawdowns INTEGER NOT NULL DEFAULT 0,
  show_catalyst_markers INTEGER NOT NULL DEFAULT 1,
  alert_min_tier TEXT NOT NULL DEFAULT 'corroborated'
    CHECK (alert_min_tier IN ('confirmed', 'corroborated', 'single_source', 'off')),
  quiet_hours_enabled INTEGER NOT NULL DEFAULT 1,
  quiet_hours_start_et TEXT NOT NULL DEFAULT '23:00',
  quiet_hours_end_et TEXT NOT NULL DEFAULT '07:00',
  quiet_hours_allow_critical INTEGER NOT NULL DEFAULT 1,
  anomaly_pct_threshold REAL NOT NULL DEFAULT 2.5,
  anomaly_rel_vol_threshold REAL NOT NULL DEFAULT 3.0,
  updated_at TEXT NOT NULL
);
-- (Copy surviving columns from app_settings where user_id IN (SELECT id FROM users), then swap)

-- 6. Rebuild watchlist, portfolio_positions, custom_watch_topics, alert_rules (drop notify_discord),
--    alert_events (drop discord_message_id, discord_channel_id), and news_triage (drop dispatched_to_discord)
--    with explicit REFERENCES users(id) ON DELETE CASCADE on all 5 user-owned tables.
-- 7. PRAGMA user_version = 5;
```

---

## 5. Locked TypeScript Contracts

### 5.1 `packages/shared` Contracts

New files in `packages/shared/src/types/`:
- `verification.ts` (exported from `packages/shared/src/index.ts`):
```ts
export type SourceTier =
  | 'PRIMARY_REGULATORY'
  | 'ISSUER_WIRE'
  | 'EDITORIAL_T1'
  | 'EDITORIAL_T2'
  | 'SECONDARY_TRADE'
  | 'UNVERIFIED_SOCIAL';

export type VerificationTier =
  | 'confirmed'
  | 'corroborated'
  | 'single_source'
  | 'unverified_disputed';

export type MarketSessionState =
  | 'RTH'
  | 'PRE_MARKET'
  | 'AFTER_HOURS'
  | 'OVERNIGHT_23_5'
  | 'CLOSED';

export type TimingState =
  | 'HALTED_PENDING_NEWS'
  | 'MARKET_CLOSED_PENDING_OPEN'
  | 'UNVERIFIED_RUMOR_OVERREACTION'
  | 'EARLY_UNPRICED'
  | 'ACTIVELY_REACTING'
  | 'LIKELY_PRICED_IN'
  | 'NO_MATERIAL_REACTION_OR_PRICED_PRIOR';

export interface VerificationAuditContribution {
  articleId: string;
  sourceName: string;
  domain: string;
  tier: SourceTier;
  alpha: number;
  baseWeight: number;
  rankDecay: number;
  pointsAdded: number;
  independenceNote:
    | 'INDEPENDENT_FULLTEXT'
    | 'PAYWALL_STUB_FIRST'
    | 'PAYWALL_STUB_FOLLOWUP'
    | 'SECONDARY_ATTRIBUTION'
    | 'CIRCULAR_OR_RUMOR_ECHO'
    | 'SYNDICATION_COLLAPSED';
}

export interface VerificationAuditJson {
  rawScore: number;
  finalScore: number;            // clamped [1.00, 10.00]
  roundedScore: number;          // 1..10 integer for badge display
  tier: VerificationTier;
  basePoints: 1.0;
  regulatoryPoints: number;
  wirePoints: number;
  independentEditorialPoints: number;
  secondaryPoints: number;
  penalties: {
    circularLoop: number;
    anonymousOnly: number;
    promoOrLawfirmWire: number;
  };
  appliedCaps: string[];         // e.g. ['NO_REGULATORY_FILING_CAP_8_5']
  paywallLimited: boolean;       // true when >50% verification mass is PAYWALL_STUB
  independentCount: number;
  syndicationCollapsedCount: number;
  contributions: VerificationAuditContribution[];
}

export interface ClusterSourceChip {
  sourceId: string;              // 'S1', 'S2', ...
  articleId: string;
  sourceName: string;
  domain: string;
  tier: SourceTier;
  url: string;
  publishedAt: string;           // ISO-8601
  extractionStatus: 'FULL_TEXT' | 'PAYWALL_STUB' | 'RSS_ONLY' | 'BLOCKED_ROBOTS' | 'FETCH_ERROR';
  verbatimPassage: string | null;
}

export interface ExposureImpactCard {
  symbol: string;
  hopCount: 0 | 1 | 2;
  exposureScore: number;
  pathLabels: string[];
  mechanismSummary: string;
  marketSession: MarketSessionState;
  timingState: TimingState;
  priceNative: number | null;
  priceCurrency: 'USD' | 'CAD' | null;
  priceCad: number | null;
  deltaSinceWirePct: number | null;
  intradayZScore: number | null;
  relativeVolume: number | null;
  quoteLagSec: number | null;
  quoteDelayWarning: boolean;
  peadWatch: boolean;
}

export interface VerifiedStoryCluster {
  clusterId: string;
  headline: string;
  verificationTier: VerificationTier;
  verificationScore: number;     // 1.00..10.00
  roundedScore: number;          // 1..10
  paywallLimited: boolean;
  firstSeenAt: string;
  lastSeenAt: string;
  wireAnchorAt: string | null;
  sources: ClusterSourceChip[];
  audit: VerificationAuditJson;
  confirmedFacts: Array<{
    statement: string;
    sourceIds: string[];
  }>;
  unverifiedOrSpeculativeClaims: Array<{
    statement: string;
    sourceIds: string[];
    forceDemotedReason?: string | null;
  }>;
  calmActionFraming: string;
  impacts: ExposureImpactCard[];
  aiDisclosure: 'ai_synthesized' | 'deterministic_extractive';
  // NOTE: Intentionally omits synthesisModel / raw LLM telemetry from user-facing contract
}

export interface VerifyCheckRequest {
  input: string;                 // URL or rumor text (max 1500 chars)
  title?: string;                // Optional share_target title
}

export interface VerifyCheckResponse {
  mode: 'url_inspected' | 'claim_matched' | 'uncorroborated_claim';
  matchedCluster: VerifiedStoryCluster | null;
  inspectedUrl?: {
    canonicalUrl: string;
    domain: string;
    sourceTier: SourceTier;
    extractionStatus: ClusterSourceChip['extractionStatus'];
    title: string | null;
    excerpt: string | null;
    robotsAllowed: boolean;
    ssrfBlockedReason?: string | null;
  };
  verificationTier: VerificationTier;
  verificationScore: number;
  roundedScore: number;
  audit: VerificationAuditJson;
  relatedSources: ClusterSourceChip[];
  impacts: ExposureImpactCard[];
  checkedAt: string;
}
```
- `account.ts` (exported from `packages/shared/src/index.ts`):
```ts
export interface SessionInfo {
  publicId: string;
  isCurrent: boolean;
  deviceLabel: string;
  browserLabel: string;
  ipPrefix: string | null;
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
}

export interface AccountExportV1 {
  schemaVersion: 1;
  exportedAt: string;
  username: string;
  settings: Pick<
    AppSettings,
    | 'theme'
    | 'customTheme'
    | 'contrastLevel'
    | 'colorblindPalette'
    | 'density'
    | 'reducedMotionOverride'
    | 'primaryCurrency'
    | 'defaultChartRange'
    | 'alertMinTier'
    | 'quietHoursEnabled'
    | 'quietHoursStartEt'
    | 'quietHoursEndEt'
    | 'quietHoursAllowCritical'
  >;
  watchlist: WatchlistItem[];
  portfolio: PortfolioPosition[];
  watchTopics: CustomWatchTopic[];
  alertRules: AlertRule[];
}

export interface AccountImportSummary {
  dryRun: boolean;
  addedWatchlist: number;
  updatedWatchlist: number;
  addedPositions: number;
  updatedPositions: number;
  addedTopics: number;
  addedAlertRules: number;
  settingsUpdated: boolean;
}
```
- Updates to `packages/shared/src/types/user.ts` & `ws.ts`:
  - Remove `DiscordAlertProfile`, `DiscordCategoryToggles`, `HomepageSectionId`, `HomepageLayoutConfig`, `overviewBubbleCount`, `overviewBubbleSymbols`, `discordAlertProfile`, `discordCategories`, `notifyDiscord`, `discordMessageId`, `discordChannelId`, `discordEnabled`, `discordConnected`, `discordLatencyMs`.
  - Add `alertMinTier: 'confirmed' | 'corroborated' | 'single_source' | 'off'` to `AppSettings`.
  - Add `memoryCapBytes: number`, `feedCircuits: FeedCircuitStatus[]` to `ServerHealthMetrics`.
  - Add `{ type: 'cluster_verified'; timestamp: string; data: VerifiedStoryCluster }`, `{ type: 'feed_health'; timestamp: string; data: FeedCircuitStatus[] }`, `{ type: 'session_revoked'; timestamp: string; reason: string }` to `WsServerMessage`.

---

### 5.2 Backend Engine Deep Modules (`apps/backend/src/engine/*`)

Seven deep modules with narrow interfaces, zero speculative wrappers:

1. **`src/engine/ingest/poller.ts`** — Feed Registry, Conditional GET & Circuit Breakers
   - Parses RSS/Atom/JSON feeds via `feedsmith@^3.0.0` (always strips `<!DOCTYPE ...>` before XML parsing; root `package.json` `overrides` pins `fast-xml-parser >= 5.3.6` for CVE-2026-26278).
   - **US + CA + Macro Sources:**
     - SEC EDGAR (`company_tickers_exchange.json`, Atom firehose, submissions `CIK{10}.json`, Form 8-K, Form 4, Form 6-K/40-F for interlisted TSX majors; shared conservative token bucket `<= 5 req/s`, mandatory `SEC_EDGAR_USER_AGENT`).
     - Canada TSX/TSXV 4-source mosaic (NO SEDAR+ scraping): TMX Newsfile (`Last25Stories` + sector feeds, 120s), GlobeNewswire Canada (`country/Canada`, `orgclass/1`, `subjectcode/27`, `subjectcode/12`, 120s), PR Newswire/CNW, CIRO halts (`ciro.ca/newsroom/halts-and-resumptions` + targeted CA query).
     - US Halts: `nasdaqtrader.com/rss.aspx?feed=tradehalts` (strict max `1 req / 60s`).
     - Central Banks: Fed (`press_all.xml`, `press_monetary.xml`, `speeches.xml`), BoC (`utility/news/feed/`, `content_type/press-releases/feed/`), ECB (`rss/press.html`, `mid.ecb.europa.eu/rss/mid.xml`).
     - Finnhub free tier (optional `FINNHUB_API_KEY`, capped 55/min, `/company-news`, `/news?category=general`; never `/stock/candle`).
     - GDELT dual-mode: DOC 2.0 max `1 req / 15m`, assert `content-type` includes `application/json` before `JSON.parse()`; 2 consecutive `429`/non-JSON -> 60-min `OPEN` circuit -> fallback `data.gdeltproject.org/gdeltv2/lastupdate.txt` streaming `.gkg.csv.zip`/`.export.CSV.zip`.
     - Tier-1 Editorial RSS (BBC, Reuters/AP syndications, WSJ/FT/Bloomberg stub-only RSS) & Google News RSS (lazy `batchexecute` `Fbv4je` decode strictly capped at `20/hour` in `api_quota_ledger` for emerging high-impact clusters only).
   - Per-source circuit-breaker FSM (`CLOSED -> OPEN -> HALF_OPEN -> CLOSED`) persisted in `feed_sources` and broadcast via `feed_health` WS/SSE event to power the quiet degraded-feed pill & `AdminServerHealthTab`.

2. **`src/engine/extract/safeExtractor.ts`** — Defensive SSRF-Safe Article Extractor
   - Dedicated `undici.Agent` (never calls `setGlobalDispatcher`).
   - 7 mandatory controls:
     1. WHATWG URL parse (`http:`/`https:` only, reject userinfo, ports `"" | "80" | "443"` only).
     2. Pre-connect literal IP rejection via `net.isIP()` + `net.BlockList`.
     3. Socket-pinned `connect: { lookup: safeLookup, autoSelectFamily: true }` checking **every** resolved IPv4/IPv6 address against full RFC1918, loopback, link-local, CGNAT (`100.64.0.0/10`), multicast, IPv6 ULA (`fc00::/7`), IPv4-mapped IPv6, and non-`2000::/3` ranges.
     4. `redirect: 'manual'`, max 5 hops, re-validate every `Location`, strip `Cookie`/`Authorization` cross-origin, block `https -> http` downgrade.
     5. `AbortSignal.timeout(10_000)` + post-decompression stream byte counter hard-capped at `3,145,728` bytes (3 MiB).
     6. `robots-parser@^3.1.2` cached 24h in `robots_cache`, minimum `2,000 ms` same-host crawl delay.
     7. Concurrency semaphore: 4 global / 1 per host.
   - Hard-paywall skip list (`wsj.com`, `ft.com`, `bloomberg.com`, `barrons.com`, `economist.com`): never retry 401/402/403/451; classify immediately as `PAYWALL_STUB`.
   - Extraction chain: `linkedom@^0.18.15` + `@mozilla/readability@^0.6.0`; fallback to `defuddle/node` (`defuddle@^0.19.13`, `useAsync: false`, stripping `srcset` attributes first for bug #571) only if Readability returns null, `< 100` words, or an earnings wire `<table>`.
   - Paywall detection (`PAYWALL_STUB`): HTTP 401/402/403/451, JSON-LD `isAccessibleForFree === false`, extracted word count `< 35%` of JSON-LD `wordCount`, or paywall banner regex.

3. **`src/engine/cluster/dedupAndCluster.ts`** — Syndication Collapse & ONNX Semantic Clustering
   - **Stage 1 Lexical Cascade:**
     - URL canonicalization (strip `utm_*`, `guccounter`, `oc`, `ncid`, `sref`, prefer `<link rel="canonical">`) + SHA-256 over normalized main text.
     - Wire dateline extraction (`BUSINESS_WIRE`, `GLOBENEWSWIRE`, `PRN`, `NEWSFILE`, `CNW`, `REUTERS`, `AP`) + strip portal title suffixes (`- Yahoo Finance`, `| Reuters`, etc.).
     - 5-word shingles -> 128-permutation MinHash (`Uint32Array(128)`, 512B) + dual LSH band indices (`b=16, r=8` ~0.71 & `b=32, r=4` ~0.42).
     - Collapse as syndication if: (a) both `>= 120` words and `J_5 >= 0.65` or `C_5 >= 0.80`; (b) both stubs share `wire_origin_tag` within 24h and headline 3-shingle Jaccard `>= 0.85`; (c) exact normalized headline within 12h with `>= 1` known syndication portal (`finance.yahoo.com`, `msn.com`, `investing.com`, `benzinga.com`, `morningstar.com`).
   - **Stage 2 Local ONNX Embeddings (Singleton Queue):**
     - Single module-scoped pipeline (`Xenova/bge-small-en-v1.5`, `dtype: 'q8'`, `pooling: 'cls'`, `normalize: true`), **never recreated** (prevents `onnxruntime-node` issue #25325 leak).
     - `session_options: { enableCpuMemArena: false, enableMemPattern: false, executionMode: 'sequential', interOpNumThreads: 1, intraOpNumThreads: Math.max(1, Math.floor(os.cpus().length * 0.35)) }`, concurrency = 1 serial queue.
     - Uniform embedding input: `[${tickersOrMacro}] ${title}. ${first2To3SentencesMax500Chars}`.
     - Pure JS `Float32Array` dot product over rolling 48h window (`<= 2,000` vectors); ALWAYS reconstruct BLOBs via `new Float32Array(u8.buffer, u8.byteOffset, u8.byteLength / 4)`.
     - **3 Merge Guards:** (1) Time Gate (`|ts - last_ts| <= 48h` & `|ts - first_ts| <= 72h`), (2) Similarity + Entity Gate (`cos >= 0.86` OR `cos >= 0.81 && entityJaccard >= 0.25`), (3) Anchor Medoid (`cos(v, anchor) >= 0.81`) + `partition_key` (`FED` | `BOC` | `ECB` | `null`).

4. **`src/engine/verify/scoreCluster.ts`** — Deterministic 1–10 Verification Formula + `checkRumorOrUrl()`
   - Directed provenance graph from outbound `<a href>` in first 5 paragraphs + lexical attribution patterns in headline/first 400 words + DFS cycle detection (`circular_loop` / `social_echo`).
   - Exact deterministic formula:
     - `base = 1.0`
     - `S_reg = hasReg ? 5.5 : 0`
     - `S_wire = hasWire ? (hasReg ? 0.5 : 4.0) : 0`
     - `S_ed`: independent pool (`alpha >= 0.55`) sorted desc by `w_i * alpha_i`, decayed by `RANK_DECAY = [1.0, 0.78, 0.55, 0.30, 0.15]` (tail `0.05`). Tier weights: `EDITORIAL_T1=3.2`, `EDITORIAL_T2=1.8`, `SECONDARY_TRADE=0.65`, `UNVERIFIED_SOCIAL=0.20`. Alphas: `INDEPENDENT_FULLTEXT=1.0`, `PAYWALL_STUB_FIRST=0.85`, `PAYWALL_STUB_FOLLOWUP=0.60`, `SECONDARY_ATTRIBUTION=0.15`, `CIRCULAR_OR_RUMOR_ECHO=0.0`.
     - `S_sec = Math.min(0.45, sum(0.15 * Math.min(w_k, 1.80)))`
     - Penalties: `P_circ = 1.5`, `P_anon = 0.6` (only if `!hasReg && !hasWire && indepEditorial.length > 0 && allAnon`), `P_promo = 1.5` (if all wires promo/lawfirm).
     - **5 Hard Epistemic Caps** before `[1.00, 10.00]` clamp:
       1. `officialDenial -> <= 2.0`
       2. `!hasReg && !hasWire && nIndepT12 === 0 -> <= 2.5`
       3. `!hasReg && !hasWire && nIndepT12 < 2 -> <= 5.5`
       4. `!hasReg -> <= 8.5`
       5. `hasReg && nIndepT12 < 2 -> <= 9.0`
     - **4-Tier Categorical Mapping:**
       - `confirmed`: `finalScore >= 8.0` (requires `PRIMARY_REGULATORY` or `>= 2` independent Tier-1/Wire corroborations reaching >= 8.0)
       - `corroborated`: `5.5 <= finalScore < 8.0`
       - `single_source`: `3.0 <= finalScore < 5.5`
       - `unverified_disputed`: `finalScore < 3.0` OR `officialDenial` OR `circularLoop`
     - **8 Calibrated Unit Test Fixtures:** Must match exact scores `1.00, 2.50, 3.50, 3.57, 5.00, 6.50, 7.38, 10.00` (tolerance `±0.01`).
   - **`POST /api/verify/check`** (`routes/verify.ts`): Mounted in `routeWiring.ts` **after** `createAccessGateMiddleware`, `createSessionMiddleware`, and `createApprovalGateMiddleware` (same auth boundary as `/api/market/*`, `/api/news/*`, and owner routes — blocks unauthenticated/unapproved remote callers with `401`/`403` while preserving direct-LAN owner access). Additionally rate-limited (15 req / 15m per IP/user) and Zod 4-validated via `VerifyCheckRequest`. If URL -> run `safeExtractor` -> embed & match active clusters OR score standalone; if text -> embed & cosine-search rolling 48h clusters (`>= 0.78`) -> return matched cluster or `uncorroborated_claim` (`1.00`, `unverified_disputed`) with zero fabricated sources.

5. **`src/engine/market/exposureMapper.ts`** — 2-Hop US & Canadian (`.TO`) Exposure Graph
   - Seeds `macro_factors`, `ticker_profiles`, and `exposure_edges` on init (idempotent `ON CONFLICT DO UPDATE`).
   - Verified Canadian ETF look-through baselines:
     - **`XEQT.TO`:** `44.65%` US (`XTOT 31.30%` + `ITOT 13.35%`), `25.92%` CA (`XIC`), `24.41%` Intl (`XEF`), `4.95%` EM (`XEC`), `0.07%` Cash; `is_fx_hedged = 0` (~74% unhedged FX).
     - **`VFV.TO`:** `100%` US (`VOO`), `0%` CA; `is_fx_hedged = 0` (100% USD-unhedged).
   - Computes Hop-0 direct tickers, Hop-1 macro/sector (`cos >= 0.82` against `macro_factors`), Hop-2 supply-chain (`lambda_sc = 0.70`) & ETF look-through (`weight * parentImpact`), plus FX exposure on `BOC_POLICY_RATE` / `FED_FUNDS` / `USDCAD`.

6. **`src/engine/market/timingClassifier.ts`** — Intraday Market Clocks & 9-Priority Timing State
   - Market clocks:
     - **US 23/5 (Dec 2026 schedule):** `9:00 PM–4:00 AM ET` (`OVERNIGHT_23_5`), `4:00–9:30 AM` (`PRE_MARKET`), `9:30 AM–4:00 PM` (`RTH`), `4:00–8:00 PM` (`AFTER_HOURS`), `8:00–9:00 PM` & Fri 8 PM–Sun 9 PM (`CLOSED`).
     - **TSX (`.TO`):** `9:30 AM–4:00 PM ET` (`RTH`) only; all other times `CLOSED`.
   - Yahoo v8 chart fetch gated to `verification_score >= 4.0`, `User-Agent: Mozilla/5.0`, 60s TTL cache.
   - `quote_lag_sec = Math.floor(Date.now() / 1000) - meta.regularMarketTime`; if `> 180` during `RTH`, set `quote_delay_warning = true` and **prohibit** `EARLY_UNPRICED`.
   - Implements the exact 9-priority Timing State Classifier (`HALTED_PENDING_NEWS`, `MARKET_CLOSED_PENDING_OPEN`, `UNVERIFIED_RUMOR_OVERREACTION`, `EARLY_UNPRICED`, `ACTIVELY_REACTING`, `LIKELY_PRICED_IN` [with `pead_watch` strictly as post-catalyst volatility indicator], `NO_MATERIAL_REACTION_OR_PRICED_PRIOR`).

7. **`src/engine/llm/synthesizeCluster.ts`** — Zod 4 Synthesis, ForceBench Gate & Zero-LLM Fallback
   - Uses `@google/genai@^2.32.0` + `zod@^4.6.7` native `z.toJSONSchema(ClusterSynthesisSchema)`.
   - Env-configurable models: `GEMINI_LITE_MODEL` (default `gemini-3.5-flash-lite`, `thinking_level: 'minimal'`) and `GEMINI_STRONG_MODEL` (default `gemini-4-hydrogen`, `thinking_level: 'low'`, escalate strictly when `V >= 7.0 && |z| >= 2.0`), `maxOutputTokens: 2048`. **NEVER** send `temperature`, `topP`, or `topK`.
   - Closed-world `SOURCES` packet (`S1..Sk`); zero LLM-authored URLs (citations are hydrated purely from SQLite by `sourceId`, discarding any unknown ID).

### 5.3 Locked Zod 4 Synthesis Schema & ForceBench Post-Check

```ts
import { z } from 'zod';

export const ConfirmedFactSchema = z.strictObject({
  statement: z.string().min(10).max(280),
  sourceIds: z.array(z.string().regex(/^S\d+$/)).min(1).max(6),
});

export const UnverifiedClaimSchema = z.strictObject({
  statement: z.string().min(10).max(280),
  sourceIds: z.array(z.string().regex(/^S\d+$/)).min(1).max(6),
});

export const ImpactMechanismSchema = z.strictObject({
  symbol: z.string().min(1).max(20),
  mechanism: z.string().min(10).max(240),
  sourceIds: z.array(z.string().regex(/^S\d+$/)).min(1).max(4),
});

export const ClusterSynthesisSchema = z.strictObject({
  headline: z.string().min(10).max(140),
  confirmedFacts: z.array(ConfirmedFactSchema).max(5),
  unverifiedOrSpeculativeClaims: z.array(UnverifiedClaimSchema).max(5),
  impactMechanisms: z.array(ImpactMechanismSchema).max(6),
  calmActionFraming: z.string().min(15).max(260),
});
```

**Deterministic Post-LLM Gates (mandatory before persisting):**
1. **Closed-World Source Hydration:** Reject/drop any `sourceId` not present in the input `S1..Sk` map; if a `confirmedFact` has 0 valid `sourceIds`, drop it.
2. **ForceBench Lexical Linter:** Scan every `confirmedFact.statement` against source texts and cluster verification tier:
   - If cluster lacks `PRIMARY_REGULATORY` and `ISSUER_WIRE` AND statement uses absolute certainty verbs (`confirmed`, `officially`, `announced definitively`, `proved`, `will definitely`) OR cites only `UNVERIFIED_SOCIAL`/`SECONDARY_TRADE` -> **demote** the item into `unverifiedOrSpeculativeClaims` with `forceDemotedReason: 'Overstated certainty relative to source evidence'`.
3. **Advice-Blocker Regex:** Scan `calmActionFraming` & all `impactMechanisms` against:
   `/\b(?:strong buy|buy now|sell immediately|short this|load up on|guaranteed gain|price target of|must buy|dump your shares)\b/i`
   On match -> replace `calmActionFraming` with the deterministic calm framing template for that `timingState`.
4. **Zero-LLM Deterministic Fallback Renderer:** On Gemini `429`, `403`, timeout, quota cap exhaustion, or missing `GEMINI_API_KEY`, synthesize directly from top-tier article titles/excerpts + exposure graph rationales + timing state template and mark `aiDisclosure: 'deterministic_extractive'`.

---

## 6. Calm 4-Tab Wealthsimple Shell, Trust UX & AC-01..AC-22 Matrix

### 6.1 Primary Information Architecture (AC-16)
Four calm primary destinations inside `<nav aria-label="Primary">` using `<a aria-current="page">` (mobile bottom bar with vertically stacked icon + 1-word label, `>= 44px`/`48px` tap targets; slim desktop left rail; zero primary hamburger; zero `role="tablist"`):
1. **`Feed` (`/`)**: Verified story clusters ranked by portfolio/watchlist relevance + recency. Sticky utility strip shows quiet **Degraded Feed Pill** (only when `>= 1` circuit breaker is `OPEN`), **1-Tap Privacy Mode Toggle** (AC-14), and **USD/CAD Toggle**. Scrolled feed buffers incoming live clusters into a sticky `"N new updates"` pill (AC-13).
2. **`Stocks` (`/stocks`, `/stocks/:symbol`)**: Unified Watchlist + Portfolio Holdings (dual USD/CAD with zero-fake-data null safety and Privacy Mode masking) + tap-through Stock Detail (Historical Chart, Position editor, Active Verification Stories, folded SEC 8-K & Form 4 Filings accordion).
3. **`Verify` (`/verify`)**: On-demand rumor / URL / pasted headline verifier wired to `POST /api/verify/check` + Android PWA manifest `share_target` (`GET /verify?title=...&text=...&url=...`).
4. **`Settings` (`/settings`, `/admin` nested inside Settings)**: Clean grouped sections:
   - **Account & Sessions** (Username change with 30-day cooldown, Active Sessions list + revoke / revoke-others, Export JSON/CSV, Import JSON with dry-run preview, Self-Service Delete Account).
   - **Appearance** (Built-in palettes + **Custom Theme Studio** [locked KEEP], Contrast, Colorblind Palette, Density, Reduced Motion, Keyboard Shortcuts toggle).
   - **Market & Alerts** (Primary Currency USD/CAD, Alert Minimum Verification Tier default `Corroborated`, Quiet Hours, In-App Alerts Inbox).
   - **Install & Offline** (Platform-branched install guide: Chromium `beforeinstallprompt`, iOS Safari 3-step + storage-isolation note, Firefox Android).
   - **Admin Portal** (Admin-only link -> `/admin`: Waitlist Approvals, Activity Logs, `AdminServerHealthTab` with 2G RAM gauge, feed circuit breakers, hot backup, and `/run/meridian-host/control.sock` hardware/service controls).

### 6.2 Epistemic Trust UX & Orthogonal OKLCH Tokens (AC-18, AC-19)
Add 4 non-P&L semantic badge token groups to `tokens/` and `apps/web/src/styles/tokens.css` (strictly orthogonal to Gain green / Loss red AND Blue/Orange colorblind P&L mode, meeting WCAG AA / APCA across light, dark, OLED, and High Contrast):
- **`Confirmed`** (`--epistemic-confirmed-*`): Slate-blue (`oklch(0.48 0.11 245)` light / `oklch(0.76 0.10 245)` dark) + `ShieldCheck` icon.
- **`Corroborated`** (`--epistemic-corroborated-*`): Deep indigo-teal (`oklch(0.47 0.11 205)` light / `oklch(0.75 0.10 205)` dark) + `Layers` icon.
- **`Single Source`** (`--epistemic-single-*`): Neutral slate-gray (`oklch(0.46 0.015 260)` light / `oklch(0.74 0.015 260)` dark) + `Radar` icon.
- **`Unverified / Disputed`** (`--epistemic-unverified-*`): Warm ochre-amber (`oklch(0.54 0.14 78)` light / `oklch(0.80 0.13 82)` dark) + `AlertTriangle` icon.

**Level-1 Story Card Layout (every single card, zero exceptions):**
1. Top row: Epistemic 4-tier badge + rounded score (`Confirmed · 9/10`) + `Paywall-Limited Inspection` micro-pill (if `paywallLimited`) + immediately visible AI disclosure tag (`AI Summary` or `Direct Extractive`, never hover-only, zero first-person voice).
2. Direct clickable primary source chips **above** summary (`SEC 8-K · 14:02 ET ↗`, `Reuters · 14:08 ET ↗`) — clicking opens in-place verbatim quote preview popover with `"Open original ↗"`.
3. Headline + concise 2-line Confirmed Fact summary + affected holding pills (`NVDA · Actively Reacting`, `XEQT.TO · 2-hop US Equity`).
4. **Level-2 Tap-to-Open Drawer (`?story=<clusterId>`):** `<dialog>` / `CloseWatcher` + swipe-down on iOS, full 1–10 Nutrition Label audit table (base + regulatory + wire + editorial + penalties + hard caps), Confirmed Facts vs. Unverified/Speculative Claims split (showing any ForceBench demotion note), verbatim passages, 2-hop exposure breakdown, timing state & calm monitoring framing.

### 6.3 AC-01 through AC-22 Traceability Matrix

| AC | Requirement Summary | Primary Implementation Files | Verification |
|----|---------------------|------------------------------|--------------|
| AC-01 | `PRAGMA foreign_keys = ON` + boot assert `=== 1`; zero `INSERT OR REPLACE` on parents | `storage/db.ts`, `storage/migrations.ts` | Phase 1 & 3 unit tests |
| AC-02 | Immutable `users.id` FK; RFC 8265 PRECIS `username_canonical` unique | `storage/migrations.ts`, `utils/precis.ts`, `repos/userAccountRepo.ts` | Phase 3 unit tests |
| AC-03 | `PATCH /api/account/username` w/ reserved blocklist, 30d cooldown, quarantine, audit log | `routes/account.ts`, `repos/userAccountRepo.ts` | Phase 3 integration test |
| AC-04 | `POST /api/auth/logout` -> `204` + expiring host-only cookie + `Clear-Site-Data: "cache", "cookies"` | `routes/auth.ts` | Phase 3 integration + E2E #4 |
| AC-05 | `GET /api/sessions`, `DELETE /api/sessions/:publicId`, `POST /api/sessions/revoke-others` + UA-CH + 5m throttle + step-up | `routes/account.ts`, `repos/userAccountRepo.ts`, `bootstrap/securityMiddleware.ts` | Phase 3 integration + E2E #4 |
| AC-06 | Session-scoped WS (`1008`) & SSE (`session_revoked`) teardown; Origin check; `<=64KB`; `perMessageDeflate: false`; 30m sweep | `realtime/hub.ts`, `bootstrap/realtimeUpgrade.ts` | Phase 3 WS/SSE tests |
| AC-07 | Root `BroadcastChannel` (+ `localStorage` fallback) logout -> close streams, `queryClient.clear()`, SW `LOGOUT` purge, `/login` | `apps/web/src/lib/sessionBroadcast.ts`, `hooks/useAuth.ts`, `sw.ts` | Phase 4 unit + E2E #4 |
| AC-08 | Self-service account delete (step-up + typed confirm, `BEGIN IMMEDIATE` cascade, WS/SSE close, FK check empty) | `routes/account.ts`, `repos/userAccountRepo.ts`, `SettingsAccountSection.tsx` | Phase 3 integration + E2E #4 |
| AC-09 | `GET /api/account/export.json`, `POST /api/account/import` (v1 Zod discriminated union + `dryRun`), `GET /api/account/export.csv` (RFC 4180 + OWASP WSTG formula neutralization) | `routes/account.ts`, `utils/csvExport.ts`, `packages/shared/src/types/account.ts` | Phase 3 unit/integration + E2E #4 |
| AC-10 | `<dialog>`/`CloseWatcher` + Escape/backdrop/swipe-down; URL-synced `?story=<id>` + Navigation API smart Back | `design-system/AppSheet.tsx`, `hooks/useStoryDrawer.ts` | Phase 4 unit + E2E #2 & #3 |
| AC-11 | `viewport-fit=cover`, zoomable, zero `black-translucent`+`100dvh`, single shell-edge `bottom: env(safe-area-inset-bottom, 0px)`, standalone detect | `apps/web/index.html`, `styles/tokens.css`, `components/layout/AppShell.tsx` | Phase 4 + E2E #2 |
| AC-12 | Global `visualViewport` rAF `--keyboard-inset` & `--vv-height` + 140ms iOS blur heal; `pointer: coarse` `>= 16px` inputs | `apps/web/src/hooks/useVisualViewport.ts`, `styles/tokens.css` | Phase 4 unit + E2E #2 |
| AC-13 | Data router (`createBrowserRouter`) + `<ScrollRestoration getKey={l => l.pathname} />`, `gcTime >= 5m`, virtualizer `sessionStorage` cache, `"N new updates"` pill, 250–500ms batched quote ticks (`aria-live="off"`) | `main.tsx`, `App.tsx`, `lib/queryClient.ts`, `features/feed/FeedPage.tsx`, `hooks/useLiveQuotes.ts` | Phase 4 unit + E2E #2 |
| AC-14 | Global 1-tap Privacy Mode masking personal `$`/shares/cost basis across routes with `aria-hidden` + `sr-only` (public prices/% visible) | `hooks/usePrivacyMode.ts`, `components/common/PrivacyValue.tsx`, `AppShell.tsx` | Phase 4 unit + E2E #2 |
| AC-15 | TanStack Query `offlineFirst`, verified `HEAD /api/health` offline probe, Firefox SSE `CLOSED` reconnect, synchronous `navigator.share()` + clipboard fallback | `lib/queryClient.ts`, `hooks/useOnlineStatus.ts`, `hooks/useLiveQuotes.ts`, `lib/share.ts` | Phase 4 unit + E2E #5 |
| AC-16 | Calm 4-destination shell (`Feed`, `Stocks`, `Verify`, `Settings`) inside `<nav aria-label="Primary">` with `<a aria-current="page">` | `components/layout/AppShell.tsx`, `src/routes.ts` | Phase 4 + E2E #1 & #2 |
| AC-17 | Zero-to-value starter packs, `"Sample Mode · Clear anytime"` badge, import CTA, zero first-launch install/push prompts, platform-branched install guide | `features/stocks/EmptyPortfolioState.tsx`, `features/settings/InstallGuideSection.tsx` | Phase 4 + E2E #1 |
| AC-18 | 100% cards show non-P&L 4-tier badge + rounded 1–10 score; zero untagged cards; default alerts strictly Confirmed/Corroborated or price thresholds | `components/feed/VerificationBadge.tsx`, `components/feed/StoryCard.tsx`, `tokens/` | Phase 4 + E2E #3 |
| AC-19 | Immediate AI disclosure, zero first-person voice, Level-2 Nutrition Label drawer, source chips above summary -> verbatim preview + `"Open original ↗"` | `components/feed/StoryCard.tsx`, `components/feed/StoryDetailDrawer.tsx` | Phase 4 + E2E #3 |
| AC-20 | Legacy UI redirects + one-time toast; deleted APIs `410 Gone`; `injectManifest` `NavigationRoute` denylist inside `sw.ts` (`/^\/api\//`, `/^\/auth\//`, `/^\/ws\b/`, file extensions); `registerType: 'prompt'`; `no-cache` on `index.html`/`sw.js`; `vite:preloadError` single-reload guard | `App.tsx`, `routes.ts`, `vite.config.ts`, `sw.ts`, `main.tsx`, `bootstrap/routeWiring.ts` | Phase 4 + E2E #5 |
| AC-21 | Synchronous `migrateLocalStorage()` pre-render; SW `activate` cache prune + `purgeOnQuotaError`; SQLite pre-migration `VACUUM INTO` + safe rebuild + FK check | `lib/storageMigration.ts`, `sw.ts`, `storage/migrations.ts` | Phase 3, 4 & E2E #5 |
| AC-22 | Typed `src/routes.ts` & `src/shortcuts.ts` (WCAG 2.1.4 suppression + Settings disable toggle); 5 isolated Playwright E2E journey suites | `src/routes.ts`, `src/shortcuts.ts`, `apps/web/e2e/journeys/*.spec.ts` | Phase 5 full E2E |

---

## 7. Five Independent, Shippable Execution Phases

Create branch `git checkout -b feat/meridian-v2-restructure` from `d569c13` before starting Phase 1. Each phase must build and pass all its verification commands cleanly before starting the next phase.

---

### Phase 1: Architecture Split, Discord Removal, ARCH-01..04, 2G Cap, Admin Health & FX Switch

**Goal:** Eliminate Discord completely, pay down all 8 `lint-arch` baseline items, split `sqlite.ts` and `app.ts`, enable Helmet CSP + conditional HSTS, raise systemd cap to 2G (with `meridian-install-unit.sh` in lockstep), switch FX priority to Yahoo-first, and upgrade/prune backend packages.

**Exact Files to Create:**
- `apps/backend/src/storage/db.ts`
- `apps/backend/src/storage/migrations.ts`
- `apps/backend/src/storage/repos/marketRepo.ts`
- `apps/backend/src/storage/repos/newsEngineRepo.ts`
- `apps/backend/src/storage/repos/filingsRepo.ts`
- `apps/backend/src/storage/repos/userAccountRepo.ts`
- `apps/backend/src/storage/repos/ownerStateRepo.ts`
- `apps/backend/src/bootstrap/securityMiddleware.ts`
- `apps/backend/src/bootstrap/realtimeUpgrade.ts`
- `apps/backend/src/bootstrap/serviceWiring.ts`
- `apps/backend/src/bootstrap/routeWiring.ts`

**Exact Files to Edit:**
- `package.json` (add `"overrides": { "fast-xml-parser": ">=5.3.6" }`)
- `packages/shared/package.json` (add `"dependencies": { "zod": "^4.6.7" }` so shared schemas & backend resolve a single hoisted Zod 4)
- `apps/backend/package.json` (remove `discord.js`, `@resvg/resvg-js`; upgrade `zod@^4.6.7`, `@google/genai@^2.32.0`; add `feedsmith@^3.0.0`, `linkedom@^0.18.15`, `@mozilla/readability@^0.6.0`, `defuddle@^0.19.13`, `robots-parser@^3.1.2`, `undici`, `@huggingface/transformers@^4.3.2`)
- `packages/shared/src/types/user.ts`, `packages/shared/src/types/news.ts`, `packages/shared/src/types/ws.ts`, `packages/shared/src/index.ts` (remove Discord types/fields, add `memoryCapBytes`, `feedCircuits`, `SEC_13F_LAG_NOTICE`)
- `apps/backend/src/storage/sqlite.ts` (thin facade + FK read-back assert)
- `apps/backend/src/app.ts` (thin assembler)
- `apps/backend/src/index.ts`, `apps/backend/src/config.ts` (remove Discord config; add `hostHelperSocket`, `embedModel`, `geminiLiteModel`, `geminiStrongModel`)
- `apps/backend/src/types/container.ts` (remove `DiscordBotService`)
- `apps/backend/src/services/hostHealthService.ts` (inject `socketPath` from config -> fixes lint-arch #8)
- `apps/backend/src/pipelines/news/tagger.ts` (replace 5 dynamic `RegExp`s -> fixes lint-arch #1–5; remove deprecated `temperature: 0`)
- `apps/backend/src/pipelines/news/service.ts` & `apps/backend/src/routes/news.ts` (move FMP import to service -> fixes lint-arch #6; replace deprecated `parsed.error.flatten()` with `z.flattenError(parsed.error)`)
- `apps/backend/src/routes/smartMoney.ts` (import `SEC_13F_LAG_NOTICE` from `@meridian/shared` -> fixes lint-arch #7; replace `.flatten()` with `z.flattenError()`)
- `apps/backend/src/routes/triage.ts` (`POST /api/triage/test-discord` -> `410 Gone`; replace `.flatten()` with `z.flattenError()`), `apps/backend/src/routes/owner.ts` (remove Discord settings + replace `.flatten()` with `z.flattenError()`), `apps/backend/src/routes/server.ts`
- `apps/backend/src/routes/admin.ts` & `apps/backend/src/routes/market.ts` (only if minimal Zod 4 compatibility tweaks are needed; note `routes/auth.ts` does not import `zod` and stays untouched)
- `apps/backend/src/services/ownerStateService.ts`, `apps/backend/src/pipelines/news/triage/{index,cooldown,dedup,geminiTriage}.ts`
- `apps/backend/src/adapters/fx/index.ts` & `apps/backend/src/adapters/fx/yahoo.ts` (Yahoo `USDCAD=X` primary + `User-Agent: Mozilla/5.0`)
- `apps/web/src/components/admin/AdminServerHealthTab.tsx` (2048MB cap, remove Discord, show feed circuit-breaker chips)
- `apps/web/src/features/settings/SettingsAlertsSection.tsx`, `SettingsPage.tsx`, `apps/web/src/lib/api.ts`, `apps/web/src/hooks/{useAlerts,useLiveQuotes,useTheme}.ts`, `apps/web/src/components/news/NewsCard.tsx`, `apps/web/src/features/{news/NewsPage,portfolio/PortfolioPage,stock-detail/StockDetailPage,watchlist/WatchlistAlertsPage}.tsx` (remove broken Discord property references so typecheck stays 100% green)
- `ops/meridian.service`, `ops/meridian-install-unit.sh`, `ops/deploy-ubuntu.sh`, `ops/ecosystem.config.cjs`, `ops/install-windows-task.ps1`, `.env.example`
- `scripts/lint-arch.mjs` (expand dynamic-regex rule to `engine/**`; update Discord secret remediation note), `scripts/lint-arch-baseline.json` (set to `[]`), `scripts/quickstart.mjs`, `scripts/smoke.mjs`, `scripts/auto-version.mjs`
- Existing unit tests & fixtures referencing removed Discord fields (`apps/backend/src/__tests__/{adminGate,auth,market,securityHardening,v2Core}.test.ts`, `packages/shared/src/__tests__/financial.test.ts`, `apps/web/src/__tests__/{charts,core,customThemeAndSettings,uxMotionOverhaul}.test.tsx`, `apps/web/e2e/fixtures/mockApi.ts`) + add LAN HTTP vs HTTPS HSTS/`upgrade-insecure-requests` test in `securityHardening.test.ts`

**Exact Files to Delete:**
- `apps/backend/src/discord/{bot,chartRenderer,commands,embeds,index,interactions,watchdog}.ts`

**Exact Files Forbidden to Touch in Phase 1:**
- `apps/backend/src/engine/**` (belongs to Phase 2)
- `apps/backend/src/routes/auth.ts` & `apps/backend/src/routes/account.ts` (belongs to Phase 3; verified `routes/auth.ts` does not import `zod`)
- `apps/web/src/components/glass/**`, `apps/web/src/features/home/**`, `apps/web/src/features/smart-money/**`, `apps/web/vite.config.ts`, `apps/web/index.html` (belongs to Phase 4)
- `apps/web/e2e/journeys/**` (belongs to Phase 5)

**Phase 1 Verification Commands (PowerShell 5.1):**
```powershell
npm install; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run build -w @meridian/shared; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run build; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
node scripts/lint-arch.mjs --no-baseline; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run test; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
```

> **MANDATORY PHASE 1 COMPLETION REMINDER (Before Merging Phase 1 to `master`):**
> In the Phase 1 completion report, explicitly remind the user to run the following one-time root command on `labserver` **before** merging/pushing Phase 1 to `master`, otherwise the existing `/usr/local/sbin/meridian-install-unit` (which checks `MemoryMax=350M`) will reject the updated `2G` unit during deploy:
> ```bash
> sudo install -o root -g root -m 0755 ops/meridian-install-unit.sh /usr/local/sbin/meridian-install-unit
> ```

---

### Phase 2: Verification & Market-Impact Engine (`src/engine/*`, `POST /api/verify/check`, Circuit Breakers)

**Goal:** Implement the complete deterministic verification, SSRF-safe extraction, local ONNX (`bge-small-en-v1.5` q8) clustering, 2-hop US/CA exposure mapping, intraday timing classifier, Zod 4 + ForceBench synthesis, feed circuit breakers, and `POST /api/verify/check` endpoint.

**Exact Files to Create:**
- `packages/shared/src/types/verification.ts`
- `apps/backend/src/engine/ingest/poller.ts` (includes US/CA/Macro feed registry, SEC EDGAR 8-K/Form 4/6-K/40-F + TMX Newsfile + GlobeNewswire CA + CIRO/NASDAQ halts + Central Banks + GDELT dual-mode + circuit-breaker FSM)
- `apps/backend/src/engine/extract/safeExtractor.ts`
- `apps/backend/src/engine/cluster/dedupAndCluster.ts`
- `apps/backend/src/engine/verify/scoreCluster.ts`
- `apps/backend/src/engine/market/exposureMapper.ts`
- `apps/backend/src/engine/market/timingClassifier.ts`
- `apps/backend/src/engine/llm/synthesizeCluster.ts`
- `apps/backend/src/routes/verify.ts` (`POST /api/verify/check`, `GET /api/feed/verified`, `GET /api/feed/verified/:clusterId`, `GET /api/feed/circuits`)
- `apps/backend/src/__tests__/verificationEngine.test.ts` (8 calibrated score fixtures, syndication collapse, ForceBench demotion, advice blocker, zero-LLM fallback, timing classifier 9 priorities + 180s quote lag guard, XEQT.TO/VFV.TO 2-hop exposure)
- `apps/backend/src/__tests__/ssrfExtractor.test.ts` (RFC1918/loopback/IPv6 ULA/redirect-downgrade/3 MiB cap/robots/paywall stub)

**Exact Files to Edit:**
- `packages/shared/src/index.ts` (export `verification.ts`)
- `packages/shared/src/types/ws.ts` (add `cluster_verified` & `feed_health` messages)
- `apps/backend/src/storage/migrations.ts` (add **Migration v4** DDL for the 11 engine tables, `user_version = 4`)
- `apps/backend/src/storage/repos/newsEngineRepo.ts` (implement CRUD + rolling 48h embedding scan + circuit-breaker state persistence + `api_quota_ledger`)
- `apps/backend/src/bootstrap/serviceWiring.ts`, `apps/backend/src/bootstrap/routeWiring.ts` (wire verification engine poller loop, circuit-breaker telemetry into `ServerHealthMetrics`, mount `/api/verify` & `/api/feed` strictly **after** `createAccessGateMiddleware`, `createSessionMiddleware`, and `createApprovalGateMiddleware` + add auth-boundary test in `verificationEngine.test.ts`)
- `apps/backend/src/routes/server.ts` (surface `feedCircuits` from engine poller)

**Exact Files Forbidden to Touch in Phase 2:**
- `apps/web/**` (no frontend changes in Phase 2)
- `apps/backend/src/routes/auth.ts` & `apps/backend/src/routes/account.ts` (Phase 3)
- `ops/**` (completed in Phase 1)

**Phase 2 Verification Commands:**
```powershell
npm run build -w @meridian/shared; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
node scripts/lint-arch.mjs --no-baseline; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run test -w @meridian/backend -- src/__tests__/verificationEngine.test.ts src/__tests__/ssrfExtractor.test.ts; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run test; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
```

---

### Phase 3: Account, Session & Data Ownership Lifecycle (AC-01..AC-09)

**Goal:** Deliver full account/session security, SQLite **Migration v5** FK cascades + Discord/homepage column drops, PRECIS canonical usernames, session-scoped WS/SSE revocation, self-service deletion, and versioned JSON/CSV export & idempotent import.

**Exact Files to Create:**
- `packages/shared/src/types/account.ts` (including shared Zod 4 `AccountExportV1Schema` discriminated union — uses `zod@^4.6.7` added to `packages/shared/package.json`)
- `apps/backend/src/utils/precis.ts` (RFC 8265 PRECIS `UsernameCaseMapped` canonicalizer + reserved-word blocklist)
- `apps/backend/src/utils/csvExport.ts` (RFC 4180 + OWASP WSTG formula neutralization on text columns only)
- `apps/backend/src/routes/account.ts` (`PATCH /api/account/username`, `GET /api/sessions`, `DELETE /api/sessions/:publicId`, `POST /api/sessions/revoke-others`, `DELETE /api/account`, `GET /api/account/export.json`, `GET /api/account/export.csv`, `POST /api/account/import`)
- `apps/backend/src/__tests__/accountLifecycle.test.ts` (AC-01..AC-09 full matrix: FK assert, PRECIS collisions, 30d rename cooldown + quarantine, `204` + `Clear-Site-Data` + cookie replay `401`, session-scoped WS `1008` & SSE `session_revoked`, atomic delete + `PRAGMA foreign_key_check` empty, JSON dry-run/import idempotency, CSV formula neutralization)

**Exact Files to Edit:**
- `packages/shared/src/index.ts` (export `account.ts`)
- `apps/backend/src/storage/migrations.ts` (add **Migration v5** 12-step safe rebuilds + pre-migration `VACUUM INTO` + `PRAGMA foreign_key_check`, `user_version = 5`)
- `apps/backend/src/storage/repos/userAccountRepo.ts` & `apps/backend/src/storage/repos/ownerStateRepo.ts`
- `apps/backend/src/routes/auth.ts` (`POST /api/auth/logout` -> `204` + `Clear-Site-Data: "cache", "cookies"` + session-scoped disconnect; attach UA-CH / UA device+browser metadata & `ip_prefix`; step-up reauth endpoint `POST /api/auth/reauth`)
- `apps/backend/src/realtime/hub.ts` & `apps/backend/src/bootstrap/realtimeUpgrade.ts` (session-scoped `disconnectSession`, Origin allowlist, `maxPayload=64KB`, `perMessageDeflate=false`, 30m periodic revalidation)
- `apps/backend/src/bootstrap/securityMiddleware.ts` (emit `Accept-CH: Sec-CH-UA, Sec-CH-UA-Mobile, Sec-CH-UA-Platform, Sec-CH-UA-Model`)
- `apps/backend/src/bootstrap/routeWiring.ts` (mount `/api/account` & `/api/sessions`)

**Exact Files Forbidden to Touch in Phase 3:**
- `apps/backend/src/engine/**` (completed in Phase 2)
- `apps/web/**` (Phase 4)
- `ops/**` (Phase 1)

**Phase 3 Verification Commands:**
```powershell
npm run build -w @meridian/shared; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
node scripts/lint-arch.mjs --no-baseline; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run test -w @meridian/backend -- src/__tests__/accountLifecycle.test.ts src/__tests__/auth.test.ts src/__tests__/securityHardening.test.ts; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
```

---

### Phase 4: Calm 4-Tab Wealthsimple Shell, Subtraction Hygiene, Verify Tab & PWA Ergonomics (AC-10..AC-21)

**Goal:** Rebuild the web UI into the calm 4-destination shell (`Feed`, `Stocks`, `Verify`, `Settings`), retire `components/glass/*` and removed widgets completely, implement epistemic 4-tier badges + Level-2 Nutrition Label drawer + Verify `share_target`, Privacy Mode, cross-tab `BroadcastChannel` logout, `migrateLocalStorage()`, Workbox `LOGOUT` purge, and full mobile PWA ergonomics.

**Exact Files to Create:**
- `apps/web/src/routes.ts` (typed route definitions + legacy redirect table + one-time toast copy)
- `apps/web/src/shortcuts.ts` (typed keyboard shortcuts with WCAG 2.1.4 editable-field suppression + Settings disable toggle)
- `apps/web/src/lib/storageMigration.ts` (`migrateLocalStorage()` synchronous pre-render allowlist pruner)
- `apps/web/src/lib/sessionBroadcast.ts` (`BroadcastChannel` + `localStorage` fallback cross-tab logout & cache purge)
- `apps/web/src/lib/share.ts` (synchronous `navigator.share()` with clipboard fallback & silent `AbortError`)
- `apps/web/src/sw.ts` (Workbox `injectManifest` SW: `precacheAndRoute(self.__WB_MANIFEST)`, `NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/api\//, /^\/auth\//, /^\/ws\b/, /\/[^/?]+\.[^/]+$/] })`, `NetworkOnly` for private/auth/mutating routes, `StaleWhileRevalidate` with `purgeOnQuotaError: true` for public read caches, `LOGOUT` message handler purging `user-*` caches, `activate` retired cache prune + `expirationPlugin.deleteCacheAndMetadata()`)
- `apps/web/src/design-system/MetricRing.tsx` (Flat 2D SVG ring replacing `GlassOrb`)
- `apps/web/src/hooks/useVisualViewport.ts` (`--keyboard-inset`, `--vv-height`, 140ms iOS blur heal)
- `apps/web/src/hooks/usePrivacyMode.ts` & `apps/web/src/components/common/PrivacyValue.tsx`
- `apps/web/src/hooks/useOnlineStatus.ts` (verified `HEAD /api/health` offline check)
- `apps/web/src/hooks/useStoryDrawer.ts` (`?story=<id>` URL sync + Navigation API smart Back)
- `apps/web/src/components/feed/VerificationBadge.tsx` (4-tier non-P&L badge + rounded 1–10 score)
- `apps/web/src/components/feed/SourceChipsRow.tsx` (clickable source chips above summary -> in-place verbatim popover + `"Open original ↗"`)
- `apps/web/src/components/feed/StoryCard.tsx` (Level-1 calm card, zero raw LLM metadata)
- `apps/web/src/components/feed/StoryDetailDrawer.tsx` (Level-2 `<dialog>`/`CloseWatcher` Nutrition Label audit + Confirmed/Unverified split + 2-hop impact cards + timing framing)
- `apps/web/src/components/feed/DegradedFeedPill.tsx`
- `apps/web/src/features/feed/FeedPage.tsx` (virtualized feed with `sessionStorage` cache & `"N new updates"` pill)
- `apps/web/src/features/stocks/StocksPage.tsx` & `EmptyPortfolioState.tsx` (Watchlist + Portfolio + Starter Packs + `"Sample Mode · Clear anytime"` + Import CTA)
- `apps/web/src/features/verify/VerifyPage.tsx` (on-demand rumor/URL checker + Android `share_target` query consumption)
- `apps/web/src/features/settings/SettingsAccountSection.tsx` (username change, sessions list/revoke, JSON/CSV export, JSON dry-run import, self-service delete)
- `apps/web/src/features/settings/InstallGuideSection.tsx` (platform-branched Chromium/iOS/Firefox Android install UX)

**Exact Files to Edit:**
- `tokens/*.json` & `apps/web/src/styles/tokens.css` (add `--epistemic-*` non-P&L OKLCH tokens; `--keyboard-inset` / `--vv-height`; `@media (pointer: coarse)` `16px` input minimum; single shell-edge `bottom: env(safe-area-inset-bottom, 0px)`)
- `apps/web/index.html` (remove `black-translucent` dynamic toggle; keep `viewport-fit=cover` zoomable; compute CSP SHA-256 hash of inline theme script and update `bootstrap/securityMiddleware.ts`)
- `apps/web/package.json` (add direct Workbox runtime deps `workbox-precaching`, `workbox-routing`, `workbox-strategies`, `workbox-expiration`, `workbox-cacheable-response` for `src/sw.ts`)
- `apps/web/vite.config.ts` (`strategies: 'injectManifest'`, `srcDir: 'src'`, `filename: 'sw.ts'`, `injectManifest: { globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'] }`, `registerType: 'prompt'`, add `share_target` to manifest; remove `workbox` block since `injectManifest` ignores it and all routing/denylist rules live in `src/sw.ts`)
- `apps/web/src/main.tsx` (call `migrateLocalStorage()` synchronously before `createRoot().render()`, attach loop-guarded `vite:preloadError` handler, replace `<BrowserRouter>` with `<RouterProvider router={router} />` using `createBrowserRouter` so `<ScrollRestoration>` works natively)
- `apps/web/src/lib/queryClient.ts` (`networkMode: 'offlineFirst'`, `gcTime: 10 * 60_000`)
- `apps/web/src/App.tsx` (export data-router `createAppRouter()` / `appRoutes` with root layout rendering `<AppShell>`, `<Outlet />`, and `<ScrollRestoration getKey={l => l.pathname} />`, 4 primary routes + legacy `<Navigate replace />`; update web unit tests to use `createMemoryRouter` where needed)
- `apps/web/src/design-system/AppSheet.tsx` (`<dialog>` / `CloseWatcher` + swipe-down on iOS + `max-block-size: var(--vv-height)`)
- `apps/web/src/design-system/index.ts` (export `MetricRing`, remove `AppCustomizationSheet`)
- `apps/web/src/components/layout/AppShell.tsx` (calm 4-tab `<nav aria-label="Primary">` with `<a aria-current="page">`, Privacy Mode toggle, Degraded Feed pill, zero `Glass*`, preserve zero-ancestor Backdrop-Root rule)
- `apps/web/src/hooks/useAuth.ts` (integrate `sessionBroadcast.ts` + SW `LOGOUT` postMessage)
- `apps/web/src/hooks/useLiveQuotes.ts` (250–500ms `useRef<Map>` tick batching into `queryClient.setQueryData` with `aria-live="off"`, Firefox SSE `CLOSED` reconnect, handle `session_revoked` & `feed_health`)
- `apps/web/src/hooks/usePwaUpdate.ts` (`registration.update()` on `visibilitychange`/`focus`/`pageshow`/hourly)
- `apps/web/src/hooks/useTheme.ts` (strip `homepageLayout`/`overviewBubble*`/`alwaysBlackSystemBars`; keep Custom Theme Studio)
- `apps/web/src/lib/api.ts` (add Verify, Account/Sessions, Export/Import endpoints; remove retired Smart Money/Sentiment/Discord methods & manual `meridian:cache:*`)
- `apps/web/src/features/stock-detail/StockDetailPage.tsx` (remove `SentimentPanel`, fold `Sec8kTable` & `InsiderTable`, migrate off `Glass*`, mask position `$` with `PrivacyValue`)
- `apps/web/src/features/settings/{SettingsPage,SettingsAlertsSection,SettingsAppearanceSection,SettingsMarketSection,SettingsSystemSection,AdminPage}.tsx` & remaining 10 files migrating off `components/glass/*` (Section 3.3 list)
- `apps/backend/src/routes/smartMoney.ts` & `apps/backend/src/routes/news.ts` & `apps/backend/src/bootstrap/routeWiring.ts` (return `410 Gone` for retired `/api/smart-money/funds*` and `/api/sentiment/:symbol`; ensure `Cache-Control: no-cache` on `index.html` and `sw.js`)

**Exact Files to Delete:**
- `apps/web/src/components/glass/{BubbleMarketMap,GlassBadge,GlassButton,GlassOrb,GlassPillDock,GlassSegmentedPill,GlassSheet,GlassVessel,index}.ts(x)` (all 9 files)
- `apps/web/src/features/home/HomePage.tsx`
- `apps/web/src/components/home/{HomeMarketsStrip,HomeLiveNewsCard,HomePortfolioCard}.tsx`
- `apps/web/src/design-system/AppCustomizationSheet.tsx`
- `apps/web/src/components/charts/SentimentPanel.tsx`
- `apps/web/src/features/smart-money/{SmartMoneyPage,FundProfilePage,index}.ts(x)`
- `apps/web/src/components/smartMoney/{FundPortfolioChart,InstitutionalTable}.tsx`
- `apps/web/src/features/portfolio/PortfolioPage.tsx` & `apps/web/src/features/watchlist/WatchlistAlertsPage.tsx` (after folding into `StocksPage.tsx`)
- `apps/web/src/__tests__/liquidGlass.test.tsx`

**Exact Files Forbidden to Touch in Phase 4:**
- `apps/backend/src/engine/**` (Phase 2)
- `apps/backend/src/storage/**` (Phase 1 & 3)
- `ops/**` (Phase 1)

**Phase 4 Verification Commands:**
```powershell
npm run build -w @meridian/shared; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run build; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run lint:ui; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
node scripts/lint-arch.mjs --no-baseline; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run test -w @meridian/web; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
```

---

### Phase 5: 5 Playwright E2E Journey Suites, Security/Soak Tests, Docs & Full Definition of Done

**Goal:** Deliver all 5 isolated Playwright E2E journey suites (AC-22), verify 2,000-article memory stability under the 2G ceiling, update `AGENTS.md` & `AI_PROJECT_HANDBOOK.md` (§15), and pass the entire Definition of Done chain green.

**Exact Files to Create:**
- `apps/web/e2e/journeys/01-onboarding-starter-packs.spec.ts` (Empty state -> starter pack -> Sample Mode badge & clear -> zero unsolicited install/push prompts)
- `apps/web/e2e/journeys/02-daily-check-ergonomics.spec.ts` (4-tab navigation `aria-current="page"`, Privacy Mode masking + `sr-only`, dual USD/CAD, `?story=` drawer open/Escape/Back, mobile viewport safe-area & backdrop-root guard, `"N new updates"` scroll buffer)
- `apps/web/e2e/journeys/03-verify-rumor-provenance.spec.ts` (Verify tab + `share_target` query prefill -> 4-tier badge + rounded score + clickable source chips above summary -> Level-2 Nutrition Label audit + Confirmed/Unverified split + zero raw LLM metadata)
- `apps/web/e2e/journeys/04-account-session-data-ownership.spec.ts` (Username rename + 30d cooldown, Sessions revoke, multi-tab `BroadcastChannel` logout -> `204` + cache clear + `/login`, Export JSON/CSV + dry-run Import, Self-service delete)
- `apps/web/e2e/journeys/05-offline-410-preload-recovery.spec.ts` (Chromium-only: verified offline probe pill, legacy route redirect + one-time toast, `410 Gone` retired API handling, `vite:preloadError` single-reload recovery, `migrateLocalStorage()` stale key prune)
- `scripts/soak-2000-articles.mjs` (2,000-article ingestion + MinHash/LSH + singleton `bge-small-en-v1.5` q8 embedding + clustering + scoring soak test asserting peak RSS `< 1,600 MiB`, zero steady-state ONNX leak, and p99 vector dot-product `< 5 ms`)

**Exact Files to Edit:**
- `apps/web/e2e/fixtures/mockApi.ts` (align fixtures to new Verified Feed, Verify, Account/Sessions, and 410 routes)
- `apps/web/e2e/audit.spec.ts` & `apps/web/e2e/pill-nav-ux.spec.ts` (update routes to `/`, `/stocks`, `/verify`, `/settings`; keep viewport-guarded Firefox/mobile backdrop-root checks intact)
- `AGENTS.md` (update `MemoryMax=350M` -> `MemoryMax=2G` per Trigger #1; verify stays under ~40 lines)
- `AI_PROJECT_HANDBOOK.md` (update affected architecture/storage/ops/UI sections + add Phase 1–5 entry to Section 15 Living Change Log)

**Exact Files Forbidden to Touch in Phase 5:**
- Production feature code under `apps/backend/src/**` and `apps/web/src/**` (except surgical bugfixes surfaced by E2E/soak tests, explicitly noted if any)

**Phase 5 Full Definition of Done Verification Chain:**
```powershell
node scripts/soak-2000-articles.mjs; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run build -w @meridian/shared; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run build; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run lint:ui; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run lint:arch; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run test; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run smoke; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run test:e2e; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
```

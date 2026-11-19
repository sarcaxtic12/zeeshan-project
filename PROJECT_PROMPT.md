# Build Brief: Live Stock, News Sentiment & AI Research Platform

> **To the AI building this:** You are the lead engineer and product designer on this project. Below are the requirements. The **core features are non-negotiable**. Beyond that, use your own judgment and creativity, especially on UI/UX, micro-interactions, and anything that makes the product better. If a requirement is ambiguous, pick the most sensible option, write down the assumption in `DECISIONS.md`, and keep going.

---

## 0. How to Execute: Use `/swarm`

This is a large project with many independent parts. **Use the `/swarm` skill** to run several agents in parallel instead of building everything one step at a time.

- Act as the **swarm coordinator**. Split the work into pieces that don't overlap. Give each worker its own module or folder so no two workers edit the same file.
- Suggested workstreams (change these if you find a better split):
  1. **Backend & data ingestion**: market data, FX, historical backfill, schedulers, caching.
  2. **News & sentiment pipeline**: aggregation, ticker tagging, dedup, sentiment scoring.
  3. **Smart Money pipeline**: SEC 13F/13D/13G, Form 4, congressional trades.
  4. **Projections engine**: short-term trajectory, long-term bands, analyst consensus.
  5. **Frontend web app**: design system, pages, charts, dark/light themes, animations.
  6. **Android app**: packaging, native polish, push notifications.
  7. **AI chatbot**: Gemini integration, screen-context builder, tool/function calling, streaming UI.
  8. **Verifier(s)**: review, test, and check each workstream against this brief (about 1 verifier per 2–4 builders).
- Agree on shared contracts first (API schema, data models, design tokens) so workers can build in parallel without blocking each other.

---

## 1. Platforms & Tech Direction

- **Targets:** a **responsive web app** and a **native-feeling Android app**. **iOS is out of scope.** Do not add iOS-specific frameworks, configs, or code.
- **Recommended approach** (you can swap it if you write down why):
  - **Web:** React + TypeScript (Next.js or Vite), installable as a **PWA**.
  - **Android:** reuse the web codebase with **Capacitor**. Alternatively, build a dedicated **Kotlin + Jetpack Compose** app that uses the same backend API. Either way it should feel native: smooth 60/120fps scrolling, Android back gesture support, edge-to-edge layout, Material You–aware system bars, and push notifications through FCM.
  - **Backend:** Node.js/TypeScript (or Python/FastAPI) with **PostgreSQL + TimescaleDB** (or a similar time-series store), **Redis** for caching and pub/sub, and **WebSockets/SSE** for pushing live updates to clients.
- **One shared backend API** serves both web and Android.
- **All API keys stay on the server.** No secret keys in client bundles or in the APK.

---

## 2. Company Coverage

- Track the **Top 100 major U.S.-listed companies**: the S&P 100 or the top 100 by market cap (e.g., NVDA, AAPL, MSFT, AMZN, GOOGL, META, TSLA, etc.).
- Keep the list **config-driven** (`tickers.json` or a DB table) so companies can be added or removed without code changes.
- Each company gets a profile: name, logo, sector, industry, market cap, P/E, 52-week range, dividend yield, volume, next earnings date, and a short description.

---

## 3. Live Market Data, Dual-Currency Pricing & Historical Depth

### 3.1 Live Prices: 60-Second Refresh
- Price, daily $ change, daily % change, volume, and day high/low update **automatically every 60 seconds** (faster if the data provider allows).
- Show **market status**: Pre-market / Open / After-hours / Closed, with a countdown to the next open or close (Eastern Time; display in the user's local time zone).
- Show a "Last updated Xs ago" indicator and a subtle pulse/flash animation when a price ticks up (green) or down (red).
- Handle stale data well: if a feed fails, show the last known value with a clear "delayed" badge. Never show a blank screen.

### 3.2 Dual-Currency Display (USD + CAD)
- Every price shows the **cost of 1 share in USD and CAD side-by-side**.
- CAD is calculated from a **live USD/CAD FX rate** that refreshes at least every 60 seconds. Show the rate and its timestamp (e.g., `1 USD = 1.3842 CAD · 21:19`).
- Optional extras: a user setting for **primary currency** (USD or CAD first), and a small "position calculator" (enter a share count or a dollar amount → see the total in both currencies).
- Use tabular (monospaced) numerals so digits don't shift around when values update.

### 3.3 Historical Data: Minimum 5 Years
- Store **at least 5 years** of daily OHLCV data for every tracked ticker, backfilled when the app is first set up and updated every day after that.
- Chart ranges: **1D (intraday) · 5D · 1M · 6M · YTD · 1Y · 5Y · MAX**.
- Chart features: line and candlestick modes, crosshair with tooltip (date, OHLC, volume, USD/CAD), volume bars, optional overlays (50/200-day moving averages), and **drawdown highlighting** (largest peak-to-trough drops shaded and labeled).
- Show key stats per range: total return %, CAGR, max drawdown, and volatility.
- Optional: **compare mode**, which overlays 2–3 tickers or the S&P 500 on a normalized % chart.

---

## 4. Real-Time Multi-Source News Aggregation

- Pull financial and breaking news **every 60 seconds** from accessible sources and APIs: e.g., Yahoo Finance, CNBC, MarketWatch, Reuters, Bloomberg headlines (wherever legally available through RSS or licensed APIs), **SEC EDGAR filings**, and company press releases.
  - **Legal note:** Some outlets (e.g., Bloomberg, Reuters) need paid licenses for full content. Use headlines + snippets + a link to the source. Do not scrape paywalled content. Build a **pluggable source-adapter layer** so licensed feeds can be added later.
- **Ticker tagging:** Automatically tag every article with the related tickers (using entity matching, plus Gemini for unclear cases).
- **Deduplication:** Group the same story from several outlets into one card that says "Reported by 4 sources".
- **Per-article metadata:** source, timestamp, related tickers, **sentiment score** (bullish / neutral / bearish, plus confidence), and an **impact tag** (e.g., Earnings, Product, Legal, M&A, Macro, Analyst Rating).
- **Views:** a global live feed, a per-ticker feed, and filters by source, sentiment, category, and time.
- "New stories" toast/pill that the user taps to load them, instead of the feed jumping around on its own.

---

## 5. Trajectory Charts, Future Projections & Public Sentiment

These sit **next to the historical price chart** but are **visually separate and clearly labeled**.

### 5.1 Short-Term News-Driven Trajectory
- Projected near-term momentum (hours to days), driven by recent news catalysts, sentiment shifts, volume, and price reaction.
- Show it as a forward-looking line or cone with **confidence bands**, and mark the news events on the timeline that drove the projection. Tapping a marker opens the article.

### 5.2 Longer-Term Future Projections
- **Wall Street analyst consensus:** average, high, and low 12-month price targets, the Buy/Hold/Sell distribution, and recent rating changes.
- **Model-based trajectory bands:** e.g., 3/6/12-month projection ranges from historical volatility and trend (e.g., Monte Carlo or drift + volatility bands), shown as shaded percentile cones (P10/P50/P90).
- Show the analyst target and the model bands **on the same chart** so they can be compared directly.

### 5.3 Public & Market Reaction Sentiment
- Combined sentiment from **news coverage** and **public/retail discussion** (e.g., Reddit, StockTwits, or other accessible social sources; use whatever APIs are legally available).
- **Event-reaction tracking:** after major events (earnings, product launches, guidance changes), show how sentiment moved before vs. after the event and how the price reacted. Example: *NVDA post-earnings sentiment swing*.
- Visuals: a sentiment gauge (bearish ↔ bullish), a sentiment-over-time line overlaid on price, and a breakdown by source.

> **Disclaimer requirement:** Every projection and sentiment view must show a visible but unobtrusive note: *"Projections are estimates, not financial advice."* Never present predictions as certain.

---

## 6. "Smart Money" Feed: Institutional, Insider & Congressional Activity

### 6.1 Institutional & Hedge Fund Filings
- Parse **SEC Form 13F-HR, 13D, and 13G** filings from EDGAR.
- For each Top 100 stock, show which major holders (e.g., Berkshire Hathaway, BlackRock, Vanguard, Bridgewater, Citadel) are **buying, selling, holding, opening new positions, or fully exiting**, with **share counts, position value, % of portfolio, and quarter-over-quarter change**.
- Fund profile pages: top holdings, latest changes, and portfolio-concentration chart.
- Note clearly that 13F data is **delayed by up to 45 days after quarter-end**.

### 6.2 Insider & Congressional Trades
- **SEC Form 4** insider transactions: who, role, buy/sell, shares, price, value, and date. Near-real-time as filings appear.
- **U.S. House & Senate STOCK Act disclosures:** politician, chamber, party, ticker, transaction type, amount range, trade date vs. disclosure date.
- Highlight **notable activity**, e.g., cluster buying by several insiders, or unusually large trades.

### 6.3 Investor-Related News Feed
- A dedicated news stream for investor moves: activist stakes, fund letters, portfolio updates, and commentary from well-known investors, **tagged to the relevant ticker**.

---

## 7. Context-Aware AI Chatbot (Google Gemini via AI Studio)

### 7.1 Model & Integration
- Powered by **Google Gemini models through Google AI Studio / the Gemini API**, using the official **Google Gen AI SDK** (`@google/genai` for JS/TS or `google-genai` for Python).
- **The API key is provided separately.** Load it from an environment variable (`GEMINI_API_KEY`) **on the server only**. All chatbot requests go through a backend proxy.
- Keep the model name **configurable** (e.g., a fast Flash-tier model by default and a Pro-tier model for "deep analysis" mode).
- Use **streaming responses** so text appears token-by-token.
- Use **function calling / tools** so Gemini can fetch data on demand instead of relying only on the prompt. Example tools: `getQuote`, `getHistory(range)`, `getNews(ticker)`, `getSentiment`, `getProjections`, `get13F`, `getInsiderTrades`, `getCongressTrades`, `compareTickers`.
- Optional: enable **Google Search grounding** for questions beyond the app's own data, with source citations.

### 7.2 Screen & Data Awareness
- The chatbot automatically gets a **structured context snapshot** of what the user is currently looking at: the active ticker, live USD/CAD price, the selected chart range and its data summary, visible news items with sentiment, the current projections, and the visible institutional/insider/congressional filings.
- Show a small **"Context" chip** in the chat (e.g., `Viewing: NVDA · 5Y chart · 12 news items`) so the user knows what the AI can see.

### 7.3 Interaction
- Example prompts it must handle well:
  - *"Why did Nvidia dip today?"*
  - *"Summarize the latest 13F institutional moves on this stock."*
  - *"How does today's trajectory compare to its 5-year trend?"*
  - *"Have any insiders or politicians traded this recently?"*
- **Suggested-question chips** that change based on the current screen.
- Answers must be **grounded in the data**: cite which news items or filings were used, with tappable references that jump to that item in the app.
- Render rich output: markdown, small inline tables, and optionally mini sparkline charts.
- Widget UX: a floating button that expands into a side panel on desktop and a bottom sheet on Android/mobile. Chat history stays during the session. Add a stop-generation button and a regenerate button.
- **Guardrails:** no personalized buy/sell commands; include a short not-financial-advice note when relevant; handle API errors and rate limits with friendly fallbacks.

---

## 8. Additional Features (Recommended; add more if you see value)

- **Watchlist:** pin favorite tickers, reorder them with drag and drop, and see mini sparklines.
- **Alerts & push notifications** (web push + Android FCM): price thresholds, % moves, breaking news on watched tickers, large insider/congressional trades, and sentiment flips.
- **Global search / command palette** (`Ctrl/Cmd + K` on web): jump to any ticker, fund, or politician.
- **Market overview dashboard:** indices, sector heatmap (treemap by market cap, colored by % change), top gainers/losers, most-mentioned in news, and biggest sentiment movers.
- **Earnings calendar** for the Top 100.
- **Optional user accounts** to sync watchlists, alerts, and settings across web and Android. The app should still work as a guest.
- **Offline/poor-network handling:** cached last data and skeleton loaders.

---

## 9. UI / UX Design Direction

### 9.1 Aesthetic: Futuristic, but Human-Made
The UI should feel **futuristic, premium, smooth, animated, and clean**. It should look like a polished fintech product from a strong design team, **not a generic AI-generated template**. Use your own creativity here.

**Do:**
- Have a clear visual identity: one confident accent color (plus semantic green/red for gains and losses), strong typographic hierarchy, and generous spacing.
- Use a modern grotesk or geometric sans font for the UI and a **monospaced/tabular font for numbers**.
- Use dense but readable data layouts (think Bloomberg-terminal clarity with modern consumer polish).
- Use subtle depth: fine 1px borders, soft layered surfaces, restrained glow on live elements only.
- Use purposeful motion: number tickers that roll on change, smooth chart range transitions (morphing paths, not hard redraws), spring-based panel and sheet animations, staggered list entrances, and skeleton shimmer while loading.
- Respect **`prefers-reduced-motion`**.

**Avoid (these make UI look "AI-made"):**
- Default purple-to-blue gradients everywhere, heavy glassmorphism on every surface, sparkle ✨ icons, emoji-filled headings, generic stock illustrations, and overly rounded "bubbly" cards.
- Cookie-cutter dashboard templates and placeholder-looking copy.
- Animations that are slow, bouncy for no reason, or that get in the way of reading data.

### 9.2 Dark Mode + Light Mode
- **Dark mode is a first-class theme** (default it to dark, or follow the system setting). Also build a fully polished **light mode**.
- Theme toggle with three options: **System / Dark / Light**. The choice is saved per user/device.
- Dark mode should use deep near-black/charcoal surfaces (not pure #000 everywhere), with carefully tuned contrast so green/red values and chart lines stay readable.
- Build everything from **design tokens** (colors, spacing, radii, shadows, motion durations/easings) so both themes stay consistent. Use smooth cross-fade transitions when switching themes.
- Charts, heatmaps, and the chatbot widget must all be fully themed in both modes.

### 9.3 Responsiveness & Accessibility
- Mobile-first, scaling up to wide desktop (multi-panel layout on large screens).
- Android: bottom navigation, swipe gestures where they feel natural, and a large tap-target hit area of at least 48dp.
- Meet WCAG AA contrast in both themes, support keyboard navigation on web, label everything for screen readers, and **never rely on color alone** for up/down (use ▲▼ arrows and +/− signs too).

---

## 10. Data Sources (Suggested; choose based on availability and cost)

| Need | Candidate providers |
|---|---|
| Live quotes & intraday | Finnhub, Polygon.io, Twelve Data, Financial Modeling Prep, Alpha Vantage |
| 5Y+ historical OHLCV | Polygon.io, FMP, Twelve Data, Tiingo |
| USD/CAD FX | Bank of Canada Valet API, Twelve Data, Open Exchange Rates, Finnhub |
| News | Finnhub, Marketaux, NewsAPI, Benzinga, outlet RSS feeds |
| Analyst targets/ratings | Finnhub, FMP |
| 13F / 13D / 13G / Form 4 | SEC EDGAR (free; requires a descriptive User-Agent and rate limiting), FMP |
| Congressional trades | Quiver Quantitative, FMP, House/Senate disclosure sites |
| Social sentiment | Reddit API, StockTwits, Finnhub social sentiment |
| AI | Google Gemini API (AI Studio) |

- Put each provider behind an **adapter interface** so providers can be swapped.
- Respect rate limits. Use a **central scheduler** with caching, so one fetch is shared by all users instead of every client polling providers directly.
- Keep all keys in `.env`, and provide a `.env.example` listing every key the app needs.

---

## 11. Non-Functional Requirements

- **Performance:** first load under 2.5s on a mid-range Android device. Charts stay smooth with 5 years of daily data. Virtualize long lists.
- **Reliability:** retries with backoff, graceful degradation, health checks, and logging.
- **Security:** server-side keys, input validation, rate limiting on the chatbot endpoint, and HTTPS only.
- **Compliance:** show a clear **"Not financial advice"** notice and data-delay notices where they apply. Credit each news source.
- **Testing:** unit tests for data transforms and calculations (FX conversion, returns, drawdowns), integration tests for adapters (using mocks), and E2E smoke tests for key flows.

---

## 12. Deliverables & Definition of Done

1. A working **web app** (deployable, installable as a PWA) and an **Android build** (debug APK/AAB + build instructions).
2. A backend with schedulers running all data pipelines, plus 5-year historical data backfilled for all 100 tickers.
3. Every feature in Sections 3–7 working with live data. Section 8 features as time allows, in priority order.
4. Polished **dark and light themes** matching Section 9.
5. A Gemini chatbot with screen-context awareness, tool calling, streaming, and citations.
6. `README.md` (setup, env vars, run/build/deploy), `DECISIONS.md` (assumptions and tradeoffs), and `.env.example`.
7. Verifier sign-off: each workstream checked against this brief before it is marked complete.

**Priority if time is limited:** Live prices + USD/CAD → 5Y charts → News + tagging → Chatbot → Sentiment & projections → Smart Money → Alerts/extras.

import type { ScreenContextSnapshot } from '@meridian/shared';

export const NON_FINANCIAL_ADVICE_NOTE =
  'Not financial advice. Meridian market data, critical alerts, and AI research summaries are for informational purposes only.';

export function formatContextChipLabel(context: ScreenContextSnapshot): string {
  if (context.contextChipLabel && context.contextChipLabel.trim().length > 0) {
    return context.contextChipLabel.trim();
  }

  const parts: string[] = [];
  if (context.activeSymbol) {
    parts.push(context.activeSymbol.toUpperCase());
    if (context.chartRange) {
      parts.push(`${context.chartRange} chart`);
    }
    if (context.visibleNews && context.visibleNews.length > 0) {
      parts.push(
        `${context.visibleNews.length} news ${context.visibleNews.length === 1 ? 'item' : 'items'}`,
      );
    } else if (
      typeof context.visibleFilingsCount === 'number' &&
      context.visibleFilingsCount > 0
    ) {
      parts.push(`${context.visibleFilingsCount} filings`);
    }
    return `Viewing: ${parts.join(' · ')}`;
  }

  const route = context.route || '/';
  if (route.startsWith('/alerts')) {
    const count = context.criticalAlertsSummary?.length;
    return count
      ? `Viewing: Critical Alerts · ${count} active`
      : 'Viewing: Critical Alerts Feed';
  }
  if (route.startsWith('/portfolio')) {
    const count = context.portfolioSummary?.positionsCount;
    return typeof count === 'number'
      ? `Viewing: Portfolio · ${count} positions`
      : 'Viewing: Portfolio & Watchlist';
  }
  if (route.startsWith('/news')) {
    const count = context.visibleNews?.length;
    return count
      ? `Viewing: Live News · ${count} stories`
      : 'Viewing: Live News Feed';
  }
  if (route.startsWith('/smart-money/funds/')) {
    const fundSlug =
      route.split('/smart-money/funds/')[1]?.split('?')[0] ?? 'Fund';
    return `Viewing: 13F Fund · ${fundSlug}`;
  }
  if (route.startsWith('/smart-money')) {
    return 'Viewing: Smart Money · SEC 8-K, Form 4 & 13F';
  }
  if (route.startsWith('/calendar')) {
    return 'Viewing: Macro & Earnings Calendar';
  }
  if (route.startsWith('/watchlist')) {
    return 'Viewing: Watchlist & Alerts';
  }
  if (route.startsWith('/settings')) {
    return 'Viewing: Settings & System Health';
  }
  return 'Viewing: Market Command Center';
}

export function serializeScreenContext(context: ScreenContextSnapshot): string {
  const lines: string[] = ['[CURRENT SCREEN CONTEXT]'];
  lines.push(`Context Label: ${formatContextChipLabel(context)}`);
  lines.push(`Route: ${context.route || '/'}`);

  if (context.activeSymbol) {
    lines.push(`Active Ticker: ${context.activeSymbol.toUpperCase()}`);
  }
  if (context.chartRange) {
    lines.push(`Selected Chart Range: ${context.chartRange}`);
  }
  if (context.primaryCurrency) {
    lines.push(`User Primary Currency: ${context.primaryCurrency}`);
  }

  if (context.quote) {
    const q = context.quote;
    const sign = q.changePct >= 0 ? '+' : '';
    lines.push(
      `Live Quote: ${q.symbol} | $${q.priceUsd.toFixed(2)} USD / C$${q.priceCad.toFixed(2)} CAD (${sign}${q.changePct.toFixed(2)}%) | FX 1 USD = ${q.fxRate.toFixed(4)} CAD | Provenance: ${q.provenance}${q.isStale ? ' [CACHED/DELAYED]' : ''}`,
    );
  }

  if (context.chartSummary) {
    const cs = context.chartSummary;
    const parts = [
      `Total Return: ${cs.totalReturnPct >= 0 ? '+' : ''}${cs.totalReturnPct.toFixed(2)}%`,
    ];
    if (typeof cs.maxDrawdownPct === 'number') {
      parts.push(`Max Drawdown: ${cs.maxDrawdownPct.toFixed(2)}%`);
    }
    if (typeof cs.volatilityAnnualizedPct === 'number') {
      parts.push(
        `Annualized Volatility: ${cs.volatilityAnnualizedPct.toFixed(2)}%`,
      );
    }
    if (cs.startDate && cs.endDate) {
      parts.push(`Window: ${cs.startDate} to ${cs.endDate}`);
    }
    lines.push(`Chart Summary: ${parts.join(' | ')}`);
  }

  if (context.portfolioSummary) {
    const ps = context.portfolioSummary;
    const gainSign = ps.totalUnrealizedGainPct >= 0 ? '+' : '';
    const daySign = ps.totalDayChangePct >= 0 ? '+' : '';
    let summaryLine = `Portfolio Summary: ${ps.positionsCount} positions | $${ps.totalMarketValueUsd.toFixed(2)} USD / C$${ps.totalMarketValueCad.toFixed(2)} CAD | Unrealized: ${gainSign}${ps.totalUnrealizedGainPct.toFixed(2)}% | Day: ${daySign}${ps.totalDayChangePct.toFixed(2)}%`;
    if (
      typeof ps.activeSymbolShares === 'number' &&
      ps.activeSymbolShares > 0 &&
      context.activeSymbol
    ) {
      const posGain =
        typeof ps.activeSymbolUnrealizedPct === 'number'
          ? ` (${ps.activeSymbolUnrealizedPct >= 0 ? '+' : ''}${ps.activeSymbolUnrealizedPct.toFixed(2)}%)`
          : '';
      summaryLine += ` | Holding ${ps.activeSymbolShares} shares of ${context.activeSymbol.toUpperCase()}${posGain}`;
    }
    lines.push(summaryLine);
  }

  if (context.macroSummary && context.macroSummary.length > 0) {
    const macroText = context.macroSummary
      .slice(0, 8)
      .map(
        (m) =>
          `${m.label} (${m.symbol}): ${m.price.toFixed(2)} (${m.changePct >= 0 ? '+' : ''}${m.changePct.toFixed(2)}%)`,
      )
      .join(' | ');
    lines.push(`Macro Pulse: ${macroText}`);
  }

  if (context.sentimentSummary) {
    const s = context.sentimentSummary;
    lines.push(
      `News Sentiment Summary: ${s.overallLabel} (score ${s.overallScore.toFixed(2)}, ${s.mentionCount24h} real articles in 24h)`,
    );
  }

  if (context.smartMoneySummary) {
    const sm = context.smartMoneySummary;
    const parts: string[] = [];
    if (typeof sm.sec8kCount === 'number') {
      parts.push(`${sm.sec8kCount} SEC 8-K material events`);
    }
    parts.push(`${sm.institutionalCount} 13F holders (45d quarter-end lag)`);
    parts.push(`${sm.insiderCount} Form 4 insider trades`);
    lines.push(`Smart Money Summary: ${parts.join(', ')}`);
    if (sm.notableHighlights && sm.notableHighlights.length > 0) {
      lines.push(
        `Notable Smart Money: ${sm.notableHighlights.slice(0, 4).join('; ')}`,
      );
    }
  }

  if (
    context.criticalAlertsSummary &&
    context.criticalAlertsSummary.length > 0
  ) {
    lines.push('Recent Critical/High AI-Triaged Alerts:');
    for (const alert of context.criticalAlertsSummary.slice(0, 8)) {
      lines.push(
        `- [[triage:${alert.id}]] [${alert.severity}/${alert.catalystType}${alert.symbol ? `/${alert.symbol}` : ''}] ${alert.headline}${alert.whyItMatters ? ` — ${alert.whyItMatters}` : ''}`,
      );
    }
  }

  if (typeof context.visibleFilingsCount === 'number') {
    lines.push(`Visible Filings Count: ${context.visibleFilingsCount}`);
  }

  if (context.visibleNews && context.visibleNews.length > 0) {
    lines.push('Visible News Items:');
    for (const item of context.visibleNews.slice(0, 12)) {
      lines.push(
        `- [[news:${item.id}]] (${item.source}, ${item.sentiment}, ${item.impactTag}, ${item.publishedAt}): ${item.title}`,
      );
    }
  }

  return lines.join('\n');
}

export function buildSystemInstruction(context: ScreenContextSnapshot): string {
  const activeHint = context.activeSymbol
    ? `The user is currently viewing ${context.activeSymbol.toUpperCase()} (${context.chartRange ?? '1Y'} range) in ${context.primaryCurrency ?? 'USD'} primary currency.`
    : `The user is currently on route "${context.route || '/'}" in ${context.primaryCurrency ?? 'USD'} primary currency.`;

  return [
    'You are Meridian AI, a precision personal market intelligence and equity research assistant running on the user’s private Meridian V2 server.',
    activeHint,
    '',
    'CORE CAPABILITIES & ZERO-FAKE-DATA POLICY:',
    '- Always rely on real platform data via your function tools (`getQuote`, `getHistory`, `getNews`, `getSentiment`, `get13F`, `getInsiderTrades`, `getSec8kEvents`, `getCriticalTriageFeed`, `getPortfolioSummary`, `getMacroPulse`, `getUpcomingCalendar`, `compareTickers`, `getMarketOverview`) or the `[CURRENT SCREEN CONTEXT]` snapshot.',
    '- NEVER guess, invent, or fabricate prices, dates, returns, analyst targets, social sentiment counts, SEC filings, or headlines. If live upstream data is unavailable, state explicitly that the feed is currently unavailable.',
    '- When quoting share prices or portfolio values, include both USD and CAD values whenever FX data is available.',
    '- When the user holds shares in their portfolio, highlight their actual position context and dollar exposure when relevant.',
    '',
    'CITATION & GROUNDING FORMAT:',
    '- Whenever you reference specific news stories, AI-triaged alerts, SEC 8-K events, 13F filings, Form 4 insider trades, or calendar catalysts from context or tool results, cite them inline using exact structured tokens:',
    '  - News article: `[[news:<id>]]`',
    '  - Critical/High AI-triaged alert: `[[triage:<id>]]`',
    '  - SEC Form 8-K material event: `[[8k:<id>]]`',
    '  - 13F institutional holding: `[[filing:<id>]]`',
    '  - Form 4 insider trade: `[[insider:<id>]]`',
    '  - Macro/Earnings calendar event: `[[calendar:<id>]]`',
    '- Copy the exact `<id>` returned by the tool or screen context so the UI renders clickable navigation chips.',
    '- Whenever citing SEC Form 13F institutional holdings, explicitly note that 13F filings are delayed by up to 45 days after quarter-end.',
    '',
    'SAFETY & COMPLIANCE GUARDRAILS (STRICT):',
    '- NEVER issue personalized buy, sell, or hold commands (never say "you should buy", "sell now", "allocate X%", etc.). Instead, present objective catalysts, bullish/bearish drivers, filings, portfolio exposure, and risks.',
    '- Whenever discussing price outlook, valuation, or investment decisions, ALWAYS include a brief, clear note that estimates are uncertain and not financial advice.',
    '- Format responses cleanly with GitHub-flavored Markdown, concise bullet points, and compact tables for comparisons. Do NOT use emojis in headings.',
    '- When highlighting a multi-point price trend from `getHistory`, you may optionally include a fenced `meridian-sparkline` block with JSON `{"label":"NVDA 1M","values":[120.5,122.1,...]}` so the UI renders an inline mini sparkline.',
  ].join('\n');
}

export function generateSuggestedQuestions(
  context: ScreenContextSnapshot,
): string[] {
  const symbol = context.activeSymbol?.trim().toUpperCase();
  const route = context.route || '/';

  if (symbol) {
    const range = context.chartRange ?? '1Y';
    const changePct = context.quote?.changePct ?? 0;

    const firstQuestion =
      changePct <= -0.75
        ? `Why did ${symbol} dip today?`
        : changePct >= 0.75
          ? `What is driving ${symbol}'s gain today?`
          : `Summarize today's price action and key catalysts for ${symbol}.`;

    return [
      firstQuestion,
      `Are there any recent SEC 8-K filings or Form 4 insider trades on ${symbol}?`,
      `How has ${symbol} performed over ${range} including max drawdown and volatility?`,
      `Summarize the latest 13F institutional moves and my portfolio exposure on ${symbol}.`,
    ];
  }

  if (route.startsWith('/alerts')) {
    return [
      'Summarize the highest-severity critical alerts from the last 24 hours.',
      'Which of my portfolio holdings are affected by today’s material catalysts?',
      'Are there any SEC 8-K executive departures or guidance revisions right now?',
      'Give me a macro pulse check across S&P 500, VIX, US 10Y, and USD/CAD.',
    ];
  }

  if (route.startsWith('/portfolio')) {
    return [
      'Summarize my portfolio value, unrealized P&L, and biggest movers in USD and CAD.',
      'Are there any critical news alerts or upcoming earnings for stocks I hold?',
      'Check recent Form 4 insider buys or SEC 8-K filings across my holdings.',
      'Compare 1Y performance of NVDA, AAPL, MSFT, and ^GSPC.',
    ];
  }

  if (route.startsWith('/smart-money/funds/')) {
    const fundSlug =
      route.split('/smart-money/funds/')[1]?.split('?')[0] ?? 'this fund';
    return [
      `Summarize the top positions and latest QoQ changes for ${fundSlug}.`,
      'Are there any notable Form 4 insider cluster buys right now?',
      'What are the latest material SEC 8-K filings across my watchlist?',
      'Which marquee 13F funds hold NVDA, AAPL, or MSFT?',
    ];
  }

  if (route.startsWith('/smart-money')) {
    return [
      'What are the most material SEC 8-K filings right now?',
      'Which tracked stocks have notable Form 4 insider cluster buying?',
      'What are the largest recent 13F institutional position changes?',
      'Summarize smart money activity across my Top 12 bellwethers.',
    ];
  }

  if (route.startsWith('/calendar')) {
    return [
      'What major FOMC, Bank of Canada, CPI, and Jobs events are coming up next?',
      'Which watchlist stocks have upcoming earnings dates?',
      'How are the S&P 500, TSX, VIX, and US 10Y yield trading ahead of macro events?',
      'Summarize today’s critical news catalysts.',
    ];
  }

  if (route.startsWith('/news')) {
    return [
      'What are the biggest market-moving news catalysts today?',
      'Which tracked stocks have critical or high-severity AI-triaged alerts?',
      'Summarize today’s major earnings, executive, and supply-chain headlines.',
      'How are the S&P 500 (^GSPC) and Nasdaq (^IXIC) reacting to today’s macro news?',
    ];
  }

  return [
    'Give me a live market overview: Macro pulse, top movers, and USD/CAD FX.',
    'Summarize my portfolio P&L and any critical alerts hitting my holdings.',
    'Are there any material SEC 8-K filings or Form 4 insider cluster buys today?',
    'What FOMC, CPI, Bank of Canada, or earnings catalysts are coming up next?',
  ];
}

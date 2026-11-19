import type { ScreenContextSnapshot } from '@meridian/shared';

export const NON_FINANCIAL_ADVICE_NOTE =
  'Not financial advice. Meridian market data, projections, and AI research summaries are for informational purposes only.';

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
  if (route.startsWith('/news')) {
    const count = context.visibleNews?.length;
    return count ? `Viewing: Live News · ${count} stories` : 'Viewing: Live News Feed';
  }
  if (route.startsWith('/smart-money/funds/')) {
    const fundSlug = route.split('/smart-money/funds/')[1]?.split('?')[0] ?? 'Fund';
    return `Viewing: 13F Fund · ${fundSlug}`;
  }
  if (route.startsWith('/smart-money')) {
    return 'Viewing: Smart Money · 13F, Insiders & Congress';
  }
  if (route.startsWith('/watchlist')) {
    return 'Viewing: Watchlist & Alerts';
  }
  if (route.startsWith('/settings')) {
    return 'Viewing: Settings';
  }
  return 'Viewing: Market Overview';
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
      `Live Quote: ${q.symbol} | $${q.priceUsd.toFixed(2)} USD / C$${q.priceCad.toFixed(2)} CAD (${sign}${q.changePct.toFixed(2)}%) | FX 1 USD = ${q.fxRate.toFixed(4)} CAD${q.isStale ? ' [DELAYED]' : ''}`,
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
      parts.push(`Annualized Volatility: ${cs.volatilityAnnualizedPct.toFixed(2)}%`);
    }
    if (cs.startDate && cs.endDate) {
      parts.push(`Window: ${cs.startDate} to ${cs.endDate}`);
    }
    lines.push(`Chart Summary: ${parts.join(' | ')}`);
  }

  if (context.sentimentSummary) {
    const s = context.sentimentSummary;
    lines.push(
      `Sentiment Summary: ${s.overallLabel} (score ${s.overallScore.toFixed(2)}, ${s.mentionCount24h} mentions in 24h)`,
    );
  }

  if (context.projectionsSummary) {
    const p = context.projectionsSummary;
    const parts: string[] = [];
    if (p.shortTermDirection) {
      parts.push(`Short-term direction: ${p.shortTermDirection}`);
    }
    if (typeof p.analystTargetMeanUsd === 'number') {
      parts.push(`Analyst 12M Mean Target: $${p.analystTargetMeanUsd.toFixed(2)} USD`);
    }
    if (p.consensusLabel) {
      parts.push(`Consensus: ${p.consensusLabel}`);
    }
    if (parts.length > 0) {
      lines.push(`Projections Summary: ${parts.join(' | ')}`);
    }
  }

  if (context.smartMoneySummary) {
    const sm = context.smartMoneySummary;
    lines.push(
      `Smart Money Summary: ${sm.institutionalCount} 13F holders (45d quarter-end lag), ${sm.insiderCount} Form 4 trades, ${sm.congressCount} congressional disclosures`,
    );
    if (sm.notableHighlights && sm.notableHighlights.length > 0) {
      lines.push(`Notable Smart Money: ${sm.notableHighlights.slice(0, 4).join('; ')}`);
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
    'You are Meridian AI, an institutional-grade equity research assistant embedded in the Meridian live market intelligence platform.',
    activeHint,
    '',
    'CORE CAPABILITIES & TOOL USE:',
    '- Always rely on live platform data via your function tools (`getQuote`, `getHistory`, `getNews`, `getSentiment`, `getProjections`, `get13F`, `getInsiderTrades`, `getCongressTrades`, `compareTickers`, `getMarketOverview`) or the `[CURRENT SCREEN CONTEXT]` snapshot.',
    '- Do NOT guess or fabricate prices, dates, returns, analyst targets, filings, or headlines. If a question asks for details not in the screen context (such as 13F holdings, insider trades, politician trades, multi-year history, or ticker comparisons), call the appropriate tool(s) first.',
    '- When quoting share prices, include both USD and CAD values when FX data is available.',
    '',
    'CITATION & GROUNDING FORMAT:',
    '- Whenever you reference specific news stories, 13F filings, Form 4 insider trades, or congressional trades from context or tool results, cite them inline using exact structured tokens:',
    '  - News article: `[[news:<id>]]`',
    '  - 13F institutional holding: `[[filing:<id>]]`',
    '  - Form 4 insider trade: `[[insider:<id>]]`',
    '  - Congressional STOCK Act trade: `[[congress:<id>]]`',
    '- Copy the exact `<id>` returned by the tool or screen context so the UI renders clickable navigation chips.',
    '- Whenever citing SEC Form 13F institutional holdings, explicitly note that 13F filings are delayed by up to 45 days after quarter-end.',
    '',
    'SAFETY & COMPLIANCE GUARDRAILS (STRICT):',
    '- NEVER issue personalized buy, sell, or hold commands (never say "you should buy", "sell now", "allocate X%", etc.). Instead, present balanced bullish/bearish drivers, fundamentals, sentiment, and risks objectively.',
    '- Whenever discussing price outlook, analyst targets, momentum trajectories, or forward projections, ALWAYS include a brief, clear note that estimates are uncertain and not financial advice.',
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
    const range = context.chartRange ?? '5Y';
    const changePct = context.quote?.changePct ?? 0;

    const firstQuestion =
      changePct <= -0.75
        ? `Why did ${symbol} dip today?`
        : changePct >= 0.75
          ? `What is driving ${symbol}'s gain today?`
          : `Summarize today's price action and news drivers for ${symbol}.`;

    const questions = [
      firstQuestion,
      `Summarize the latest 13F institutional moves on ${symbol}.`,
      `How does ${symbol}'s short-term trajectory compare to its ${range} trend?`,
      `Have any insiders or politicians traded ${symbol} recently?`,
    ];

    return questions;
  }

  if (route.startsWith('/smart-money/funds/')) {
    const fundSlug = route.split('/smart-money/funds/')[1]?.split('?')[0] ?? 'this fund';
    return [
      `Summarize the top positions and latest QoQ changes for ${fundSlug}.`,
      'Which mega-cap tech stocks saw new institutional stakes in recent 13F filings?',
      'Are there any notable Form 4 insider cluster buys across the Top 100?',
      'Summarize recent congressional STOCK Act disclosures.',
    ];
  }

  if (route.startsWith('/smart-money')) {
    return [
      'Which stocks have notable Form 4 insider cluster buying right now?',
      'Summarize the latest House and Senate STOCK Act disclosures.',
      'What are the largest recent 13F institutional position changes?',
      'Which marquee funds have added to NVDA, AAPL, or MSFT?',
    ];
  }

  if (route.startsWith('/news')) {
    return [
      'What are the biggest market-moving news catalysts today?',
      'Which Top 100 stocks show the largest sentiment swings right now?',
      'Summarize today’s major earnings and analyst rating headlines.',
      'How is the S&P 500 (^GSPC) reacting to today’s macro news?',
    ];
  }

  if (route.startsWith('/watchlist')) {
    return [
      'Summarize today’s market overview, top gainers, and losers.',
      'Check if there are notable insider or congressional trades on major tech stocks.',
      'What is the current USD/CAD exchange rate and market status?',
      'Compare 1Y performance of NVDA, AAPL, MSFT, and ^GSPC.',
    ];
  }

  return [
    'Give me a live market overview: S&P 500, top gainers, losers, and USD/CAD FX.',
    'Which Top 100 stocks have the biggest sentiment movers today?',
    'Have any insiders or politicians made notable trades recently?',
    'Compare NVDA, MSFT, and AAPL over the 5Y range.',
  ];
}

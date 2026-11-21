import {
  AttachmentBuilder,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';
import {
  normalizeTickerSymbol,
  type CurrencyCode,
  type CustomWatchTopic,
  type FxRate,
  type NewsTriageRecord,
  type OhlcvBar,
  type PortfolioPosition,
  type PortfolioSummary,
  type Quote,
  type Sec8kFilingEvent,
  type ServerHealthMetrics,
  type StateSyncDomain,
  type WatchlistAlertSensitivity,
  type WatchlistItem,
} from '@meridian/shared';
import { renderDiscordChartPng } from './chartRenderer.js';
import {
  buildDigestEmbed,
  buildPortfolioEmbed,
  buildQuoteEmbed,
  buildServerHealthEmbed,
  buildWhyEmbed,
} from './embeds.js';

export type MuteDurationOption = '1h' | '4h' | '8h' | 'until_open' | 'unmute';

/**
 * Dependency interface consumed by Discord slash commands.
 * Designed structurally so any V2 service container or unit test mock satisfies it.
 */
export interface DiscordCommandsDeps {
  publicBaseUrl?: string;
  getQuote(symbol: string): Promise<Quote | null>;
  getFxRate(): Promise<FxRate>;
  getHistoryBars?(symbol: string, days?: number): Promise<OhlcvBar[]>;
  getLatestHeadline?(
    symbol: string,
  ): Promise<{ title: string; source: string; url?: string; publishedAt?: string } | null>;
  getRecentTriage?(options?: {
    symbol?: string;
    sinceIso?: string;
    limit?: number;
  }): Promise<NewsTriageRecord[]>;
  getRecentSec8k?(symbol: string, limit?: number): Promise<Sec8kFilingEvent[]>;
  explainSymbolMovement?(symbol: string): Promise<{
    explanation: string;
    modelUsed: string;
  }>;
  generateDigestSummary?(
    items: readonly NewsTriageRecord[],
    hours: number,
  ): Promise<string>;
  getWatchlist(): Promise<WatchlistItem[]>;
  addWatchlistTicker(input: {
    symbol: string;
    alertSensitivity?: WatchlistAlertSensitivity;
    notes?: string;
  }): Promise<WatchlistItem>;
  removeWatchlistTicker(symbol: string): Promise<boolean>;
  addCustomWatchTopic(input: {
    query: string;
    linkedTickers: string[];
    severityBoost?: number;
  }): Promise<CustomWatchTopic>;
  getPortfolioSummary(): Promise<PortfolioSummary>;
  upsertPortfolioPosition(input: {
    symbol: string;
    shares: number;
    avgCost: number;
    costCurrency?: CurrencyCode;
    notes?: string;
  }): Promise<PortfolioPosition>;
  removePortfolioPosition(symbol: string): Promise<boolean>;
  setDiscordMute(
    duration: MuteDurationOption,
  ): Promise<{ mutedUntil: string | null; label: string }>;
  getServerHealth(): Promise<ServerHealthMetrics>;
  broadcastStateSync(domain: StateSyncDomain): void;
}

export type DiscordSlashCommandJson = ReturnType<SlashCommandBuilder['toJSON']>;

/**
 * Builds the 7 guild-scoped slash commands specified in Section 5.3:
 * `/quote`, `/why`, `/watch`, `/portfolio`, `/digest`, `/mute`, `/server`
 */
export function buildDiscordSlashCommands(): DiscordSlashCommandJson[] {
  const quoteCmd = new SlashCommandBuilder()
    .setName('quote')
    .setDescription(
      'Live USD + CAD price, day change, 52W range, portfolio P&L, and 5D chart',
    )
    .addStringOption((opt) =>
      opt
        .setName('symbol')
        .setDescription('Ticker symbol (e.g. NVDA, AAPL, XEQT.TO, SPY)')
        .setRequired(true),
    );

  const whyCmd = new SlashCommandBuilder()
    .setName('why')
    .setDescription(
      'Instant AI Catalyst Explainer: why is this stock moving right now?',
    )
    .addStringOption((opt) =>
      opt
        .setName('symbol')
        .setDescription('Ticker symbol (e.g. NVDA, TSLA, AMD)')
        .setRequired(true),
    );

  const watchCmd = new SlashCommandBuilder()
    .setName('watch')
    .setDescription(
      'Manage your Meridian watchlist or add a custom executive/supply-chain watch topic',
    )
    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription('Add any US, TSX (.TO), or ETF ticker to your watchlist')
        .addStringOption((opt) =>
          opt
            .setName('symbol')
            .setDescription('Ticker symbol (e.g. AMD, XEQT.TO, VFV.TO, SPY)')
            .setRequired(true),
        )
        .addStringOption((opt) =>
          opt
            .setName('sensitivity')
            .setDescription('Discord alert sensitivity for this stock')
            .addChoices(
              { name: 'Siren (CRITICAL + HIGH)', value: 'siren' },
              { name: 'Normal (CRITICAL)', value: 'normal' },
              { name: 'Silent (Web UI only)', value: 'silent' },
            ),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Remove a ticker from your watchlist')
        .addStringOption((opt) =>
          opt
            .setName('symbol')
            .setDescription('Ticker symbol to remove')
            .setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('list')
        .setDescription('List all tracked watchlist tickers and alert sensitivities'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('topic')
        .setDescription('Add a custom executive, product, or supply-chain watch topic')
        .addStringOption((opt) =>
          opt
            .setName('query')
            .setDescription('Phrase to watch (e.g. "TSMC Arizona" or "Jensen Huang")')
            .setRequired(true),
        )
        .addStringOption((opt) =>
          opt
            .setName('linked_tickers')
            .setDescription('Comma-separated tickers affected (e.g. NVDA,AAPL,AMD)')
            .setRequired(false),
        ),
    );

  const portfolioCmd = new SlashCommandBuilder()
    .setName('portfolio')
    .setDescription('Check dual-currency CAD/USD portfolio P&L or log a position')
    .addSubcommand((sub) =>
      sub
        .setName('summary')
        .setDescription('View total portfolio value, unrealized gain, and Today P&L'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription('Add or update a portfolio position')
        .addStringOption((opt) =>
          opt
            .setName('symbol')
            .setDescription('Ticker symbol (e.g. NVDA, XEQT.TO)')
            .setRequired(true),
        )
        .addNumberOption((opt) =>
          opt
            .setName('shares')
            .setDescription('Number of shares held')
            .setRequired(true),
        )
        .addNumberOption((opt) =>
          opt
            .setName('avg_cost')
            .setDescription('Average cost per share')
            .setRequired(true),
        )
        .addStringOption((opt) =>
          opt
            .setName('currency')
            .setDescription('Cost basis currency (USD or CAD)')
            .addChoices(
              { name: 'USD', value: 'USD' },
              { name: 'CAD', value: 'CAD' },
            ),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Remove a position from your portfolio')
        .addStringOption((opt) =>
          opt
            .setName('symbol')
            .setDescription('Ticker symbol to remove')
            .setRequired(true),
        ),
    );

  const digestCmd = new SlashCommandBuilder()
    .setName('digest')
    .setDescription(
      'On-demand executive catch-up of CRITICAL and HIGH catalysts for your tracked stocks',
    )
    .addIntegerOption((opt) =>
      opt
        .setName('hours')
        .setDescription('Lookback window in hours (default: 12)')
        .setMinValue(1)
        .setMaxValue(72)
        .setRequired(false),
    );

  const muteCmd = new SlashCommandBuilder()
    .setName('mute')
    .setDescription('Pause non-CRITICAL Discord alerts temporarily (or unmute)')
    .addStringOption((opt) =>
      opt
        .setName('duration')
        .setDescription('Mute duration')
        .setRequired(true)
        .addChoices(
          { name: '1 Hour', value: '1h' },
          { name: '4 Hours', value: '4h' },
          { name: '8 Hours', value: '8h' },
          { name: 'Until Market Open', value: 'until_open' },
          { name: 'Unmute (Resume All)', value: 'unmute' },
        ),
    );

  const serverCmd = new SlashCommandBuilder()
    .setName('server')
    .setDescription(
      'Live Broken-Laptop Telemetry: RAM, SQLite size, feed freshness & Gemini Free-Tier Quota',
    );

  return [
    quoteCmd.toJSON(),
    whyCmd.toJSON(),
    watchCmd.toJSON(),
    portfolioCmd.toJSON(),
    digestCmd.toJSON(),
    muteCmd.toJSON(),
    serverCmd.toJSON(),
  ];
}

function getSubcommandSafe(
  interaction: ChatInputCommandInteraction,
  fallbackOptionName?: string,
): string | null {
  try {
    const sub = interaction.options?.getSubcommand?.(false);
    if (sub) return sub;
  } catch {
    // Fallback when mocked interaction doesn't implement getSubcommand
  }
  if (fallbackOptionName) {
    return interaction.options?.getString?.(fallbackOptionName) ?? null;
  }
  return null;
}

/**
 * Dispatches incoming Discord `/quote`, `/why`, `/watch`, `/portfolio`,
 * `/digest`, `/mute`, and `/server` slash commands.
 */
export async function handleDiscordSlashCommand(
  interaction: ChatInputCommandInteraction,
  deps: DiscordCommandsDeps,
): Promise<void> {
  const commandName = interaction.commandName;

  if (commandName === 'quote') {
    await interaction.deferReply();
    const rawSym = interaction.options.getString('symbol', true);
    const symbol = normalizeTickerSymbol(rawSym);
    const [quote, fx, portfolio, latestHeadline, bars] = await Promise.all([
      deps.getQuote(symbol),
      deps.getFxRate(),
      deps.getPortfolioSummary(),
      deps.getLatestHeadline ? deps.getLatestHeadline(symbol) : Promise.resolve(null),
      deps.getHistoryBars ? deps.getHistoryBars(symbol, 7) : Promise.resolve([]),
    ]);

    if (!quote) {
      await interaction.editReply({
        content: `Live quote for \`${symbol}\` is currently unavailable from Yahoo Finance. Check the ticker symbol and try again.`,
      });
      return;
    }

    const positionMetrics =
      portfolio.positions.find(
        (p) => normalizeTickerSymbol(p.position.symbol) === symbol,
      ) ?? null;

    const embed = buildQuoteEmbed({
      symbol,
      quote,
      fxRate: fx.rate,
      positionMetrics,
      latestHeadline,
      publicBaseUrl: deps.publicBaseUrl,
    });

    if (bars.length >= 2) {
      const pngBuffer = renderDiscordChartPng({
        symbol,
        companyName: quote.name,
        bars,
        quote,
        rangeLabel: '5D',
      });
      const attachmentName = `${symbol.replace(/[^A-Z0-9.-]/gi, '_')}-5d.png`;
      const attachment = new AttachmentBuilder(pngBuffer, {
        name: attachmentName,
      });
      embed.setImage(`attachment://${attachmentName}`);
      await interaction.editReply({
        embeds: [embed],
        files: [attachment],
      });
      return;
    }

    await interaction.editReply({ embeds: [embed] });
    return;
  }

  if (commandName === 'why') {
    await interaction.deferReply();
    const rawSym = interaction.options.getString('symbol', true);
    const symbol = normalizeTickerSymbol(rawSym);

    const [quote, recentTriage, recent8k, aiResult] = await Promise.all([
      deps.getQuote(symbol),
      deps.getRecentTriage
        ? deps.getRecentTriage({ symbol, limit: 5 })
        : Promise.resolve([]),
      deps.getRecentSec8k ? deps.getRecentSec8k(symbol, 3) : Promise.resolve([]),
      deps.explainSymbolMovement
        ? deps.explainSymbolMovement(symbol)
        : Promise.resolve(null),
    ]);

    let explanation = aiResult?.explanation ?? '';
    const modelUsed = aiResult?.modelUsed ?? 'heuristic';

    if (!explanation) {
      if (recentTriage.length > 0) {
        const top = recentTriage[0];
        explanation =
          top.whyItMatters ??
          `${symbol} has ${recentTriage.length} recent triaged catalyst(s), led by "${top.headline}" (${top.source}, severity ${top.severity}).`;
      } else if (recent8k.length > 0) {
        const top8k = recent8k[0];
        explanation = `${symbol} recently filed SEC Form 8-K (Items: ${top8k.itemCodes.join(', ') || 'General'}) on ${top8k.filingDate}.`;
      } else if (quote) {
        explanation = `${symbol} is trading at $${quote.priceUsd.toFixed(2)} USD (${quote.changePct >= 0 ? '+' : ''}${quote.changePct.toFixed(2)}%) with no CRITICAL or HIGH news catalyst logged in the last 24 hours.`;
      } else {
        explanation = `No live quote or recent critical catalyst found for ${symbol}.`;
      }
    }

    const embed = buildWhyEmbed({
      symbol,
      quote,
      explanation,
      recentTriage,
      recent8k,
      modelUsed,
      publicBaseUrl: deps.publicBaseUrl,
    });

    await interaction.editReply({ embeds: [embed] });
    return;
  }

  if (commandName === 'watch') {
    await interaction.deferReply();
    const sub = getSubcommandSafe(interaction, 'action') ?? 'list';

    if (sub === 'add') {
      const rawSym =
        interaction.options.getString('symbol') ??
        interaction.options.getString('value') ??
        '';
      const symbol = normalizeTickerSymbol(rawSym);
      if (!symbol) {
        await interaction.editReply({
          content: 'Please provide a valid ticker symbol (e.g. `/watch add AMD`).',
        });
        return;
      }
      const sensitivity =
        (interaction.options.getString('sensitivity') as WatchlistAlertSensitivity | null) ??
        'normal';

      const added = await deps.addWatchlistTicker({
        symbol,
        alertSensitivity: sensitivity,
      });
      deps.broadcastStateSync('watchlist');

      await interaction.editReply({
        content: `✅ Added **${added.symbol}** to your Meridian Watchlist (sensitivity: \`${added.alertSensitivity}\`, custom: \`${added.isCustom}\`). Synced live to Web UI.`,
      });
      return;
    }

    if (sub === 'remove') {
      const rawSym =
        interaction.options.getString('symbol') ??
        interaction.options.getString('value') ??
        '';
      const symbol = normalizeTickerSymbol(rawSym);
      const removed = await deps.removeWatchlistTicker(symbol);
      deps.broadcastStateSync('watchlist');

      await interaction.editReply({
        content: removed
          ? `🗑️ Removed **${symbol}** from your Meridian Watchlist. Synced live to Web UI.`
          : `Ticker **${symbol}** was not in your watchlist.`,
      });
      return;
    }

    if (sub === 'topic') {
      const query =
        interaction.options.getString('query') ??
        interaction.options.getString('value') ??
        '';
      const rawTickers = interaction.options.getString('linked_tickers') ?? '';
      const linkedTickers = rawTickers
        .split(',')
        .map((s) => normalizeTickerSymbol(s))
        .filter(Boolean);

      const topic = await deps.addCustomWatchTopic({
        query: query.trim(),
        linkedTickers,
        severityBoost: 20,
      });
      deps.broadcastStateSync('topics');

      const tickersNote =
        topic.linkedTickers.length > 0
          ? ` → linked to \`${topic.linkedTickers.join(', ')}\``
          : '';
      await interaction.editReply({
        content: `🎯 Added custom watch topic **"${topic.query}"**${tickersNote} (+${topic.severityBoost} triage score boost). Synced live to Web UI.`,
      });
      return;
    }

    // Default: list watchlist
    const items = await deps.getWatchlist();
    const formatted =
      items.length === 0
        ? 'Your watchlist is empty.'
        : items
            .map(
              (item) =>
                `• **${item.symbol}** (\`${item.alertSensitivity}\`${item.isCustom ? ' • custom' : ''})`,
            )
            .join('\n');
    await interaction.editReply({
      content: `**Meridian V2 Tracked Watchlist (${items.length}):**\n${formatted}`,
    });
    return;
  }

  if (commandName === 'portfolio') {
    await interaction.deferReply();
    const sub = getSubcommandSafe(interaction, 'action') ?? 'summary';

    if (sub === 'add') {
      const rawSym = interaction.options.getString('symbol', true);
      const symbol = normalizeTickerSymbol(rawSym);
      const shares = interaction.options.getNumber('shares', true);
      const avgCost = interaction.options.getNumber('avg_cost', true);
      const costCurrency =
        (interaction.options.getString('currency') as CurrencyCode | null) ?? 'USD';

      await deps.upsertPortfolioPosition({
        symbol,
        shares,
        avgCost,
        costCurrency,
      });
      deps.broadcastStateSync('portfolio');

      const summary = await deps.getPortfolioSummary();
      const embed = buildPortfolioEmbed({
        summary,
        publicBaseUrl: deps.publicBaseUrl,
      });

      await interaction.editReply({
        content: `✅ Updated portfolio position: **${symbol}** (\`${shares} shares @ ${avgCost.toFixed(2)} ${costCurrency}\`). Synced live to Web UI.`,
        embeds: [embed],
      });
      return;
    }

    if (sub === 'remove') {
      const rawSym = interaction.options.getString('symbol', true);
      const symbol = normalizeTickerSymbol(rawSym);
      const removed = await deps.removePortfolioPosition(symbol);
      deps.broadcastStateSync('portfolio');

      await interaction.editReply({
        content: removed
          ? `🗑️ Removed **${symbol}** from your portfolio. Synced live to Web UI.`
          : `No portfolio position found for **${symbol}**.`,
      });
      return;
    }

    const summary = await deps.getPortfolioSummary();
    const embed = buildPortfolioEmbed({
      summary,
      publicBaseUrl: deps.publicBaseUrl,
    });
    await interaction.editReply({ embeds: [embed] });
    return;
  }

  if (commandName === 'digest') {
    await interaction.deferReply();
    const hours = Math.max(
      1,
      Math.min(72, interaction.options.getInteger('hours') ?? 12),
    );
    const sinceIso = new Date(Date.now() - hours * 3600_000).toISOString();
    const allItems = deps.getRecentTriage
      ? await deps.getRecentTriage({ sinceIso, limit: 25 })
      : [];
    const filtered = allItems.filter(
      (item) => item.severity === 'CRITICAL' || item.severity === 'HIGH',
    );
    const summaryText =
      deps.generateDigestSummary && filtered.length > 0
        ? await deps.generateDigestSummary(filtered, hours)
        : undefined;

    const embed = buildDigestEmbed({
      hours,
      items: filtered,
      summaryText,
      publicBaseUrl: deps.publicBaseUrl,
    });

    await interaction.editReply({ embeds: [embed] });
    return;
  }

  if (commandName === 'mute') {
    await interaction.deferReply();
    const duration =
      (interaction.options.getString('duration', true) as MuteDurationOption) ??
      '1h';
    const result = await deps.setDiscordMute(duration);
    deps.broadcastStateSync('settings');

    await interaction.editReply({
      content:
        duration === 'unmute' || !result.mutedUntil
          ? '🔔 Non-CRITICAL Discord alerts resumed (`unmuted`).'
          : `🔕 Non-CRITICAL Discord alerts paused for **${result.label}** (until \`${result.mutedUntil}\`). CRITICAL alerts will continue to wake you.`,
    });
    return;
  }

  if (commandName === 'server') {
    await interaction.deferReply();
    const health = await deps.getServerHealth();
    const embed = buildServerHealthEmbed({ health });
    await interaction.editReply({ embeds: [embed] });
  }
}

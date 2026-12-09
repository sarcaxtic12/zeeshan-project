import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
} from 'discord.js';
import type {
  CatalystType,
  CompanyProfile,
  CurrencyCode,
  InsiderTrade,
  NewsTriageRecord,
  PortfolioPosition,
  PortfolioPositionMetrics,
  PortfolioSummary,
  PriceAnomalyEvent,
  Quote,
  Sec8kFilingEvent,
  ServerHealthMetrics,
  SurpriseFactor,
  TimeHorizon,
} from '@meridian/shared';

/**
 * Authoritative Meridian V2 Discord Embed Color Palette (Section 5.2)
 */
export const DISCORD_EMBED_COLORS = {
  BEARISH_CRITICAL: 0xd9534f, // Soft Coral Red (#D9534F)
  BULLISH_CRITICAL: 0x2f9e66, // Sage Green (#2F9E66)
  MIXED_AMBER: 0xd98a2b, // Warm Amber (#D98A2B)
  SEC_MINERAL_BLUE: 0x3b82b6, // Mineral Blue (#3B82B6)
  NEUTRAL_SLATE: 0x536275, // Warm Slate (#536275)
} as const;

export type TriageButtonActionKind = 'deep' | 'chart' | 'mute' | 'noise';

export interface ParsedTriageButtonId {
  kind: TriageButtonActionKind;
  target: string;
}

const CATALYST_LABELS: Record<CatalystType, string> = {
  executive_conduct: 'EXECUTIVE GOVERNANCE',
  sec_8k_material: 'SEC 8-K MATERIAL',
  earnings_shock: 'EARNINGS SHOCK',
  regulatory_legal: 'REGULATORY / LEGAL',
  supply_chain: 'SUPPLY CHAIN',
  ma_deal: 'M&A / DEAL',
  macro_shock: 'MACRO SHOCK',
  price_anomaly: 'INTRADAY ANOMALY',
  product_launch: 'PRODUCT CATALYST',
  insider_activity: 'INSIDER CLUSTER',
  general_news: 'MARKET NEWS',
};

const SURPRISE_LABELS: Record<SurpriseFactor, string> = {
  genuine_surprise: 'Genuine Surprise',
  developing: 'Developing Story',
  priced_in: 'Priced In',
  unknown: 'Unclassified',
};

const HORIZON_LABELS: Record<TimeHorizon, string> = {
  intraday: 'Immediate Intraday',
  multi_day: 'Multi-Day',
  structural: 'Long-Term Structural',
  unknown: 'General',
};

function clampText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}

function formatMoney(amount: number, currency: 'USD' | 'CAD' = 'USD'): string {
  const prefix = currency === 'CAD' ? 'C$' : '$';
  const sign = amount < 0 ? '-' : '';
  const abs = Math.abs(amount);
  return `${sign}${prefix}${abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatSignedMoney(
  amount: number,
  currency: 'USD' | 'CAD' = 'USD',
): string {
  const prefix = currency === 'CAD' ? 'C$' : '$';
  const sign = amount > 0 ? '+' : amount < 0 ? '-' : '';
  const abs = Math.abs(amount);
  return `${sign}${prefix}${abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatSignedPct(pct: number): string {
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(2)}%`;
}

function buildPwaDeepLink(
  publicBaseUrl: string | undefined,
  routePath: string,
): string | null {
  const cleaned = publicBaseUrl?.trim().replace(/\/+$/, '');
  if (!cleaned || (!cleaned.startsWith('http://') && !cleaned.startsWith('https://'))) {
    return null;
  }
  const normalizedRoute = routePath.startsWith('/') ? routePath : `/${routePath}`;
  return `${cleaned}${normalizedRoute}`;
}

export function formatCatalystLabel(catalystType: CatalystType): string {
  return CATALYST_LABELS[catalystType] ?? 'MARKET CATALYST';
}

export function resolveTriageEmbedColor(
  triage: Pick<NewsTriageRecord, 'catalystType' | 'impactDirection' | 'severity'>,
): number {
  if (
    triage.catalystType === 'sec_8k_material' &&
    triage.severity !== 'CRITICAL'
  ) {
    return DISCORD_EMBED_COLORS.SEC_MINERAL_BLUE;
  }
  if (triage.impactDirection === 'bearish') {
    return DISCORD_EMBED_COLORS.BEARISH_CRITICAL;
  }
  if (triage.impactDirection === 'bullish') {
    return DISCORD_EMBED_COLORS.BULLISH_CRITICAL;
  }
  return DISCORD_EMBED_COLORS.MIXED_AMBER;
}

/**
 * Builds the 4 interactive buttons required by Section 5.2:
 *   1. 🔍 Deep Dive (Gemini)  -> `triage:deep:<triageId>`
 *   2. 📈 5D Chart            -> `triage:chart:<symbol>`
 *   3. 🔕 Mute Story 6h       -> `triage:mute:<clusterKey>`
 *   4. 🚫 False Alarm         -> `triage:noise:<triageId>`
 */
export function buildTriageActionRow(options: {
  triageId: string;
  symbol: string;
  clusterKey: string;
}): ActionRowBuilder<ButtonBuilder> {
  const safeTriageId = options.triageId.slice(0, 75);
  const safeSymbol = (options.symbol || 'SPY').slice(0, 20).toUpperCase();
  const safeClusterKey = options.clusterKey.slice(0, 75);

  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`triage:deep:${safeTriageId}`)
      .setLabel('🔍 Deep Dive (Gemini)')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`triage:chart:${safeSymbol}`)
      .setLabel('📈 5D Chart')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`triage:mute:${safeClusterKey}`)
      .setLabel('🔕 Mute Story 6h')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`triage:noise:${safeTriageId}`)
      .setLabel('🚫 False Alarm (Train Filter)')
      .setStyle(ButtonStyle.Danger),
  );
}

export function parseTriageButtonCustomId(
  customId: string,
): ParsedTriageButtonId | null {
  if (!customId.startsWith('triage:')) return null;
  const parts = customId.split(':');
  if (parts.length < 3) return null;
  const kind = parts[1] as TriageButtonActionKind;
  if (
    kind !== 'deep' &&
    kind !== 'chart' &&
    kind !== 'mute' &&
    kind !== 'noise'
  ) {
    return null;
  }
  const target = parts.slice(2).join(':').trim();
  if (!target) return null;
  return { kind, target };
}

export interface BuildTriageEmbedInput {
  triage: NewsTriageRecord;
  quote?: Quote | null;
  position?: PortfolioPosition | null;
  fxRate?: number | null;
  publicBaseUrl?: string;
  ownerUserId?: string;
}

/**
 * Formats a CRITICAL or HIGH news triage record into an information-dense
 * Discord Embed with live dual-currency price, portfolio dollar exposure,
 * matched entity provenance, Gemini explanation, and PWA deep link.
 */
export function buildTriageAlertEmbed(
  input: BuildTriageEmbedInput,
): EmbedBuilder {
  const { triage, quote, position } = input;
  const primarySymbol =
    triage.affectedTickers[0] ??
    triage.priceContext?.symbol ??
    quote?.symbol ??
    'MARKET';

  const fx =
    triage.priceContext?.fxRate ??
    quote?.fxRate ??
    (input.fxRate != null && input.fxRate > 0 ? input.fxRate : null);

  const priceUsd = triage.priceContext?.priceUsd ?? quote?.priceUsd ?? null;
  const priceCad =
    triage.priceContext?.priceCad ??
    quote?.priceCad ??
    (priceUsd !== null && fx !== null ? priceUsd * fx : null);
  const deltaPct =
    triage.priceContext?.delta15mPct ??
    triage.priceContext?.dayChangePct ??
    quote?.changePct ??
    null;
  const relVol = triage.priceContext?.relativeVolume ?? null;

  const titlePrefix = `[${triage.severity} • ${formatCatalystLabel(triage.catalystType)}]`;
  const fullTitle = clampText(
    `${titlePrefix} ${primarySymbol} — ${triage.headline}`,
    256,
  );

  const whyText =
    triage.whyItMatters?.trim() ||
    'High-signal market catalyst detected by Meridian Sentinel.';
  const pwaLink = buildPwaDeepLink(
    input.publicBaseUrl,
    primarySymbol !== 'MARKET'
      ? `/stock/${encodeURIComponent(primarySymbol)}`
      : '/news',
  );

  const descriptionLines = [`> *${whyText}*`];
  if (triage.marketImpactHypothesis) {
    descriptionLines.push(`\n**Thesis:** ${triage.marketImpactHypothesis}`);
  }
  if (pwaLink) {
    descriptionLines.push(`\n[**Open in Meridian PWA →**](${pwaLink})`);
  }

  const embed = new EmbedBuilder()
    .setColor(resolveTriageEmbedColor(triage))
    .setTitle(fullTitle)
    .setDescription(clampText(descriptionLines.join('\n'), 4000))
    .setTimestamp(new Date(triage.createdAt || Date.now()));

  if (triage.url && triage.url.startsWith('http')) {
    embed.setURL(triage.url);
  }

  // Field 1: Live Price & Delta
  if (priceUsd !== null) {
    const cadPart =
      priceCad !== null ? ` (\`${formatMoney(priceCad, 'CAD')} CAD\`)` : '';
    const deltaPart =
      deltaPct !== null ? ` • **Delta:** \`${formatSignedPct(deltaPct)}\`` : '';
    const volPart =
      relVol !== null && Number.isFinite(relVol)
        ? ` (\`${relVol.toFixed(1)}x vol\`)`
        : '';
    embed.addFields({
      name: 'Live Price',
      value: `\`${formatMoney(priceUsd, 'USD')} USD\`${cadPart}${deltaPart}${volPart}`,
      inline: true,
    });
  }

  // Field 2: Your Exposure (automatically shown if ticker is in portfolio_positions)
  if (position && position.shares > 0 && priceUsd !== null) {
    const effectivePct = deltaPct ?? 0;
    const positionValueUsd = position.shares * priceUsd;
    const impactUsd = positionValueUsd * (effectivePct / 100);
    const impactCadPart =
      fx !== null ? ` (\`${formatSignedMoney(impactUsd * fx, 'CAD')}\`)` : '';
    embed.addFields({
      name: 'Your Exposure',
      value: `\`${position.shares} shares\` • Est. Impact: \`${formatSignedMoney(impactUsd, 'USD')} USD\`${impactCadPart}`,
      inline: true,
    });
  }

  // Field 3: Matched Entity
  const entityValue =
    triage.matchedEntities.length > 0
      ? triage.matchedEntities.join(', ')
      : triage.affectedTickers.join(', ') || primarySymbol;
  embed.addFields({
    name: 'Matched Entity',
    value: clampText(`\`${entityValue}\``, 1024),
    inline: true,
  });

  // Field 4: Catalyst & Confidence
  const confidencePct = Math.round(
    (triage.confidence <= 1 ? triage.confidence * 100 : triage.confidence),
  );
  const directionLabel =
    triage.impactDirection.charAt(0).toUpperCase() +
    triage.impactDirection.slice(1);
  embed.addFields({
    name: 'Catalyst & Confidence',
    value: `${formatCatalystLabel(triage.catalystType)} • **${directionLabel}** • \`${confidencePct}% AI Confidence\``,
    inline: true,
  });

  // Field 5: Relevancy, Surprise & Horizon
  embed.addFields({
    name: 'Intelligence Pulse',
    value: `Relevancy \`${triage.relevancyScore}%\` • ${SURPRISE_LABELS[triage.surpriseFactor]} • ${HORIZON_LABELS[triage.timeHorizon]}`,
    inline: true,
  });

  embed.setFooter({
    text: clampText(
      `Sources (${triage.sourceCount}): ${triage.source} • Triaged by ${triage.modelUsed ?? 'heuristic'} • ID #${triage.id}`,
      2048,
    ),
  });

  return embed;
}

export function buildTriageAlertMessage(input: BuildTriageEmbedInput): {
  content?: string;
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<ButtonBuilder>[];
} {
  const primarySymbol =
    input.triage.affectedTickers[0] ??
    input.triage.priceContext?.symbol ??
    input.quote?.symbol ??
    'SPY';
  const embed = buildTriageAlertEmbed(input);
  const row = buildTriageActionRow({
    triageId: input.triage.id,
    symbol: primarySymbol,
    clusterKey: input.triage.clusterKey,
  });
  const shouldMentionOwner =
    input.triage.severity === 'CRITICAL' &&
    Boolean(input.ownerUserId && input.ownerUserId.trim().length > 0);

  return {
    content: shouldMentionOwner
      ? `<@${input.ownerUserId!.trim()}> 🚨 **CRITICAL MARKET ALERT — ${primarySymbol}**`
      : undefined,
    embeds: [embed],
    components: [row],
  };
}

export interface BuildSec8kEmbedInput {
  event: Sec8kFilingEvent;
  quote?: Quote | null;
  position?: PortfolioPosition | null;
  fxRate?: number | null;
  publicBaseUrl?: string;
  ownerUserId?: string;
}

export function buildSec8kEmbed(input: BuildSec8kEmbedInput): EmbedBuilder {
  const { event, quote, position } = input;
  const isCritical8k =
    event.severity === 'CRITICAL' ||
    event.itemCodes.some((c) => c === '4.02' || c === '5.02' || c === '1.05');
  const color = isCritical8k
    ? DISCORD_EMBED_COLORS.BEARISH_CRITICAL
    : DISCORD_EMBED_COLORS.SEC_MINERAL_BLUE;

  const itemsText =
    event.itemCodes.length > 0
      ? event.itemCodes
          .map((code, idx) => {
            const label = event.itemLabels[idx];
            return label ? `Item ${code} (${label})` : `Item ${code}`;
          })
          .join(' • ')
      : 'Form 8-K Material Event';

  const pwaLink = buildPwaDeepLink(
    input.publicBaseUrl,
    `/stock/${encodeURIComponent(event.symbol)}`,
  );
  const summaryLines = [
    event.summary?.trim() ||
      `Official SEC Form 8-K filed by ${event.companyName} (${event.symbol}).`,
    `\n[**View SEC EDGAR Filing →**](${event.edgarUrl})`,
  ];
  if (pwaLink) {
    summaryLines.push(`[**Open in Meridian PWA →**](${pwaLink})`);
  }

  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(
      clampText(
        `[${event.severity} • SEC FORM 8-K] ${event.symbol} — ${event.companyName}`,
        256,
      ),
    )
    .setURL(event.edgarUrl)
    .setDescription(clampText(summaryLines.join('\n'), 4000))
    .addFields({
      name: 'Disclosed Items',
      value: clampText(itemsText, 1024),
      inline: false,
    });

  const fx =
    quote?.fxRate ??
    (input.fxRate != null && input.fxRate > 0 ? input.fxRate : null);
  if (quote) {
    const cadPart =
      quote.priceCad != null
        ? ` (\`${formatMoney(quote.priceCad, 'CAD')} CAD\`)`
        : '';
    embed.addFields({
      name: 'Live Price',
      value: `\`${formatMoney(quote.priceUsd, 'USD')} USD\`${cadPart} • \`${formatSignedPct(quote.changePct)}\``,
      inline: true,
    });
  }

  if (position && position.shares > 0 && quote) {
    const valUsd = position.shares * quote.priceUsd;
    const cadPart =
      fx !== null ? ` (\`${formatMoney(valUsd * fx, 'CAD')}\`)` : '';
    embed.addFields({
      name: 'Your Exposure',
      value: `\`${position.shares} shares\` • Value: \`${formatMoney(valUsd, 'USD')} USD\`${cadPart}`,
      inline: true,
    });
  }

  embed.setFooter({
    text: `SEC EDGAR Accession #${event.id} • Accepted ${event.acceptedAt}`,
  });

  return embed;
}

export function buildInsiderClusterEmbed(input: {
  symbol: string;
  trades: readonly InsiderTrade[];
  quote?: Quote | null;
  publicBaseUrl?: string;
}): EmbedBuilder {
  const { symbol, trades, quote } = input;
  const buyTrades = trades.filter((t) => t.transactionType === 'BUY');
  const activeList = buyTrades.length > 0 ? buyTrades : trades;
  const totalUsd = activeList.reduce((acc, t) => acc + (t.totalValueUsd || 0), 0);
  const distinctInsiders = new Set(activeList.map((t) => t.insiderName)).size;
  const isCluster = distinctInsiders >= 2 || activeList.some((t) => t.isClusterBuy);

  const lines = activeList.slice(0, 5).map((t) => {
    return `• **${t.insiderName}** (${t.role}): \`${t.transactionType}\` ${t.shares.toLocaleString('en-US')} sh @ \`${formatMoney(t.priceUsd, 'USD')}\` (\`${formatMoney(t.totalValueUsd, 'USD')}\`)`;
  });

  const pwaLink = buildPwaDeepLink(
    input.publicBaseUrl,
    `/stock/${encodeURIComponent(symbol)}`,
  );
  if (pwaLink) {
    lines.push(`\n[**Open in Meridian PWA →**](${pwaLink})`);
  }

  const embed = new EmbedBuilder()
    .setColor(
      isCluster
        ? DISCORD_EMBED_COLORS.BULLISH_CRITICAL
        : DISCORD_EMBED_COLORS.SEC_MINERAL_BLUE,
    )
    .setTitle(
      clampText(
        `[SEC FORM 4 • ${isCluster ? 'INSIDER CLUSTER BUY' : 'INSIDER FILING'}] ${symbol} — ${distinctInsiders} Insider(s)`,
        256,
      ),
    )
    .setDescription(clampText(lines.join('\n'), 4000))
    .addFields(
      {
        name: 'Total Disclosed Value',
        value: `\`${formatMoney(totalUsd, 'USD')} USD\``,
        inline: true,
      },
      {
        name: 'Distinct Insiders',
        value: `\`${distinctInsiders}\``,
        inline: true,
      },
    );

  if (quote) {
    const cadPart =
      quote.priceCad != null
        ? ` (\`${formatMoney(quote.priceCad, 'CAD')} CAD\`)`
        : '';
    embed.addFields({
      name: 'Live Price',
      value: `\`${formatMoney(quote.priceUsd, 'USD')} USD\`${cadPart}`,
      inline: true,
    });
  }

  embed.setFooter({
    text: `Official SEC EDGAR Form 4 XML • ${activeList[0]?.filingDate ?? new Date().toISOString().slice(0, 10)}`,
  });

  return embed;
}

export function buildAnomalyAlertEmbed(input: {
  anomaly: PriceAnomalyEvent;
  quote?: Quote | null;
  position?: PortfolioPosition | null;
  fxRate?: number | null;
  publicBaseUrl?: string;
}): EmbedBuilder {
  const { anomaly, quote, position } = input;
  const isUp = anomaly.direction === 'up' || anomaly.pctMove >= 0;
  const color = isUp
    ? DISCORD_EMBED_COLORS.BULLISH_CRITICAL
    : DISCORD_EMBED_COLORS.BEARISH_CRITICAL;

  const fx =
    quote?.fxRate ??
    (input.fxRate != null && input.fxRate > 0 ? input.fxRate : null);
  const priceCad = fx !== null ? anomaly.priceCurrentUsd * fx : null;

  const pwaLink = buildPwaDeepLink(
    input.publicBaseUrl,
    `/stock/${encodeURIComponent(anomaly.symbol)}`,
  );

  const descParts = [
    anomaly.explanation?.trim()
      ? `> *${anomaly.explanation.trim()}*`
      : `> *Sudden ${anomaly.windowMinutes}-minute price/volume anomaly detected on ${anomaly.symbol} (${formatSignedPct(anomaly.pctMove)} on ${anomaly.relativeVolume.toFixed(1)}x relative volume).*`,
  ];
  if (pwaLink) {
    descParts.push(`\n[**Open in Meridian PWA →**](${pwaLink})`);
  }

  const cadPart =
    priceCad !== null ? ` (\`${formatMoney(priceCad, 'CAD')} CAD\`)` : '';

  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(
      clampText(
        `[CRITICAL • INTRADAY ANOMALY] ${anomaly.symbol} moved ${formatSignedPct(anomaly.pctMove)} in ${anomaly.windowMinutes}m`,
        256,
      ),
    )
    .setDescription(clampText(descParts.join('\n'), 4000))
    .addFields(
      {
        name: 'Live Price',
        value: `\`${formatMoney(anomaly.priceCurrentUsd, 'USD')} USD\`${cadPart}`,
        inline: true,
      },
      {
        name: `${anomaly.windowMinutes}m Delta & Volume`,
        value: `\`${formatSignedPct(anomaly.pctMove)}\` • \`${anomaly.relativeVolume.toFixed(1)}x rel vol\``,
        inline: true,
      },
    );

  if (position && position.shares > 0) {
    const dollarMoveUsd =
      position.shares * (anomaly.priceCurrentUsd - anomaly.priceStartUsd);
    const impactCadPart =
      fx !== null
        ? ` (\`${formatSignedMoney(dollarMoveUsd * fx, 'CAD')}\`)`
        : '';
    embed.addFields({
      name: 'Your Exposure',
      value: `\`${position.shares} shares\` • Est. ${anomaly.windowMinutes}m Impact: \`${formatSignedMoney(dollarMoveUsd, 'USD')} USD\`${impactCadPart}`,
      inline: true,
    });
  }

  embed.setFooter({
    text: `Meridian Anomaly Detector • Trigger: ${anomaly.triggeredBy} • Detected ${anomaly.detectedAt}`,
  });

  return embed;
}

export function buildQuoteEmbed(input: {
  symbol: string;
  profile?: CompanyProfile | null;
  quote: Quote;
  fxRate: number | null;
  positionMetrics?: PortfolioPositionMetrics | null;
  latestHeadline?: {
    title: string;
    source: string;
    url?: string;
    publishedAt?: string;
  } | null;
  publicBaseUrl?: string;
}): EmbedBuilder {
  const { symbol, profile, quote, positionMetrics, latestHeadline } = input;
  const isGain = quote.changePct >= 0;
  const color = isGain
    ? DISCORD_EMBED_COLORS.BULLISH_CRITICAL
    : DISCORD_EMBED_COLORS.BEARISH_CRITICAL;
  const glyph = isGain ? '▲' : '▼';

  const relVol =
    quote.avgVolume && quote.avgVolume > 0
      ? `${(quote.volume / quote.avgVolume).toFixed(2)}x`
      : 'n/a';

  const cadValue =
    quote.priceCad != null
      ? ` • \`${formatMoney(quote.priceCad, 'CAD')} CAD\``
      : ' • `CAD unavailable`';

  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(
      `${symbol} — ${profile?.name ?? quote.name ?? symbol} (${glyph} ${formatSignedPct(quote.changePct)})`,
    )
    .addFields(
      {
        name: 'Live Price (USD / CAD)',
        value: `\`${formatMoney(quote.priceUsd, 'USD')} USD\`${cadValue}`,
        inline: true,
      },
      {
        name: 'Day Change',
        value: `\`${formatSignedMoney(quote.changeUsd, 'USD')}\` (\`${formatSignedPct(quote.changePct)}\`)`,
        inline: true,
      },
      {
        name: 'Day Range & Rel Volume',
        value: `\`${formatMoney(quote.lowUsd, 'USD')} – ${formatMoney(quote.highUsd, 'USD')}\` • Vol \`${relVol}\``,
        inline: true,
      },
    );

  if (profile && profile.fiftyTwoWeekHigh > 0) {
    embed.addFields({
      name: '52-Week Range',
      value: `\`${formatMoney(profile.fiftyTwoWeekLow, 'USD')} – ${formatMoney(profile.fiftyTwoWeekHigh, 'USD')}\``,
      inline: true,
    });
  }

  if (positionMetrics && positionMetrics.position.shares > 0) {
    const uUsd = positionMetrics.unrealizedGainUsd ?? 0;
    const uCadPart =
      positionMetrics.unrealizedGainCad != null
        ? ` / \`${formatSignedMoney(positionMetrics.unrealizedGainCad, 'CAD')}\``
        : '';
    const uPct = positionMetrics.unrealizedGainPct ?? 0;
    embed.addFields({
      name: 'Your Portfolio Position',
      value: `\`${positionMetrics.position.shares} sh\` • P&L: \`${formatSignedMoney(uUsd, 'USD')}\`${uCadPart} (\`${formatSignedPct(uPct)}\`)`,
      inline: false,
    });
  }

  if (latestHeadline) {
    const linkText =
      latestHeadline.url && latestHeadline.url.startsWith('http')
        ? `[${latestHeadline.title}](${latestHeadline.url})`
        : latestHeadline.title;
    embed.addFields({
      name: `Latest Verified Headline (${latestHeadline.source})`,
      value: clampText(linkText, 1024),
      inline: false,
    });
  }

  const pwaLink = buildPwaDeepLink(
    input.publicBaseUrl,
    `/stock/${encodeURIComponent(symbol)}`,
  );
  if (pwaLink) {
    embed.setDescription(`[**Open ${symbol} in Meridian PWA →**](${pwaLink})`);
  }

  embed.setFooter({
    text: `Provenance: ${quote.provenance} (${quote.source}) • As of ${quote.asOf}`,
  });

  return embed;
}

export function buildWhyEmbed(input: {
  symbol: string;
  quote?: Quote | null;
  explanation: string;
  recentTriage?: readonly NewsTriageRecord[];
  recent8k?: readonly Sec8kFilingEvent[];
  modelUsed?: string;
  publicBaseUrl?: string;
}): EmbedBuilder {
  const { symbol, quote, explanation, recentTriage, recent8k } = input;
  const isGain = (quote?.changePct ?? 0) >= 0;
  const color = quote
    ? isGain
      ? DISCORD_EMBED_COLORS.BULLISH_CRITICAL
      : DISCORD_EMBED_COLORS.BEARISH_CRITICAL
    : DISCORD_EMBED_COLORS.SEC_MINERAL_BLUE;

  const pwaLink = buildPwaDeepLink(
    input.publicBaseUrl,
    `/stock/${encodeURIComponent(symbol)}`,
  );

  const descLines = [explanation.trim()];
  if (pwaLink) {
    descLines.push(`\n[**Open ${symbol} in Meridian PWA →**](${pwaLink})`);
  }

  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(`Why Is ${symbol} Moving? — Meridian AI Catalyst Explainer`)
    .setDescription(clampText(descLines.join('\n'), 4000));

  if (quote) {
    const cadPart =
      quote.priceCad != null
        ? ` (\`${formatMoney(quote.priceCad, 'CAD')} CAD\`)`
        : '';
    embed.addFields({
      name: 'Live Price & Delta',
      value: `\`${formatMoney(quote.priceUsd, 'USD')} USD\`${cadPart} • \`${formatSignedPct(quote.changePct)}\``,
      inline: true,
    });
  }

  if (recentTriage && recentTriage.length > 0) {
    const topLines = recentTriage
      .slice(0, 3)
      .map(
        (t) =>
          `• **[${t.severity}]** ${clampText(t.headline, 110)} (*${t.source}*)`,
      )
      .join('\n');
    embed.addFields({
      name: 'Recent Triaged Catalysts',
      value: clampText(topLines, 1024),
      inline: false,
    });
  }

  if (recent8k && recent8k.length > 0) {
    const filingLines = recent8k
      .slice(0, 2)
      .map(
        (f) =>
          `• **8-K (${f.itemCodes.join(', ') || 'Filing'})** — ${f.filingDate}`,
      )
      .join('\n');
    embed.addFields({
      name: 'Recent SEC 8-K Filings',
      value: clampText(filingLines, 1024),
      inline: false,
    });
  }

  embed.setFooter({
    text: `Meridian V2 Catalyst Intelligence • Model: ${input.modelUsed ?? 'gemini-2.5-flash'}`,
  });

  return embed;
}

export function buildPortfolioEmbed(input: {
  summary: PortfolioSummary;
  primaryCurrency?: CurrencyCode;
  publicBaseUrl?: string;
}): EmbedBuilder {
  const { summary } = input;
  const isGain = summary.totalDayChangeUsd >= 0;
  const color = isGain
    ? DISCORD_EMBED_COLORS.BULLISH_CRITICAL
    : DISCORD_EMBED_COLORS.BEARISH_CRITICAL;

  const hasFx = summary.fxRate != null && summary.fxRate > 0;
  const positionLines =
    summary.positions.length === 0
      ? 'No portfolio positions recorded yet. Use `/portfolio add <symbol> <shares> <avg_cost>` or add from the Portfolio page.'
      : summary.positions
          .slice(0, 12)
          .map((item) => {
            const sym = item.position.symbol;
            const sh = item.position.shares;
            const valCad =
              item.marketValueCad != null
                ? `\`${formatMoney(item.marketValueCad, 'CAD')}\` / `
                : '';
            const valUsd = formatMoney(item.marketValueUsd ?? 0, 'USD');
            const gainPct = formatSignedPct(item.unrealizedGainPct ?? 0);
            const dayPct = formatSignedPct(item.dayChangePct ?? 0);
            return `• **${sym}** (\`${sh} sh\`): ${valCad}\`${valUsd}\` • Total \`${gainPct}\` • Day \`${dayPct}\``;
          })
          .join('\n');

  const pwaLink = buildPwaDeepLink(input.publicBaseUrl, '/portfolio');

  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle('Meridian V2 — Personal Portfolio & Dual-Currency P&L')
    .setDescription(
      clampText(
        pwaLink
          ? `${positionLines}\n\n[**Open Portfolio in Meridian PWA →**](${pwaLink})`
          : positionLines,
        4000,
      ),
    )
    .addFields(
      {
        name: 'Total Value (CAD / USD)',
        value: hasFx
          ? `\`${formatMoney(summary.totalMarketValueCad, 'CAD')}\` • \`${formatMoney(summary.totalMarketValueUsd, 'USD')}\``
          : `\`CAD unavailable\` • \`${formatMoney(summary.totalMarketValueUsd, 'USD')}\``,
        inline: true,
      },
      {
        name: "Today's P&L",
        value: hasFx
          ? `\`${formatSignedMoney(summary.totalDayChangeCad, 'CAD')}\` / \`${formatSignedMoney(summary.totalDayChangeUsd, 'USD')}\` (\`${formatSignedPct(summary.totalDayChangePct)}\`)`
          : `\`${formatSignedMoney(summary.totalDayChangeUsd, 'USD')}\` (\`${formatSignedPct(summary.totalDayChangePct)}\`)`,
        inline: true,
      },
      {
        name: 'Total Unrealized P&L',
        value: hasFx
          ? `\`${formatSignedMoney(summary.totalUnrealizedGainCad, 'CAD')}\` / \`${formatSignedMoney(summary.totalUnrealizedGainUsd, 'USD')}\` (\`${formatSignedPct(summary.totalUnrealizedGainPct)}\`)`
          : `\`${formatSignedMoney(summary.totalUnrealizedGainUsd, 'USD')}\` (\`${formatSignedPct(summary.totalUnrealizedGainPct)}\`)`,
        inline: true,
      },
    )
    .setFooter({
      text: `USD/CAD Rate: ${summary.fxRate != null ? summary.fxRate.toFixed(4) : 'unavailable'} • Provenance: ${summary.provenance} • As of ${summary.asOf}`,
    });

  return embed;
}

export function buildDigestEmbed(input: {
  hours: number;
  items: readonly NewsTriageRecord[];
  summaryText?: string;
  publicBaseUrl?: string;
}): EmbedBuilder {
  const { hours, items, summaryText } = input;
  const criticalCount = items.filter((i) => i.severity === 'CRITICAL').length;
  const highCount = items.filter((i) => i.severity === 'HIGH').length;

  const color =
    criticalCount > 0
      ? DISCORD_EMBED_COLORS.MIXED_AMBER
      : DISCORD_EMBED_COLORS.SEC_MINERAL_BLUE;

  const itemLines =
    items.length === 0
      ? `No CRITICAL or HIGH catalysts triggered over the last ${hours} hours.`
      : items
          .slice(0, 8)
          .map((item) => {
            const tickers = item.affectedTickers.join(', ') || 'MARKET';
            const why = item.whyItMatters ? ` — *${clampText(item.whyItMatters, 120)}*` : '';
            return `• **[${item.severity} • ${tickers}]** ${clampText(item.headline, 110)}${why}`;
          })
          .join('\n');

  const descParts = [];
  if (summaryText?.trim()) {
    descParts.push(`> *${summaryText.trim()}*\n`);
  }
  descParts.push(itemLines);

  const pwaLink = buildPwaDeepLink(input.publicBaseUrl, '/news');
  if (pwaLink) {
    descParts.push(`\n[**Open Critical News Radar in PWA →**](${pwaLink})`);
  }

  return new EmbedBuilder()
    .setColor(color)
    .setTitle(
      `Meridian On-Demand Executive Digest (Last ${hours}h • ${criticalCount} Critical, ${highCount} High)`,
    )
    .setDescription(clampText(descParts.join('\n'), 4000))
    .setFooter({
      text: 'On-demand /digest summary • Real-time alerts remain event-driven 24/7',
    });
}

function renderProgressBar(used: number, cap: number, width = 12): string {
  const safeCap = Math.max(1, cap);
  const ratio = Math.max(0, Math.min(1, used / safeCap));
  const filled = Math.round(ratio * width);
  const empty = Math.max(0, width - filled);
  return `[${'█'.repeat(filled)}${'░'.repeat(empty)}] ${used}/${safeCap}`;
}

export function buildServerHealthEmbed(input: {
  health: ServerHealthMetrics;
  title?: string;
  alertReasons?: readonly string[];
  isStartup?: boolean;
}): EmbedBuilder {
  const { health, alertReasons, isStartup } = input;
  const hasAlerts = Boolean(alertReasons && alertReasons.length > 0);
  const color = hasAlerts
    ? DISCORD_EMBED_COLORS.BEARISH_CRITICAL
    : isStartup
      ? DISCORD_EMBED_COLORS.BULLISH_CRITICAL
      : DISCORD_EMBED_COLORS.SEC_MINERAL_BLUE;

  const rssMb = (health.memoryRssBytes / (1024 * 1024)).toFixed(1);
  const dbMb = (health.dbSizeBytes / (1024 * 1024)).toFixed(1);
  const hours = Math.floor(health.uptimeSec / 3600);
  const mins = Math.floor((health.uptimeSec % 3600) / 60);

  const defaultTitle = isStartup
    ? `Meridian V2 Online — DB ${dbMb} MB, ${health.trackedTickersCount} tickers synced, Gemini Free Quota ${health.quota.totalUsedToday}/${health.quota.totalCapDaily} RPD`
    : hasAlerts
      ? '⚠️ Meridian V2 Broken-Laptop Watchdog Alert'
      : 'Meridian V2 — Broken-Laptop Server Telemetry';

  const feedSummary =
    health.feeds.length === 0
      ? 'All feeds initializing'
      : health.feeds
          .map(
            (f) =>
              `• **${f.name}**: \`${f.status}\` (${f.lastSuccessAt ? `last OK ${f.lastSuccessAt.slice(11, 19)}Z` : 'pending'})`,
          )
          .join('\n');

  const triageBar = renderProgressBar(
    health.quota.triageUsedToday,
    health.quota.triageCapDaily,
  );

  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(clampText(input.title ?? defaultTitle, 256))
    .addFields(
      {
        name: 'Memory RSS & Uptime',
        value: `\`${rssMb} MB / 350 MB cap\` • Uptime \`${hours}h ${mins}m\``,
        inline: true,
      },
      {
        name: 'SQLite WAL Database',
        value: `\`${dbMb} MB\` (${health.dbOk ? 'OK' : 'DEGRADED'}) • Backup: \`${health.lastBackupAt ? health.lastBackupAt.slice(0, 10) : 'none yet'}\``,
        inline: true,
      },
      {
        name: 'Tracked Universe',
        value: `\`${health.trackedTickersCount} tickers\` • Event Loop Lag \`${health.eventLoopLagMs.toFixed(1)}ms\``,
        inline: true,
      },
      {
        name: `Gemini Free-Tier Quota (Resets Midnight PT • ${health.quota.datePt})`,
        value: `**Triage (${health.quota.triageModel}):** \`${triageBar}\` (${health.quota.triageRemainingPct.toFixed(0)}% free)`,
        inline: false,
      },
      {
        name: 'Upstream Feed Freshness',
        value: clampText(feedSummary, 1024),
        inline: false,
      },
    )
    .setFooter({
      text: `Node ${health.nodeVersion} • Ubuntu Coexistence Mode (127.0.0.1:4100) • Checked ${health.checkedAt}`,
    });

  if (hasAlerts) {
    embed.setDescription(
      alertReasons!.map((reason) => `• ⚠️ **${reason}**`).join('\n'),
    );
  }

  return embed;
}

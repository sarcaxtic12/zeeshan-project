import {
  AttachmentBuilder,
  type ButtonInteraction,
  type EmbedBuilder,
} from 'discord.js';
import {
  normalizeTickerSymbol,
  type ChartCatalystMarker,
  type NewsTriageRecord,
  type NoiseBlocklistEntry,
  type NoiseBlocklistKind,
  type OhlcvBar,
  type Quote,
  type Sec8kFilingEvent,
  type StateSyncDomain,
  type TriageFeedbackAction,
} from '@meridian/shared';
import { renderDiscordChartPng } from './chartRenderer.js';
import {
  buildWhyEmbed,
  parseTriageButtonCustomId,
} from './embeds.js';

export interface DiscordInteractionsDeps {
  publicBaseUrl?: string;
  getTriageById(triageId: string): Promise<NewsTriageRecord | null>;
  getQuote(symbol: string): Promise<Quote | null>;
  getHistoryBars(symbol: string, days?: number): Promise<OhlcvBar[]>;
  getCatalystMarkers?(symbol: string): Promise<ChartCatalystMarker[]>;
  getRecentSec8k?(symbol: string, limit?: number): Promise<Sec8kFilingEvent[]>;
  runDeepDiveAnalysis?(triage: NewsTriageRecord): Promise<{
    explanation: string;
    modelUsed: string;
  }>;
  muteStoryCluster(
    clusterKey: string,
    durationHours?: number,
  ): Promise<{ clusterKey: string; mutedUntil: string }>;
  recordTriageFeedback(
    triageId: string,
    action: TriageFeedbackAction,
  ): Promise<{
    triage: NewsTriageRecord | null;
    blocklistEntry?: NoiseBlocklistEntry | null;
  }>;
  addNoiseBlocklistPattern?(input: {
    kind: NoiseBlocklistKind;
    pattern: string;
    reason?: string;
  }): Promise<NoiseBlocklistEntry>;
  broadcastStateSync(domain: StateSyncDomain): void;
}

export interface ButtonActionExecutionResult {
  content: string;
  embeds?: EmbedBuilder[];
  files?: AttachmentBuilder[];
}

const MAINSTREAM_NEWS_DOMAINS = new Set([
  'reuters.com',
  'bloomberg.com',
  'cnbc.com',
  'wsj.com',
  'ft.com',
  'apnews.com',
  'sec.gov',
  'finance.yahoo.com',
  'news.google.com',
  'marketwatch.com',
  'globenewswire.com',
  'prnewswire.com',
]);

/**
 * Extracts a self-training blocklist pattern from a false-alarm triage record.
 * If the URL belongs to a non-mainstream clickbait domain, blocks the domain;
 * otherwise builds a normalized title-prefix regex pattern.
 */
export function extractNoisePatternFromTriage(triage: NewsTriageRecord): {
  kind: NoiseBlocklistKind;
  pattern: string;
  reason: string;
} {
  try {
    if (triage.url && triage.url.startsWith('http')) {
      const parsed = new URL(triage.url);
      const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
      if (host && !MAINSTREAM_NEWS_DOMAINS.has(host)) {
        return {
          kind: 'domain',
          pattern: host,
          reason: `Trained via Discord [False Alarm] on triage #${triage.id}`,
        };
      }
    }
  } catch {
    // Fallback to title regex below
  }

  const words = triage.headline
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 3)
    .slice(0, 5);

  const escapedWords = words.map((w) =>
    w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
  );
  const pattern =
    escapedWords.length >= 2
      ? escapedWords.join('\\s+')
      : triage.source.trim() || triage.headline.slice(0, 32);
  const kind: NoiseBlocklistKind =
    escapedWords.length >= 2 ? 'title_regex' : 'source';

  return {
    kind,
    pattern,
    reason: `Trained via Discord [False Alarm] on "${triage.headline.slice(0, 72)}"`,
  };
}

/**
 * Pure programmatic executor for the 4 Discord alert buttons:
 *   - `triage:deep:<triageId>`
 *   - `triage:chart:<symbol>`
 *   - `triage:mute:<clusterKey>`
 *   - `triage:noise:<triageId>`
 */
export async function executeTriageButtonAction(
  customId: string,
  deps: DiscordInteractionsDeps,
): Promise<ButtonActionExecutionResult | null> {
  const parsed = parseTriageButtonCustomId(customId);
  if (!parsed) return null;

  if (parsed.kind === 'mute') {
    const clusterKey = parsed.target;
    const { mutedUntil } = await deps.muteStoryCluster(clusterKey, 6);
    return {
      content: `🔕 **Muted Story Cluster for 6 Hours**\nFollow-up rehashes of cluster \`${clusterKey}\` are suppressed until \`${mutedUntil}\` (unless severity escalates to CRITICAL).`,
    };
  }

  if (parsed.kind === 'noise') {
    const triageId = parsed.target;
    const feedbackResult = await deps.recordTriageFeedback(
      triageId,
      'false_alarm',
    );
    let blocklistEntry = feedbackResult.blocklistEntry ?? null;

    if (!blocklistEntry && feedbackResult.triage && deps.addNoiseBlocklistPattern) {
      const extracted = extractNoisePatternFromTriage(feedbackResult.triage);
      blocklistEntry = await deps.addNoiseBlocklistPattern(extracted);
    }

    if (feedbackResult.triage) {
      await deps.muteStoryCluster(feedbackResult.triage.clusterKey, 24);
    }

    deps.broadcastStateSync('noise_blocklist');

    const patternNote = blocklistEntry
      ? `\nAdded \`${blocklistEntry.kind}: ${blocklistEntry.pattern}\` to \`noise_blocklist\`.`
      : '';

    return {
      content: `🚫 **False Alarm Recorded — Stage-0 Filter Trained** (ID \`#${triageId}\`)${patternNote}\nSynced live to Web UI Settings.`,
    };
  }

  if (parsed.kind === 'chart') {
    const symbol = normalizeTickerSymbol(parsed.target);
    const [quote, bars, catalysts] = await Promise.all([
      deps.getQuote(symbol),
      deps.getHistoryBars(symbol, 7),
      deps.getCatalystMarkers ? deps.getCatalystMarkers(symbol) : Promise.resolve([]),
    ]);

    const pngBuffer = renderDiscordChartPng({
      symbol,
      companyName: quote?.name,
      bars,
      quote,
      catalysts,
      rangeLabel: '5D',
    });

    const filename = `${symbol.replace(/[^A-Z0-9.-]/gi, '_')}-5d-chart.png`;
    const attachment = new AttachmentBuilder(pngBuffer, { name: filename });

    return {
      content: `📈 **${symbol} — 5-Day Trajectory & SMA Chart**`,
      files: [attachment],
    };
  }

  if (parsed.kind === 'deep') {
    const triageId = parsed.target;
    const triage = await deps.getTriageById(triageId);
    if (!triage) {
      return {
        content: `Triage record \`#${triageId}\` was not found in SQLite.`,
      };
    }

    const primarySymbol = normalizeTickerSymbol(
      triage.affectedTickers[0] ?? triage.priceContext?.symbol ?? 'SPY',
    );

    const [quote, recent8k, deepResult] = await Promise.all([
      deps.getQuote(primarySymbol),
      deps.getRecentSec8k
        ? deps.getRecentSec8k(primarySymbol, 3)
        : Promise.resolve([]),
      deps.runDeepDiveAnalysis
        ? deps.runDeepDiveAnalysis(triage)
        : Promise.resolve(null),
    ]);

    const explanation =
      deepResult?.explanation ||
      [
        `**Catalyst Assessment (${triage.severity}):** ${triage.whyItMatters ?? triage.headline}`,
        triage.marketImpactHypothesis
          ? `**Market Impact Hypothesis:** ${triage.marketImpactHypothesis}`
          : '',
        `**Matched Entities:** ${triage.matchedEntities.join(', ') || primarySymbol}`,
        `**Surprise & Horizon:** ${triage.surpriseFactor} • ${triage.timeHorizon} (${triage.sourceCount} corroborating source(s))`,
      ]
        .filter(Boolean)
        .join('\n\n');

    const embed = buildWhyEmbed({
      symbol: primarySymbol,
      quote,
      explanation,
      recentTriage: [triage],
      recent8k,
      modelUsed: deepResult?.modelUsed ?? triage.modelUsed ?? 'gemini-2.5-flash',
      publicBaseUrl: deps.publicBaseUrl,
    });

    return {
      content: `🔍 **Deep Dive Analysis — ${primarySymbol}** (Triage \`#${triage.id}\`)`,
      embeds: [embed],
    };
  }

  return null;
}

/**
 * Handles a live `discord.js` `ButtonInteraction` triggered on an alert message.
 */
export async function handleDiscordButtonInteraction(
  interaction: ButtonInteraction,
  deps: DiscordInteractionsDeps,
): Promise<boolean> {
  if (!interaction.customId.startsWith('triage:')) {
    return false;
  }

  await interaction.deferReply();
  const result = await executeTriageButtonAction(interaction.customId, deps);
  if (!result) {
    await interaction.editReply({
      content: `Unrecognized triage button action: \`${interaction.customId}\``,
    });
    return true;
  }

  await interaction.editReply({
    content: result.content,
    embeds: result.embeds,
    files: result.files,
  });
  return true;
}

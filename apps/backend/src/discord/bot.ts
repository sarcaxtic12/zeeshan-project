import {
  Client,
  Events,
  GatewayIntentBits,
  REST,
  Routes,
  type AttachmentBuilder,
  type ButtonBuilder,
  type ActionRowBuilder,
  type ChatInputCommandInteraction,
  type ButtonInteraction,
  type EmbedBuilder,
} from 'discord.js';
import {
  DEFAULT_APP_SETTINGS,
  getMarketStatus,
  normalizeTickerSymbol,
  type AppSettings,
  type CatalystType,
  type ChartCatalystMarker,
  type CurrencyCode,
  type CustomWatchTopic,
  type DiscordCategoryToggles,
  type FxRate,
  type InsiderTrade,
  type NewsTriageRecord,
  type NoiseBlocklistEntry,
  type NoiseBlocklistKind,
  type OhlcvBar,
  type PortfolioPosition,
  type PortfolioSummary,
  type PriceAnomalyEvent,
  type Quote,
  type Sec8kFilingEvent,
  type ServerHealthMetrics,
  type StateSyncDomain,
  type TriageFeedbackAction,
  type WatchlistAlertSensitivity,
  type WatchlistItem,
} from '@meridian/shared';
import {
  buildDiscordSlashCommands,
  handleDiscordSlashCommand,
  type DiscordCommandsDeps,
  type MuteDurationOption,
} from './commands.js';
import {
  buildAnomalyAlertEmbed,
  buildInsiderClusterEmbed,
  buildSec8kEmbed,
  buildServerHealthEmbed,
  buildTriageActionRow,
  buildTriageAlertMessage,
} from './embeds.js';
import {
  handleDiscordButtonInteraction,
  type DiscordInteractionsDeps,
} from './interactions.js';
import { DiscordWatchdog } from './watchdog.js';

export type DiscordChannelTarget =
  | 'critical'
  | 'watchlist'
  | 'filings'
  | 'health';

export interface DiscordBotConfig {
  botToken?: string;
  guildId?: string;
  ownerUserId?: string;
  channelCritical?: string;
  channelWatchlist?: string;
  channelFilings?: string;
  channelHealth?: string;
  publicBaseUrl?: string;
}

export interface DiscordSendPayload {
  content?: string;
  embeds?: EmbedBuilder[];
  components?: ActionRowBuilder<ButtonBuilder>[];
  files?: AttachmentBuilder[];
}

export interface DiscordDispatchResult {
  sent: boolean;
  channelId?: string;
  messageId?: string;
  reason?: string;
}

/**
 * Dependency bag accepted by `createDiscordBotService`.
 * Every callback has a sensible fallback so the bot can be unit-tested or
 * wired incrementally into `ServiceContainer`.
 */
export interface DiscordBotServiceDeps {
  discordConfig: DiscordBotConfig;
  getSettings?(): Promise<AppSettings>;
  getWatchlist?(): Promise<WatchlistItem[]>;
  addWatchlistTicker?(input: {
    symbol: string;
    alertSensitivity?: WatchlistAlertSensitivity;
    notes?: string;
  }): Promise<WatchlistItem>;
  removeWatchlistTicker?(symbol: string): Promise<boolean>;
  addCustomWatchTopic?(input: {
    query: string;
    linkedTickers: string[];
    severityBoost?: number;
  }): Promise<CustomWatchTopic>;
  getPortfolioPositions?(): Promise<PortfolioPosition[]>;
  getPortfolioSummary?(): Promise<PortfolioSummary>;
  upsertPortfolioPosition?(input: {
    symbol: string;
    shares: number;
    avgCost: number;
    costCurrency?: CurrencyCode;
    notes?: string;
  }): Promise<PortfolioPosition>;
  removePortfolioPosition?(symbol: string): Promise<boolean>;
  getQuote?(symbol: string): Promise<Quote | null>;
  getFxRate?(): Promise<FxRate>;
  getHistoryBars?(symbol: string, days?: number): Promise<OhlcvBar[]>;
  getCatalystMarkers?(symbol: string): Promise<ChartCatalystMarker[]>;
  getLatestHeadline?(
    symbol: string,
  ): Promise<{ title: string; source: string; url?: string; publishedAt?: string } | null>;
  getTriageById?(triageId: string): Promise<NewsTriageRecord | null>;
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
  runDeepDiveAnalysis?(triage: NewsTriageRecord): Promise<{
    explanation: string;
    modelUsed: string;
  }>;
  muteStoryCluster?(
    clusterKey: string,
    durationHours?: number,
  ): Promise<{ clusterKey: string; mutedUntil: string }>;
  recordTriageFeedback?(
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
  getServerHealth?(): Promise<ServerHealthMetrics>;
  broadcastStateSync?(domain: StateSyncDomain): void;
  /**
   * Optional custom message transport hook for unit testing without a live Discord socket.
   */
  sendTransport?: (
    channelId: string,
    payload: DiscordSendPayload,
  ) => Promise<{ messageId: string }>;
}

export interface DiscordBotService {
  start(): Promise<void>;
  stop(): Promise<void>;
  close(): Promise<void>;
  isEnabled(): boolean;
  isConnected(): boolean;
  getLatencyMs(): number | null;
  getStatus(): {
    enabled: boolean;
    connected: boolean;
    latencyMs: number | null;
    guildId: string | null;
    mutedUntil: string | null;
  };
  resolveChannelId(target: DiscordChannelTarget): string | null;
  setTemporaryMute(
    duration: MuteDurationOption,
  ): Promise<{ mutedUntil: string | null; label: string }>;
  dispatchTriageAlert(
    triage: NewsTriageRecord,
  ): Promise<DiscordDispatchResult>;
  dispatchSec8kAlert(
    event: Sec8kFilingEvent,
  ): Promise<DiscordDispatchResult>;
  dispatchInsiderClusterAlert(
    symbol: string,
    trades: readonly InsiderTrade[],
  ): Promise<DiscordDispatchResult>;
  dispatchAnomalyAlert(
    anomaly: PriceAnomalyEvent,
  ): Promise<DiscordDispatchResult>;
  sendHealthAlert(
    health: ServerHealthMetrics,
    reasons: readonly string[],
  ): Promise<DiscordDispatchResult>;
  sendBackupNotification(info: {
    filename: string;
    sizeBytes: number;
  }): Promise<DiscordDispatchResult>;
  sendTestAlert(): Promise<{
    ok: boolean;
    sent: boolean;
    channelId?: string;
    messageId?: string;
    message: string;
  }>;
}

function mapCatalystToCategoryKey(
  catalystType: CatalystType,
): keyof DiscordCategoryToggles | null {
  switch (catalystType) {
    case 'executive_conduct':
      return 'executive';
    case 'sec_8k_material':
      return 'sec_8k';
    case 'price_anomaly':
      return 'anomaly';
    case 'supply_chain':
      return 'supply_chain';
    case 'macro_shock':
      return 'macro';
    case 'insider_activity':
      return 'insiders';
    case 'earnings_shock':
      return 'earnings';
    default:
      return null;
  }
}

function parseHhMmToMinutes(hhMm: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhMm.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

function getCurrentEtMinutes(now = new Date()): number {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(now);
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? 0) % 24;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return hour * 60 + minute;
}

export function isWithinQuietHoursEt(
  settings: Pick<
    AppSettings,
    'quietHoursEnabled' | 'quietHoursStartEt' | 'quietHoursEndEt'
  >,
  now = new Date(),
): boolean {
  if (!settings.quietHoursEnabled) return false;
  const startMin = parseHhMmToMinutes(settings.quietHoursStartEt);
  const endMin = parseHhMmToMinutes(settings.quietHoursEndEt);
  if (startMin === null || endMin === null) return false;
  const currentMin = getCurrentEtMinutes(now);

  if (startMin <= endMin) {
    return currentMin >= startMin && currentMin < endMin;
  }
  // Spans midnight (e.g., 23:00 -> 07:00)
  return currentMin >= startMin || currentMin < endMin;
}

/**
 * Evaluates whether a triage record should dispatch to Discord based on:
 * - Global `discordAlertProfile` (`critical_only` | `high_signal` | `broad_pulse` | `custom`)
 * - Category toggles (`discordCategories`)
 * - Per-stock Watchlist `alertSensitivity` (`siren` | `normal` | `silent`)
 * - Temporary `/mute` expiry
 * - Quiet hours (`quietHoursAllowCritical`)
 */
export function evaluateDiscordRoutingDecision(input: {
  triage: NewsTriageRecord;
  settings: AppSettings;
  watchlistMap: ReadonlyMap<string, WatchlistItem>;
  portfolioSet: ReadonlySet<string>;
  mutedUntilIso: string | null;
  now?: Date;
}): {
  shouldSend: boolean;
  targetChannel: DiscordChannelTarget;
  reason?: string;
} {
  const { triage, settings, watchlistMap, portfolioSet, mutedUntilIso } = input;
  const now = input.now ?? new Date();

  if (triage.severity === 'NOISE' || triage.severity === 'LOW') {
    return {
      shouldSend: false,
      targetChannel: 'watchlist',
      reason: `Severity ${triage.severity} is below Discord threshold`,
    };
  }

  // Category toggle check
  const categoryKey = mapCatalystToCategoryKey(triage.catalystType);
  if (categoryKey && !settings.discordCategories[categoryKey]) {
    return {
      shouldSend: false,
      targetChannel: 'watchlist',
      reason: `Category "${categoryKey}" is disabled in Discord settings`,
    };
  }

  // Check per-stock watchlist sensitivity overrides
  const affected = triage.affectedTickers.map((t) => normalizeTickerSymbol(t));
  const watchItems = affected
    .map((sym) => watchlistMap.get(sym))
    .filter((item): item is WatchlistItem => Boolean(item));
  const isTracked =
    watchItems.length > 0 || affected.some((sym) => portfolioSet.has(sym));

  if (
    watchItems.length > 0 &&
    watchItems.every((item) => item.alertSensitivity === 'silent')
  ) {
    return {
      shouldSend: false,
      targetChannel: 'watchlist',
      reason: 'All affected tickers are set to silent alert sensitivity',
    };
  }

  const hasSirenOverride = watchItems.some(
    (item) => item.alertSensitivity === 'siren',
  );

  // Temporary /mute check (suppresses non-CRITICAL alerts)
  if (
    triage.severity !== 'CRITICAL' &&
    mutedUntilIso &&
    Date.parse(mutedUntilIso) > now.getTime()
  ) {
    return {
      shouldSend: false,
      targetChannel: 'watchlist',
      reason: `Non-CRITICAL alerts muted until ${mutedUntilIso}`,
    };
  }

  // Quiet hours check
  if (isWithinQuietHoursEt(settings, now)) {
    if (
      triage.severity !== 'CRITICAL' ||
      !settings.quietHoursAllowCritical
    ) {
      return {
        shouldSend: false,
        targetChannel: 'watchlist',
        reason: 'Suppressed during configured ET quiet hours',
      };
    }
  }

  // Profile check
  const profile = settings.discordAlertProfile;
  if (profile === 'critical_only') {
    if (triage.severity !== 'CRITICAL') {
      return {
        shouldSend: false,
        targetChannel: 'critical',
        reason: 'Profile is critical_only',
      };
    }
  } else if (profile === 'high_signal' || profile === 'custom') {
    const allowed =
      triage.severity === 'CRITICAL' ||
      (triage.severity === 'HIGH' && (isTracked || hasSirenOverride));
    if (!allowed) {
      return {
        shouldSend: false,
        targetChannel: 'watchlist',
        reason: 'Profile high_signal requires CRITICAL or tracked HIGH catalyst',
      };
    }
  } else if (profile === 'broad_pulse') {
    const allowed =
      triage.severity === 'CRITICAL' ||
      triage.severity === 'HIGH' ||
      (triage.severity === 'MEDIUM' && (isTracked || hasSirenOverride));
    if (!allowed) {
      return {
        shouldSend: false,
        targetChannel: 'watchlist',
        reason: 'Below broad_pulse threshold',
      };
    }
  }

  const targetChannel: DiscordChannelTarget =
    triage.severity === 'CRITICAL'
      ? 'critical'
      : triage.catalystType === 'sec_8k_material' ||
          triage.catalystType === 'insider_activity'
        ? 'filings'
        : 'watchlist';

  return { shouldSend: true, targetChannel };
}

export class MeridianDiscordBot implements DiscordBotService {
  private readonly deps: DiscordBotServiceDeps;
  private client: Client | null = null;
  private watchdog: DiscordWatchdog | null = null;
  private connected = false;
  private mutedUntilIso: string | null = null;

  constructor(deps: DiscordBotServiceDeps) {
    this.deps = deps;
  }

  public isEnabled(): boolean {
    const token = this.deps.discordConfig.botToken?.trim();
    return Boolean(token && token.length > 0);
  }

  public isConnected(): boolean {
    return this.connected;
  }

  public getLatencyMs(): number | null {
    if (!this.client || !this.connected) return null;
    const ping = this.client.ws?.ping;
    return typeof ping === 'number' && Number.isFinite(ping) && ping >= 0
      ? ping
      : null;
  }

  public getStatus() {
    return {
      enabled: this.isEnabled(),
      connected: this.connected,
      latencyMs: this.getLatencyMs(),
      guildId: this.deps.discordConfig.guildId?.trim() || null,
      mutedUntil: this.mutedUntilIso,
    };
  }

  /**
   * Resolves the target Discord channel ID with graceful fallback if the owner
   * configured only a subset of the 4 channels in `.env`.
   */
  public resolveChannelId(target: DiscordChannelTarget): string | null {
    const cfg = this.deps.discordConfig;
    const map: Record<DiscordChannelTarget, string | undefined> = {
      critical: cfg.channelCritical?.trim(),
      watchlist: cfg.channelWatchlist?.trim(),
      filings: cfg.channelFilings?.trim(),
      health: cfg.channelHealth?.trim(),
    };

    const primary = map[target];
    if (primary) return primary;

    const fallback =
      map.critical || map.watchlist || map.filings || map.health || null;
    return fallback;
  }

  public async setTemporaryMute(
    duration: MuteDurationOption,
  ): Promise<{ mutedUntil: string | null; label: string }> {
    if (duration === 'unmute') {
      this.mutedUntilIso = null;
      return { mutedUntil: null, label: 'Unmuted' };
    }

    const now = new Date();
    if (duration === 'until_open') {
      const market = getMarketStatus(now);
      this.mutedUntilIso = market.nextTransitionIso;
      return {
        mutedUntil: this.mutedUntilIso,
        label: `Until Market Transition (${market.nextTransitionLabel})`,
      };
    }

    const hours = duration === '8h' ? 8 : duration === '4h' ? 4 : 1;
    this.mutedUntilIso = new Date(
      now.getTime() + hours * 3600_000,
    ).toISOString();
    return {
      mutedUntil: this.mutedUntilIso,
      label: `${hours} Hour${hours > 1 ? 's' : ''}`,
    };
  }

  public async start(): Promise<void> {
    if (!this.isEnabled()) {
      console.log(
        '[discord] DISCORD_BOT_TOKEN not configured — Discord Sentinel disabled (Web UI & Triage Radar remain 100% active).',
      );
      return;
    }

    if (this.client) return;

    const token = this.deps.discordConfig.botToken!.trim();
    const client = new Client({
      intents: [GatewayIntentBits.Guilds],
    });
    this.client = client;

    client.once(Events.ClientReady, async (readyClient) => {
      this.connected = true;
      console.log(
        `[discord] Sentinel Bot connected as ${readyClient.user.tag}`,
      );

      await this.registerGuildSlashCommands(
        token,
        readyClient.user.id,
      ).catch((err) => {
        console.warn('[discord] Slash command registration warning:', err);
      });

      if (this.deps.getServerHealth) {
        this.watchdog = new DiscordWatchdog({
          getServerHealth: () => this.deps.getServerHealth!(),
          sendHealthEmbed: (embed) =>
            this.sendToChannel('health', { embeds: [embed] }),
        });
        this.watchdog.start();
        await this.watchdog.notifyStartup().catch((err) => {
          console.warn('[discord] Startup health embed warning:', err);
        });
      }
    });

    client.on(Events.InteractionCreate, async (interaction) => {
      await this.handleInteraction(interaction);
    });

    client.on(Events.Error, (err) => {
      console.error('[discord] Client error:', err);
    });

    try {
      await client.login(token);
    } catch (err) {
      console.error(
        '[discord] Failed to login to Discord Gateway (continuing in Web-only mode):',
        err instanceof Error ? err.message : err,
      );
      this.connected = false;
    }
  }

  public async handleInteraction(interaction: {
    user: { id: string };
    isRepliable(): boolean;
    isChatInputCommand(): boolean;
    isButton(): boolean;
    deferred?: boolean;
    replied?: boolean;
    reply?: (payload: { content: string; ephemeral?: boolean }) => Promise<unknown>;
    editReply?: (payload: { content: string }) => Promise<unknown>;
  }): Promise<void> {
    try {
      const ownerUserId = this.deps.discordConfig.ownerUserId?.trim();
      if (!ownerUserId || interaction.user.id !== ownerUserId) {
        if (
          interaction.isRepliable() &&
          !interaction.deferred &&
          !interaction.replied &&
          typeof interaction.reply === 'function'
        ) {
          await interaction
            .reply({
              content:
                '⛔ Unauthorized: Only the configured Meridian owner may interact with this bot.',
              ephemeral: true,
            })
            .catch(() => undefined);
        }
        return;
      }

      if (interaction.isChatInputCommand()) {
        await handleDiscordSlashCommand(
          interaction as unknown as ChatInputCommandInteraction,
          this.buildCommandsDeps(),
        );
        return;
      }
      if (interaction.isButton()) {
        await handleDiscordButtonInteraction(
          interaction as unknown as ButtonInteraction,
          this.buildInteractionsDeps(),
        );
      }
    } catch (err) {
      console.error('[discord] Interaction error:', err);
      const msg =
        err instanceof Error ? err.message : 'Unexpected interaction error';
      if (interaction.isRepliable()) {
        if (
          (interaction.deferred || interaction.replied) &&
          typeof interaction.editReply === 'function'
        ) {
          await interaction
            .editReply({ content: `⚠️ Error: ${msg}` })
            .catch(() => undefined);
        } else if (typeof interaction.reply === 'function') {
          await interaction
            .reply({ content: `⚠️ Error: ${msg}`, ephemeral: true })
            .catch(() => undefined);
        }
      }
    }
  }

  public async stop(): Promise<void> {
    this.watchdog?.stop();
    this.watchdog = null;
    this.connected = false;
    if (this.client) {
      try {
        await this.client.destroy();
      } catch {
        // ignore destroy error
      }
      this.client = null;
    }
  }

  public async close(): Promise<void> {
    await this.stop();
  }

  public async dispatchTriageAlert(
    triage: NewsTriageRecord,
  ): Promise<DiscordDispatchResult> {
    const [settings, watchlist, positions, fx] = await Promise.all([
      this.getEffectiveSettings(),
      this.deps.getWatchlist ? this.deps.getWatchlist() : Promise.resolve([]),
      this.deps.getPortfolioPositions
        ? this.deps.getPortfolioPositions()
        : Promise.resolve([]),
      this.deps.getFxRate
        ? this.deps.getFxRate()
        : Promise.resolve({
            pair: 'USD/CAD',
            base: 'USD' as const,
            quote: 'CAD' as const,
            rate: null,
            updatedAt: new Date().toISOString(),
            asOf: new Date().toISOString(),
            provenance: 'unavailable' as const,
            source: 'unavailable',
            isStale: true,
          }),
    ]);

    const watchlistMap = new Map(
      watchlist.map((w) => [normalizeTickerSymbol(w.symbol), w]),
    );
    const portfolioMap = new Map(
      positions.map((p) => [normalizeTickerSymbol(p.symbol), p]),
    );
    const portfolioSet = new Set(portfolioMap.keys());

    const routing = evaluateDiscordRoutingDecision({
      triage,
      settings,
      watchlistMap,
      portfolioSet,
      mutedUntilIso: this.mutedUntilIso,
    });

    if (!routing.shouldSend) {
      return { sent: false, reason: routing.reason };
    }

    const primarySymbol = normalizeTickerSymbol(
      triage.affectedTickers[0] ?? triage.priceContext?.symbol ?? '',
    );
    const quote =
      primarySymbol && this.deps.getQuote
        ? await this.deps.getQuote(primarySymbol)
        : null;
    const position = primarySymbol
      ? (portfolioMap.get(primarySymbol) ?? null)
      : null;

    const messagePayload = buildTriageAlertMessage({
      triage,
      quote,
      position,
      fxRate: fx.rate,
      publicBaseUrl: this.deps.discordConfig.publicBaseUrl,
      ownerUserId: this.deps.discordConfig.ownerUserId,
    });

    return this.sendToChannel(routing.targetChannel, messagePayload);
  }

  public async dispatchSec8kAlert(
    event: Sec8kFilingEvent,
  ): Promise<DiscordDispatchResult> {
    const settings = await this.getEffectiveSettings();
    if (!settings.discordCategories.sec_8k) {
      return { sent: false, reason: 'SEC 8-K category disabled' };
    }

    const symbol = normalizeTickerSymbol(event.symbol);
    const [quote, positions, fx] = await Promise.all([
      this.deps.getQuote ? this.deps.getQuote(symbol) : Promise.resolve(null),
      this.deps.getPortfolioPositions
        ? this.deps.getPortfolioPositions()
        : Promise.resolve([]),
      this.deps.getFxRate ? this.deps.getFxRate() : Promise.resolve(null),
    ]);

    const position =
      positions.find((p) => normalizeTickerSymbol(p.symbol) === symbol) ?? null;

    const embed = buildSec8kEmbed({
      event,
      quote,
      position,
      fxRate: fx?.rate,
      publicBaseUrl: this.deps.discordConfig.publicBaseUrl,
      ownerUserId: this.deps.discordConfig.ownerUserId,
    });

    const isCritical =
      event.severity === 'CRITICAL' ||
      event.itemCodes.some((c) => c === '4.02' || c === '5.02' || c === '1.05');
    const targetChannel: DiscordChannelTarget = isCritical
      ? 'critical'
      : 'filings';
    const ownerId = this.deps.discordConfig.ownerUserId?.trim();

    return this.sendToChannel(targetChannel, {
      content:
        isCritical && ownerId
          ? `<@${ownerId}> 🚨 **CRITICAL SEC FORM 8-K — ${symbol}**`
          : undefined,
      embeds: [embed],
    });
  }

  public async dispatchInsiderClusterAlert(
    symbol: string,
    trades: readonly InsiderTrade[],
  ): Promise<DiscordDispatchResult> {
    if (trades.length === 0) {
      return { sent: false, reason: 'No insider trades provided' };
    }
    const settings = await this.getEffectiveSettings();
    if (!settings.discordCategories.insiders) {
      return { sent: false, reason: 'Insiders category disabled' };
    }

    const canonical = normalizeTickerSymbol(symbol);
    const quote = this.deps.getQuote
      ? await this.deps.getQuote(canonical)
      : null;

    const embed = buildInsiderClusterEmbed({
      symbol: canonical,
      trades,
      quote,
      publicBaseUrl: this.deps.discordConfig.publicBaseUrl,
    });

    return this.sendToChannel('filings', { embeds: [embed] });
  }

  public async dispatchAnomalyAlert(
    anomaly: PriceAnomalyEvent,
  ): Promise<DiscordDispatchResult> {
    const settings = await this.getEffectiveSettings();
    if (!settings.discordCategories.anomaly) {
      return { sent: false, reason: 'Anomaly category disabled' };
    }

    const symbol = normalizeTickerSymbol(anomaly.symbol);
    const [quote, positions, fx] = await Promise.all([
      this.deps.getQuote ? this.deps.getQuote(symbol) : Promise.resolve(null),
      this.deps.getPortfolioPositions
        ? this.deps.getPortfolioPositions()
        : Promise.resolve([]),
      this.deps.getFxRate ? this.deps.getFxRate() : Promise.resolve(null),
    ]);

    const position =
      positions.find((p) => normalizeTickerSymbol(p.symbol) === symbol) ?? null;

    const embed = buildAnomalyAlertEmbed({
      anomaly,
      quote,
      position,
      fxRate: fx?.rate,
      publicBaseUrl: this.deps.discordConfig.publicBaseUrl,
    });

    const row = buildTriageActionRow({
      triageId: anomaly.triageId ?? anomaly.id,
      symbol,
      clusterKey: `anomaly:${symbol}:${anomaly.detectedAt.slice(0, 13)}`,
    });

    const ownerId = this.deps.discordConfig.ownerUserId?.trim();
    return this.sendToChannel('critical', {
      content: ownerId
        ? `<@${ownerId}> 🚨 **INTRADAY PRICE/VOLUME ANOMALY — ${symbol}**`
        : undefined,
      embeds: [embed],
      components: [row],
    });
  }

  public async sendHealthAlert(
    health: ServerHealthMetrics,
    reasons: readonly string[],
  ): Promise<DiscordDispatchResult> {
    const embed = buildServerHealthEmbed({
      health,
      alertReasons: reasons,
    });
    return this.sendToChannel('health', { embeds: [embed] });
  }

  public async sendBackupNotification(info: {
    filename: string;
    sizeBytes: number;
  }): Promise<DiscordDispatchResult> {
    const sizeMb = (info.sizeBytes / (1024 * 1024)).toFixed(2);
    return this.sendToChannel('health', {
      content: `💾 **Nightly SQLite Hot Backup Complete:** \`${info.filename}\` (\`${sizeMb} MB\`, atomic \`VACUUM INTO\`).`,
    });
  }

  public async sendTestAlert(): Promise<{
    ok: boolean;
    sent: boolean;
    channelId?: string;
    messageId?: string;
    message: string;
  }> {
    const channelId = this.resolveChannelId('health');
    if (!channelId) {
      return {
        ok: false,
        sent: false,
        message: 'No Discord alert channel is set up on this server yet.',
      };
    }

    if (!this.isEnabled() && !this.deps.sendTransport) {
      return {
        ok: false,
        sent: false,
        channelId,
        message: 'Discord alerts are not set up on this server yet.',
      };
    }

    const health = this.deps.getServerHealth
      ? await this.deps.getServerHealth()
      : null;

    if (health) {
      const embed = buildServerHealthEmbed({
        health,
        title: '✅ Meridian V2 Discord Sentinel — Test Ping Successful',
      });
      const res = await this.sendToChannel('health', { embeds: [embed] });
      return {
        ok: res.sent,
        sent: res.sent,
        channelId: res.channelId,
        messageId: res.messageId,
        message: res.sent
          ? `Test alert delivered to Discord channel ${res.channelId}.`
          : (res.reason ?? 'Failed to send Discord test alert.'),
      };
    }

    const res = await this.sendToChannel('health', {
      content:
        '✅ **Meridian V2 Discord Sentinel — Test Ping Successful** (127.0.0.1:4100)',
    });
    return {
      ok: res.sent,
      sent: res.sent,
      channelId: res.channelId,
      messageId: res.messageId,
      message: res.sent
        ? `Test alert delivered to Discord channel ${res.channelId}.`
        : (res.reason ?? 'Failed to send Discord test alert.'),
    };
  }

  private async sendToChannel(
    target: DiscordChannelTarget,
    payload: DiscordSendPayload,
  ): Promise<DiscordDispatchResult> {
    const channelId = this.resolveChannelId(target);
    if (!channelId) {
      return {
        sent: false,
        reason: `No Discord channel ID configured for target "${target}"`,
      };
    }

    if (this.deps.sendTransport) {
      const res = await this.deps.sendTransport(channelId, payload);
      return {
        sent: true,
        channelId,
        messageId: res.messageId,
      };
    }

    if (!this.client || !this.connected) {
      return {
        sent: false,
        channelId,
        reason: 'Discord bot client is not connected',
      };
    }

    try {
      const channel = await this.client.channels.fetch(channelId);
      if (!channel || !('send' in channel) || typeof channel.send !== 'function') {
        return {
          sent: false,
          channelId,
          reason: `Channel ${channelId} is not a text-sendable Discord channel`,
        };
      }

      const sentMessage = await channel.send({
        content: payload.content,
        embeds: payload.embeds,
        components: payload.components,
        files: payload.files,
      });

      return {
        sent: true,
        channelId,
        messageId: sentMessage.id,
      };
    } catch (err) {
      const reason =
        err instanceof Error ? err.message : 'Discord send failed';
      console.error(`[discord] Failed sending to channel ${channelId}:`, reason);
      return {
        sent: false,
        channelId,
        reason,
      };
    }
  }

  private async registerGuildSlashCommands(
    token: string,
    clientId: string,
  ): Promise<void> {
    const guildId = this.deps.discordConfig.guildId?.trim();
    const commands = buildDiscordSlashCommands();
    const rest = new REST({ version: '10' }).setToken(token);

    if (guildId) {
      await rest.put(Routes.applicationGuildCommands(clientId, guildId), {
        body: commands,
      });
      console.log(
        `[discord] Registered ${commands.length} guild slash commands for guild ${guildId}`,
      );
    } else {
      await rest.put(Routes.applicationCommands(clientId), {
        body: commands,
      });
      console.log(
        `[discord] Registered ${commands.length} global slash commands`,
      );
    }
  }

  private async getEffectiveSettings(): Promise<AppSettings> {
    if (this.deps.getSettings) {
      return this.deps.getSettings();
    }
    return {
      ...DEFAULT_APP_SETTINGS,
      updatedAt: new Date().toISOString(),
    };
  }

  private buildCommandsDeps(): DiscordCommandsDeps {
    return {
      publicBaseUrl: this.deps.discordConfig.publicBaseUrl,
      getQuote: (sym) =>
        this.deps.getQuote ? this.deps.getQuote(sym) : Promise.resolve(null),
      getFxRate: () =>
        this.deps.getFxRate
          ? this.deps.getFxRate()
          : Promise.resolve({
              pair: 'USD/CAD',
              base: 'USD',
              quote: 'CAD',
              rate: null,
              updatedAt: new Date().toISOString(),
              asOf: new Date().toISOString(),
              provenance: 'unavailable',
              source: 'unavailable',
              isStale: true,
            }),
      getHistoryBars: (sym, days) =>
        this.deps.getHistoryBars
          ? this.deps.getHistoryBars(sym, days)
          : Promise.resolve([]),
      getLatestHeadline: (sym) =>
        this.deps.getLatestHeadline
          ? this.deps.getLatestHeadline(sym)
          : Promise.resolve(null),
      getRecentTriage: (opts) =>
        this.deps.getRecentTriage
          ? this.deps.getRecentTriage(opts)
          : Promise.resolve([]),
      getRecentSec8k: (sym, limit) =>
        this.deps.getRecentSec8k
          ? this.deps.getRecentSec8k(sym, limit)
          : Promise.resolve([]),
      explainSymbolMovement: this.deps.explainSymbolMovement,
      getWatchlist: () =>
        this.deps.getWatchlist ? this.deps.getWatchlist() : Promise.resolve([]),
      addWatchlistTicker: async (input) => {
        if (!this.deps.addWatchlistTicker) {
          throw new Error('Watchlist service not wired');
        }
        return this.deps.addWatchlistTicker(input);
      },
      removeWatchlistTicker: async (sym) => {
        if (!this.deps.removeWatchlistTicker) return false;
        return this.deps.removeWatchlistTicker(sym);
      },
      addCustomWatchTopic: async (input) => {
        if (!this.deps.addCustomWatchTopic) {
          throw new Error('Custom watch topic service not wired');
        }
        return this.deps.addCustomWatchTopic(input);
      },
      getPortfolioSummary: async () => {
        if (this.deps.getPortfolioSummary) {
          return this.deps.getPortfolioSummary();
        }
        const now = new Date().toISOString();
        return {
          positions: [],
          totalCostBasisUsd: 0,
          totalCostBasisCad: 0,
          totalMarketValueUsd: 0,
          totalMarketValueCad: 0,
          totalUnrealizedGainUsd: 0,
          totalUnrealizedGainCad: 0,
          totalUnrealizedGainPct: 0,
          totalDayChangeUsd: 0,
          totalDayChangeCad: 0,
          totalDayChangePct: 0,
          fxRate: null,
          pricedPositionsCount: 0,
          totalPositionsCount: 0,
          provenance: 'unavailable',
          asOf: now,
          updatedAt: now,
        };
      },
      upsertPortfolioPosition: async (input) => {
        if (!this.deps.upsertPortfolioPosition) {
          throw new Error('Portfolio service not wired');
        }
        return this.deps.upsertPortfolioPosition(input);
      },
      removePortfolioPosition: async (sym) => {
        if (!this.deps.removePortfolioPosition) return false;
        return this.deps.removePortfolioPosition(sym);
      },
      setDiscordMute: (duration) => this.setTemporaryMute(duration),
      getServerHealth: async () => {
        if (!this.deps.getServerHealth) {
          throw new Error('Server health provider not wired');
        }
        return this.deps.getServerHealth();
      },
      broadcastStateSync: (domain) => {
        this.deps.broadcastStateSync?.(domain);
      },
    };
  }

  private buildInteractionsDeps(): DiscordInteractionsDeps {
    return {
      publicBaseUrl: this.deps.discordConfig.publicBaseUrl,
      getTriageById: (id) =>
        this.deps.getTriageById
          ? this.deps.getTriageById(id)
          : Promise.resolve(null),
      getQuote: (sym) =>
        this.deps.getQuote ? this.deps.getQuote(sym) : Promise.resolve(null),
      getHistoryBars: (sym, days) =>
        this.deps.getHistoryBars
          ? this.deps.getHistoryBars(sym, days)
          : Promise.resolve([]),
      getCatalystMarkers: (sym) =>
        this.deps.getCatalystMarkers
          ? this.deps.getCatalystMarkers(sym)
          : Promise.resolve([]),
      getRecentSec8k: (sym, limit) =>
        this.deps.getRecentSec8k
          ? this.deps.getRecentSec8k(sym, limit)
          : Promise.resolve([]),
      runDeepDiveAnalysis: this.deps.runDeepDiveAnalysis,
      muteStoryCluster: async (clusterKey, hours = 6) => {
        if (this.deps.muteStoryCluster) {
          return this.deps.muteStoryCluster(clusterKey, hours);
        }
        const mutedUntil = new Date(
          Date.now() + hours * 3600_000,
        ).toISOString();
        return { clusterKey, mutedUntil };
      },
      recordTriageFeedback: async (triageId, action) => {
        if (this.deps.recordTriageFeedback) {
          return this.deps.recordTriageFeedback(triageId, action);
        }
        const triage = this.deps.getTriageById
          ? await this.deps.getTriageById(triageId)
          : null;
        return { triage, blocklistEntry: null };
      },
      addNoiseBlocklistPattern: this.deps.addNoiseBlocklistPattern,
      broadcastStateSync: (domain) => {
        this.deps.broadcastStateSync?.(domain);
      },
    };
  }
}

export function createDiscordBotService(
  deps: DiscordBotServiceDeps,
): DiscordBotService {
  return new MeridianDiscordBot(deps);
}

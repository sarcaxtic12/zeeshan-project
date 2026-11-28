import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  BellOff,
  CheckCircle2,
  Clock,
  ExternalLink,
  Layers,
  Radar,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type {
  CatalystType,
  CriticalSeverity,
  DataProvenance,
  ImpactTag,
  NewsCluster,
  NewsFeedResponse,
  NewsTriageRecord,
  SentimentLabel,
  TriageFeedbackAction,
  TriageFeedResponse,
} from '@meridian/shared';
import {
  GlassBadge,
  GlassButton,
  GlassOrb,
  GlassSegmentedPill,
  GlassVessel,
} from '../components/glass';
import { NewsFeed } from '../components/news/NewsFeed';
import {
  onRealtimeNews,
  onRealtimeStateSync,
  onRealtimeTriage,
  useLiveQuotes,
} from '../hooks/useLiveQuotes';
import { useWatchlist } from '../hooks/useWatchlist';
import { apiGet, apiPost } from '../lib/api';
import { useScreenContext } from '../lib/contextBus';
import {
  formatCurrency,
  formatRelativeSeconds,
  formatSignedPercent,
} from '../lib/format';

type SignalFilter = 'ALL' | 'CRITICAL' | 'HIGH_PLUS' | 'TRACKED_ONLY';
type CatalystFilter =
  | 'ALL'
  | 'executive_conduct'
  | 'sec_8k_material'
  | 'price_anomaly'
  | 'supply_chain'
  | 'macro_shock'
  | 'RAW_FEED';

const CATALYST_LABELS: Record<CatalystType, string> = {
  executive_conduct: 'Executive Governance',
  sec_8k_material: 'SEC Form 8-K',
  earnings_shock: 'Earnings Shock',
  regulatory_legal: 'Regulatory / Legal',
  supply_chain: 'Supply Chain',
  ma_deal: 'M&A Deal',
  macro_shock: 'Macro Shock',
  price_anomaly: 'Price / Vol Anomaly',
  product_launch: 'Product Catalyst',
  insider_activity: 'Insider Activity',
  general_news: 'Market News',
};

const TIME_HORIZON_LABELS: Record<NewsTriageRecord['timeHorizon'], string> = {
  intraday: 'Immediate Intraday',
  multi_day: 'Multi-Day Catalyst',
  structural: 'Long-Term Structural',
  unknown: 'Developing Horizon',
};

export const NewsPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { updateScreenContext, activeCitation, clearActiveCitation } =
    useScreenContext();
  const { pendingNewsCount, clearPendingNews, liveTriageItems } =
    useLiveQuotes();
  const { symbols: watchlistSymbols } = useWatchlist();

  const [triageItems, setTriageItems] = useState<NewsTriageRecord[]>([]);
  const [triageProvenance, setTriageProvenance] =
    useState<DataProvenance>('live');
  const [clusters, setClusters] = useState<NewsCluster[]>([]);
  const [updatedAt, setUpdatedAt] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [feedbackNotice, setFeedbackNotice] = useState<string | null>(null);

  const [signalFilter, setSignalFilter] = useState<SignalFilter>('ALL');
  const [catalystFilter, setCatalystFilter] = useState<CatalystFilter>('ALL');
  const [tickerFilter, setTickerFilter] = useState<string>(
    () => searchParams.get('ticker') ?? '',
  );

  // Raw feed filters
  const [selectedSource, setSelectedSource] = useState<string>('all');
  const [selectedSentiment, setSelectedSentiment] = useState<
    SentimentLabel | 'all'
  >('all');
  const [selectedImpactTag, setSelectedImpactTag] = useState<
    ImpactTag | 'all'
  >('all');
  const [selectedTimeWindow, setSelectedTimeWindow] = useState<string>('all');

  const articleParam = searchParams.get('article');
  const highlightedArticleId =
    articleParam ||
    (activeCitation?.kind === 'news' || activeCitation?.kind === 'triage'
      ? activeCitation.targetId || activeCitation.id
      : null);

  const loadRadarAndFeed = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg(null);
    const cleanTicker = tickerFilter.trim().toUpperCase();

    try {
      const triageQs = new URLSearchParams({ limit: '60' });
      if (cleanTicker) triageQs.set('symbol', cleanTicker);
      if (signalFilter === 'CRITICAL') triageQs.set('severity', 'CRITICAL');
      if (signalFilter === 'TRACKED_ONLY') triageQs.set('watchlistOnly', 'true');

      const newsQs = new URLSearchParams({ limit: '80' });
      if (cleanTicker) newsQs.set('ticker', cleanTicker);
      if (selectedSource !== 'all') newsQs.set('source', selectedSource);
      if (selectedSentiment !== 'all') {
        newsQs.set('sentiment', selectedSentiment);
      }
      if (selectedImpactTag !== 'all') {
        newsQs.set('impactTag', selectedImpactTag);
      }

      const [triageRes, newsRes] = await Promise.allSettled([
        apiGet<TriageFeedResponse | { items: NewsTriageRecord[] }>(
          `/api/triage/feed?${triageQs.toString()}`,
        ),
        apiGet<NewsFeedResponse | { clusters: NewsCluster[]; updatedAt?: string }>(
          `/api/news?${newsQs.toString()}`,
        ),
      ]);

      if (triageRes.status === 'fulfilled' && triageRes.value) {
        const list = Array.isArray(triageRes.value.items)
          ? triageRes.value.items
          : [];
        setTriageItems((prev) => {
          // Preserve any live WS pending/complete records already in memory
          const livePendingOrRecent = prev.filter(
            (item) => item.analysisStatus === 'pending',
          );
          const merged = [...list];
          for (const liveItem of livePendingOrRecent) {
            const exists = merged.some(
              (m) =>
                m.id === liveItem.id ||
                (Boolean(liveItem.articleId) &&
                  m.articleId === liveItem.articleId),
            );
            if (!exists) merged.unshift(liveItem);
          }
          return merged;
        });
        if ('provenance' in triageRes.value && triageRes.value.provenance) {
          setTriageProvenance(triageRes.value.provenance);
        }
      }

      if (newsRes.status === 'fulfilled' && newsRes.value) {
        setClusters(newsRes.value.clusters ?? []);
        setUpdatedAt(newsRes.value.updatedAt ?? new Date().toISOString());
      } else {
        setUpdatedAt(new Date().toISOString());
      }

      clearPendingNews();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Unable to load Critical Intelligence Radar.',
      );
    } finally {
      setIsLoading(false);
    }
  }, [
    tickerFilter,
    signalFilter,
    selectedSource,
    selectedSentiment,
    selectedImpactTag,
    clearPendingNews,
  ]);

  useEffect(() => {
    void loadRadarAndFeed();
  }, [loadRadarAndFeed]);

  // Subscribe directly to live WebSocket triage_pending -> triage_complete, news & Discord state_sync
  useEffect(() => {
    const upsertRecord = (record: NewsTriageRecord) => {
      setTriageItems((prev) => {
        const idx = prev.findIndex(
          (item) =>
            item.id === record.id ||
            (Boolean(record.articleId) && item.articleId === record.articleId),
        );
        if (idx === -1) {
          return [record, ...prev];
        }
        const copy = [...prev];
        const prevFeedback = copy[idx].userFeedback;
        copy[idx] =
          record.userFeedback || !prevFeedback
            ? record
            : { ...record, userFeedback: prevFeedback };
        return copy;
      });
    };

    const unsubTriage = onRealtimeTriage(({ record }) => {
      upsertRecord(record);
    });
    const unsubNews = onRealtimeNews(() => {
      // keep badge updated
    });
    const unsubSync = onRealtimeStateSync((domain) => {
      if (domain === 'noise_blocklist' || domain === 'topics') {
        void loadRadarAndFeed();
      }
    });

    return () => {
      unsubTriage();
      unsubNews();
      unsubSync();
    };
  }, [loadRadarAndFeed]);

  // Merge any liveTriageItems buffered in useLiveQuotes() before or after mount
  useEffect(() => {
    if (liveTriageItems.length === 0) return;
    setTriageItems((prev) => {
      const next = [...prev];
      for (const record of liveTriageItems) {
        const idx = next.findIndex(
          (item) =>
            item.id === record.id ||
            (Boolean(record.articleId) && item.articleId === record.articleId),
        );
        if (idx === -1) {
          next.unshift(record);
        } else {
          const prevFeedback = next[idx].userFeedback;
          next[idx] =
            record.userFeedback || !prevFeedback
              ? record
              : { ...record, userFeedback: prevFeedback };
        }
      }
      return next;
    });
  }, [liveTriageItems]);

  const trackedSet = useMemo(
    () => new Set(watchlistSymbols.map((s) => s.toUpperCase())),
    [watchlistSymbols],
  );

  // Priority ordering: Pending live analysis & Tracked Portfolio/Watchlist first, then by severity & recency
  const filteredTriageItems = useMemo(() => {
    const cleanTicker = tickerFilter.trim().toUpperCase();

    return [...triageItems]
      .filter((item) => {
        if (
          cleanTicker &&
          !item.affectedTickers.some((t) => t.toUpperCase() === cleanTicker)
        ) {
          return false;
        }
        if (
          signalFilter === 'CRITICAL' &&
          item.severity !== 'CRITICAL' &&
          item.analysisStatus !== 'pending'
        ) {
          return false;
        }
        if (
          signalFilter === 'HIGH_PLUS' &&
          item.severity !== 'CRITICAL' &&
          item.severity !== 'HIGH' &&
          item.analysisStatus !== 'pending'
        ) {
          return false;
        }
        if (
          signalFilter === 'TRACKED_ONLY' &&
          !item.affectedTickers.some((t) => trackedSet.has(t.toUpperCase()))
        ) {
          return false;
        }
        if (
          catalystFilter !== 'ALL' &&
          catalystFilter !== 'RAW_FEED' &&
          item.catalystType !== catalystFilter
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        // 1. Live pending AI analysis items at the very top
        if (a.analysisStatus === 'pending' && b.analysisStatus !== 'pending') {
          return -1;
        }
        if (b.analysisStatus === 'pending' && a.analysisStatus !== 'pending') {
          return 1;
        }
        // 2. Tracked watchlist/portfolio tickers prioritized first
        const aTracked = a.affectedTickers.some((t) =>
          trackedSet.has(t.toUpperCase()),
        );
        const bTracked = b.affectedTickers.some((t) =>
          trackedSet.has(t.toUpperCase()),
        );
        if (aTracked !== bTracked) return aTracked ? -1 : 1;

        // 3. Timestamp descending
        return Date.parse(b.createdAt) - Date.parse(a.createdAt);
      });
  }, [triageItems, tickerFilter, signalFilter, catalystFilter, trackedSet]);

  // Sync ScreenContext for Gemini AI Assistant
  useEffect(() => {
    updateScreenContext({
      route: '/news',
      activeSymbol: tickerFilter.trim()
        ? tickerFilter.trim().toUpperCase()
        : undefined,
      criticalAlertsSummary: filteredTriageItems.slice(0, 6).map((t) => ({
        id: t.id,
        symbol: t.affectedTickers[0],
        severity: t.severity,
        headline: t.headline,
        catalystType: t.catalystType,
        whyItMatters: t.whyItMatters,
        createdAt: t.createdAt,
      })),
      visibleNews: clusters.slice(0, 10).map((c) => ({
        id: c.representativeArticle.id,
        title: c.representativeArticle.title,
        source: c.representativeArticle.source,
        sentiment: c.sentiment,
        impactTag: c.impactTag,
        publishedAt: c.latestPublishedAt,
      })),
      contextChipLabel: `Critical Intelligence Radar · ${filteredTriageItems.length} triaged · ${clusters.length} clusters`,
    });
  }, [filteredTriageItems, clusters, tickerFilter, updateScreenContext]);

  const handleTriageFeedback = async (
    triageId: string,
    action: TriageFeedbackAction,
  ) => {
    const mappedFeedback =
      action === 'useful'
        ? 'useful'
        : action === 'false_alarm'
          ? 'false_alarm'
          : 'muted';

    setTriageItems((prev) =>
      prev.map((item) =>
        item.id === triageId ? { ...item, userFeedback: mappedFeedback } : item,
      ),
    );

    const label =
      action === 'useful'
        ? 'Marked useful — signal weight reinforced.'
        : action === 'mute_6h'
          ? 'Story cluster muted for 6 hours across Web & Discord.'
          : 'Marked False Alarm — pattern added to Noise Blocklist.';
    setFeedbackNotice(label);

    try {
      await apiPost(`/api/triage/${encodeURIComponent(triageId)}/feedback`, {
        action,
      });
    } catch {
      // optimistic local feedback kept cleanly
    }
  };

  const pendingCount = useMemo(
    () =>
      filteredTriageItems.filter((i) => i.analysisStatus === 'pending').length,
    [filteredTriageItems],
  );
  const criticalCount = useMemo(
    () => filteredTriageItems.filter((i) => i.severity === 'CRITICAL').length,
    [filteredTriageItems],
  );

  return (
    <div className="space-y-6">
      {/* Page Header Vessel */}
      <GlassVessel padding="md" variant="elevated">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <Radar className="h-5 w-5 text-accent" aria-hidden="true" />
              <h1 className="text-xl font-semibold tracking-tight text-primary sm:text-2xl">
                Critical Intelligence Radar &amp; Live AI Pulse
              </h1>
              <GlassBadge variant="provenance" value={triageProvenance} />
              {pendingCount > 0 && (
                <GlassBadge size="xs" tone="accent" pulse>
                  {pendingCount} Analyzing Live
                </GlassBadge>
              )}
              {criticalCount > 0 && (
                <GlassBadge size="xs" variant="severity" value="CRITICAL">
                  {criticalCount} Critical
                </GlassBadge>
              )}
            </div>
            <p className="mt-1 text-xs text-secondary">
              3-Stage Event-Driven Funnel • Tracked Portfolio &amp; Watchlist
              prioritized first • Two-way sync with Discord Sentinel
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted"
                aria-hidden="true"
              />
              <input
                type="text"
                value={tickerFilter}
                onChange={(e) => setTickerFilter(e.target.value.toUpperCase())}
                placeholder="Ticker (e.g. NVDA)"
                aria-label="Filter news by ticker"
                className="h-9 w-44 rounded-full border border-strong bg-input pl-8 pr-3 font-mono text-xs text-primary placeholder:text-muted focus:border-accent focus:outline-none sm:w-48"
              />
            </div>

            <GlassButton
              size="sm"
              variant="subtle"
              leftIcon={
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
                />
              }
              onClick={() => void loadRadarAndFeed()}
            >
              Refresh
            </GlassButton>
          </div>
        </div>

        {/* Signal Level & Catalyst Category Selectors */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-3.5">
          <GlassSegmentedPill
            size="sm"
            ariaLabel="Critical signal filter"
            options={[
              { value: 'ALL', label: 'All Signal' },
              { value: 'CRITICAL', label: 'Critical Only' },
              { value: 'HIGH_PLUS', label: 'High+' },
              { value: 'TRACKED_ONLY', label: 'Portfolio & Watchlist First' },
            ]}
            value={signalFilter}
            onChange={setSignalFilter}
          />

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'ALL', label: 'All Catalysts' },
                { id: 'executive_conduct', label: 'Executive' },
                { id: 'sec_8k_material', label: 'SEC 8-K' },
                { id: 'price_anomaly', label: 'Anomaly' },
                { id: 'supply_chain', label: 'Supply Chain' },
                { id: 'macro_shock', label: 'Macro' },
                { id: 'RAW_FEED', label: 'Verified Raw Feed' },
              ] as const
            ).map((cat) => {
              const active = catalystFilter === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setCatalystFilter(cat.id)}
                  className={`rounded-full border px-3 py-1 text-xs transition-colors ${
                    active
                      ? 'border-accent bg-[var(--accent)] text-[var(--accent-fg)] font-semibold'
                      : 'border-[var(--border-subtle)] bg-[var(--glass-fill)] font-medium text-secondary hover:text-primary'
                  }`}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>
        </div>
      </GlassVessel>

      {feedbackNotice && (
        <div
          role="status"
          className="lg-surface flex items-center justify-between rounded-full border border-[var(--gain-border)] bg-[var(--gain-soft)] px-4 py-2 text-xs font-medium text-gain-text"
        >
          <span>{feedbackNotice}</span>
          <button
            type="button"
            onClick={() => setFeedbackNotice(null)}
            className="ml-3 text-xs underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="lg-surface rounded-full border border-[var(--loss-border)] bg-[var(--loss-soft)] px-4 py-2 text-xs font-medium text-loss-text"
        >
          {errorMsg}
        </div>
      )}

      {/* Live AI Analysis Pulse & Triaged Intelligence Cards */}
      {catalystFilter !== 'RAW_FEED' && (
        <GlassVessel
          readingWell
          header={
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-accent" />
                <h2 className="text-sm font-semibold text-primary">
                  Gemini Stage-2 Scored Catalysts ({filteredTriageItems.length})
                </h2>
              </div>
              {updatedAt && (
                <span className="font-mono text-xs text-muted">
                  Updated {formatRelativeSeconds(updatedAt)}
                </span>
              )}
            </div>
          }
        >
          {filteredTriageItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-8 text-center">
              <GlassOrb
                size="md"
                tone="accent"
                pulseBead="gain"
                label="Calm"
                sublabel="0 Alerts"
              />
              <p className="mt-3 text-xs font-medium text-primary">
                No breaking critical catalysts match the active filter.
              </p>
              <p className="mt-1 text-[11px] text-secondary">
                Incoming stories passing Stage 1 appear here immediately with a
                live Gemini analysis spinner before morphing into scored pills.
              </p>
            </div>
          ) : (
            <div className="space-y-3.5">
              {filteredTriageItems.map((item) => {
                const isPending = item.analysisStatus === 'pending';
                return (
                  <article
                    key={item.id}
                    data-testid={`triage-radar-card-${item.id}`}
                    className={`lg-surface rounded-[22px] p-4 transition-all ${
                      item.severity === 'CRITICAL'
                        ? 'border-[var(--loss-border)]'
                        : ''
                    }`}
                  >
                    {/* Top Row: Live AI Analysis Pulse Spinner OR Morphing Intelligence Badges */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {isPending ? (
                          <div
                            data-testid={`triage-pending-spinner-${item.id}`}
                            className="inline-flex items-center gap-2.5 rounded-full border border-[var(--accent)]/35 bg-[var(--accent-soft)] px-3 py-1 text-xs font-semibold text-accent"
                          >
                            <GlassOrb
                              size="xs"
                              sizePx={24}
                              loading
                              loadingLabel="Analyzing with Gemini..."
                            />
                            <span>
                              Analyzing with Gemini Free-Tier Sentinel…
                            </span>
                          </div>
                        ) : (
                          <>
                            <GlassBadge
                              size="sm"
                              variant="severity"
                              value={item.severity}
                            />
                            <GlassBadge
                              size="sm"
                              variant="impact"
                              value={item.impactDirection}
                            />
                            <GlassBadge
                              size="sm"
                              variant="relevancy"
                              value={item.relevancyScore}
                            />
                            {item.surpriseFactor &&
                              item.surpriseFactor !== 'unknown' && (
                                <GlassBadge
                                  size="sm"
                                  variant="surprise"
                                  value={item.surpriseFactor}
                                />
                              )}
                            {item.timeHorizon &&
                              item.timeHorizon !== 'unknown' && (
                                <GlassBadge
                                  size="xs"
                                  tone="neutral"
                                  icon={<Clock className="h-3 w-3" />}
                                >
                                  {TIME_HORIZON_LABELS[item.timeHorizon]}
                                </GlassBadge>
                              )}
                            <GlassBadge
                              size="xs"
                              tone="neutral"
                              icon={<Layers className="h-3 w-3" />}
                            >
                              {item.sourceCount}{' '}
                              {item.sourceCount === 1 ? 'source' : 'sources'}
                            </GlassBadge>
                            <GlassBadge size="xs" tone="accent">
                              {CATALYST_LABELS[item.catalystType] ??
                                item.catalystType}
                            </GlassBadge>
                          </>
                        )}

                        {/* Affected Tickers */}
                        {item.affectedTickers.map((sym) => (
                          <button
                            key={sym}
                            type="button"
                            onClick={() =>
                              navigate(`/stock/${encodeURIComponent(sym)}`)
                            }
                            className="rounded-full border border-[var(--accent)]/35 bg-[var(--glass-fill-elevated)] px-2.5 py-0.5 font-mono text-xs font-bold text-accent hover:bg-[var(--accent-soft)]"
                          >
                            {sym}
                          </button>
                        ))}

                        {/* Matched Entity Knowledge Graph Badges (e.g., Jensen Huang (CEO -> NVDA)) */}
                        {item.matchedEntities.map((entity) => (
                          <GlassBadge
                            key={entity}
                            size="xs"
                            variant="entity"
                            value={entity}
                          />
                        ))}
                      </div>

                      <div className="flex items-center gap-2 font-mono text-xs text-muted">
                        <span>{item.source}</span>
                        <span>•</span>
                        <span>{formatRelativeSeconds(item.createdAt)}</span>
                        {item.dispatchedToDiscord && (
                          <GlassBadge size="xs" tone="gain">
                            Discord Sent
                          </GlassBadge>
                        )}
                      </div>
                    </div>

                    {/* Headline */}
                    <h3 className="mt-2 text-base font-semibold tracking-tight text-primary">
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 hover:text-accent"
                      >
                        <span>{item.headline}</span>
                        <ExternalLink className="h-3.5 w-3.5 shrink-0 opacity-60" />
                      </a>
                    </h3>

                    {/* Gemini "Why It Matters" Explanation */}
                    {item.whyItMatters && (
                      <div className="lg-reading-well mt-2.5 p-3 text-xs leading-relaxed text-primary">
                        <span className="font-semibold text-accent">
                          Why It Matters:{' '}
                        </span>
                        {item.whyItMatters}
                        {item.marketImpactHypothesis && (
                          <span className="ml-1.5 text-secondary">
                            ({item.marketImpactHypothesis})
                          </span>
                        )}
                      </div>
                    )}

                    {/* Price Context & Interactive Feedback Controls */}
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 pt-1">
                      <div className="flex flex-wrap items-center gap-3 text-xs text-secondary">
                        {item.priceContext && (
                          <span className="tabular-nums font-mono">
                            <strong>{item.priceContext.symbol}</strong>:{' '}
                            {formatCurrency(
                              item.priceContext.priceUsd,
                              'USD',
                            )}{' '}
                            ({formatCurrency(item.priceContext.priceCad, 'CAD')}
                            ) •{' '}
                            {formatSignedPercent(
                              item.priceContext.dayChangePct,
                            )}
                            {typeof item.priceContext.delta15mPct ===
                              'number' && (
                              <span className="ml-1 text-warn-text">
                                (15m:{' '}
                                {formatSignedPercent(
                                  item.priceContext.delta15mPct,
                                )}
                                )
                              </span>
                            )}
                          </span>
                        )}
                        {item.modelUsed && (
                          <span className="font-mono text-[11px] text-muted">
                            Model: {item.modelUsed} •{' '}
                            {Math.round(item.confidence * 100)}% conf
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <GlassButton
                          size="xs"
                          variant={
                            item.userFeedback === 'useful' ? 'gain' : 'subtle'
                          }
                          aria-pressed={item.userFeedback === 'useful'}
                          leftIcon={<CheckCircle2 className="h-3.5 w-3.5" />}
                          onClick={() =>
                            void handleTriageFeedback(item.id, 'useful')
                          }
                        >
                          Useful
                        </GlassButton>
                        <GlassButton
                          size="xs"
                          variant={
                            item.userFeedback === 'muted' ? 'warn' : 'subtle'
                          }
                          aria-pressed={item.userFeedback === 'muted'}
                          leftIcon={<BellOff className="h-3.5 w-3.5" />}
                          onClick={() =>
                            void handleTriageFeedback(item.id, 'mute_6h')
                          }
                        >
                          Mute Story 6h
                        </GlassButton>
                        <GlassButton
                          size="xs"
                          variant={
                            item.userFeedback === 'false_alarm'
                              ? 'loss'
                              : 'subtle'
                          }
                          aria-pressed={item.userFeedback === 'false_alarm'}
                          leftIcon={<ShieldAlert className="h-3.5 w-3.5" />}
                          onClick={() =>
                            void handleTriageFeedback(item.id, 'false_alarm')
                          }
                        >
                          False Alarm — Train Filter
                        </GlassButton>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </GlassVessel>
      )}

      {/* Verified Multi-Source RSS & Filing Raw Feed */}
      <NewsFeed
        clusters={clusters}
        activeSymbol={tickerFilter.trim() || undefined}
        pendingNewCount={pendingNewsCount}
        onLoadPendingNew={() => void loadRadarAndFeed()}
        selectedSource={selectedSource}
        selectedSentiment={selectedSentiment}
        selectedImpactTag={selectedImpactTag}
        selectedTimeWindow={selectedTimeWindow}
        onFilterChange={(next) => {
          if (next.source !== undefined) setSelectedSource(next.source);
          if (next.sentiment !== undefined) setSelectedSentiment(next.sentiment);
          if (next.impactTag !== undefined) setSelectedImpactTag(next.impactTag);
          if (next.timeWindow !== undefined) {
            setSelectedTimeWindow(next.timeWindow);
          }
        }}
        onSelectTicker={(sym) => navigate(`/stock/${encodeURIComponent(sym)}`)}
        highlightedArticleId={highlightedArticleId}
        onClearHighlight={() => {
          clearActiveCitation();
          if (searchParams.has('article')) {
            const copy = new URLSearchParams(searchParams);
            copy.delete('article');
            setSearchParams(copy, { replace: true });
          }
        }}
        isLoading={isLoading}
      />
    </div>
  );
};

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  Bell,
  Calendar,
  Check,
  GripVertical,
  Network,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  MACRO_CALENDAR_EVENTS,
  TICKERS,
  TOP_12_PROFILES,
  getTickerProfile,
  normalizeTickerSymbol,
  type AlertEvent,
  type AlertRuleType,
  type CalendarEvent,
  type CalendarResponse,
  type CurrencyCode,
  type CustomWatchTopic,
  type Quote,
  type WatchlistAlertSensitivity,
  type WatchlistItem,
} from '@meridian/shared';
import {
  GlassBadge,
  GlassButton,
  GlassSegmentedPill,
  GlassVessel,
} from '../components/glass';
import { DualPrice } from '../components/common/DualPrice';
import { Sparkline } from '../components/common/Sparkline';
import { useAlerts } from '../hooks/useAlerts';
import { onRealtimeStateSync, useLiveQuotes } from '../hooks/useLiveQuotes';
import { useTheme } from '../hooks/useTheme';
import { useWatchlist } from '../hooks/useWatchlist';
import {
  AppPillSegmentedControl,
  AppPillSwitch,
  EmptyState,
  InlineError,
  showSnackbar,
} from '../design-system';
import { apiDelete, apiGet, apiPost, apiPut } from '../lib/api';
import { formatDateShort, formatRelativeSeconds } from '../lib/format';

const RULE_TYPE_LABELS: Record<string, string> = {
  price_above: 'Price crosses above (USD)',
  price_below: 'Price crosses below (USD)',
  pct_move: 'Daily move exceeds (+/- %)',
  critical_news: 'Critical AI-triaged news catalyst',
  sec_8k: 'SEC Form 8-K material event',
  insider_cluster: 'SEC Form 4 insider cluster buy',
  price_anomaly: 'Intraday price / volume anomaly',
};

const NEEDS_THRESHOLD = new Set<string>([
  'price_above',
  'price_below',
  'pct_move',
]);

function computeDaysUntil(dateStr: string): number {
  const target = Date.parse(`${dateStr}T13:30:00Z`);
  if (!Number.isFinite(target)) return 0;
  return Math.max(0, Math.ceil((target - Date.now()) / 86_400_000));
}

interface SortableWatchRowProps {
  item: WatchlistItem;
  quote?: Quote;
  fxRate: number;
  primaryCurrency: CurrencyCode;
  flashDirection?: 'up' | 'down' | null;
  onOpenTicker: (symbol: string) => void;
  onRemove: (symbol: string) => void;
  onChangeSensitivity: (
    symbol: string,
    sensitivity: WatchlistAlertSensitivity,
  ) => void;
}

const SortableWatchRow: React.FC<SortableWatchRowProps> = ({
  item,
  quote,
  fxRate,
  primaryCurrency,
  flashDirection,
  onOpenTicker,
  onRemove,
  onChangeSensitivity,
}) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.symbol });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.75 : 1,
    zIndex: isDragging ? 10 : undefined,
  };

  const profile = getTickerProfile(item.symbol);
  const priceUsd =
    quote?.priceUsd && Number.isFinite(quote.priceUsd) && quote.priceUsd > 0
      ? quote.priceUsd
      : 0;
  const sensitivity: WatchlistAlertSensitivity =
    item.alertSensitivity ?? 'normal';

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-3 py-3 transition-colors last:border-b-0 hover:bg-[var(--surface-hover)] ${
        isDragging ? 'rounded-2xl shadow-md ring-1 ring-accent' : ''
      }`}
    >
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          {...attributes}
          {...listeners}
          aria-label={`Reorder ${item.symbol}`}
          className="coarse-hit-target inline-flex h-10 w-10 cursor-grab touch-none items-center justify-center rounded-full text-muted hover:bg-[var(--surface-low)] hover:text-primary active:cursor-grabbing"
        >
          <GripVertical className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => onOpenTicker(item.symbol)}
          className="min-w-0 text-start"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-bold text-primary">
              {item.symbol}
            </span>
            {profile?.sector && (
              <span className="hidden rounded bg-[var(--surface-low)] px-1.5 py-0.5 text-xs text-secondary sm:inline">
                {profile.sector}
              </span>
            )}
            {item.isCustom && (
              <GlassBadge size="xs" tone="accent">
                Custom
              </GlassBadge>
            )}
          </div>
          <div className="max-w-[180px] truncate text-xs text-secondary">
            {profile?.name ?? item.symbol}
          </div>
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {/* Per-Stock Alert Priority Selector */}
        <AppPillSegmentedControl
          size="sm"
          ariaLabel={`Discord alert sensitivity for ${item.symbol}`}
          options={[
            { value: 'siren', label: 'Urgent' },
            { value: 'normal', label: 'Normal' },
            { value: 'silent', label: 'Muted' },
          ]}
          value={sensitivity}
          onChange={(val) => onChangeSensitivity(item.symbol, val)}
        />

        <div className="hidden sm:block">
          <Sparkline
            data={quote?.sparkline ?? []}
            width={68}
            height={22}
            positive={(quote?.changePct ?? 0) >= 0}
            label={`${item.symbol} sparkline`}
          />
        </div>

        <button
          type="button"
          onClick={() => onOpenTicker(item.symbol)}
          className="text-right"
        >
          {priceUsd > 0 ? (
            <DualPrice
              priceUsd={priceUsd}
              fxRate={fxRate}
              primaryCurrency={primaryCurrency}
              changePct={quote?.changePct}
              flashDirection={flashDirection}
              size="sm"
              layout="stacked"
            />
          ) : (
            <span
              className="font-mono text-sm tabular-nums text-muted"
              title="Live quote unavailable"
            >
              —
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => onRemove(item.symbol)}
          aria-label={`Remove ${item.symbol} from watchlist`}
          className="inline-flex h-10 w-10 items-center justify-center rounded-full text-muted hover:bg-[var(--loss-soft)] hover:text-loss-text"
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
};

export const WatchlistAlertsPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { primaryCurrency } = useTheme();
  const { items, addSymbol, removeSymbol, reorderWatchlist } = useWatchlist();
  const { quotesBySymbol, fx, flashBySymbol } = useLiveQuotes({
    symbols: items.map((i) => i.symbol),
  });
  const {
    rules,
    events,
    unreadCount,
    createRule,
    deleteRule,
    markAsRead,
  } = useAlerts();

  const initialSymbol = useMemo(() => {
    const paramSym = searchParams.get('symbol')?.toUpperCase();
    if (paramSym && getTickerProfile(paramSym)) return paramSym;
    return items[0]?.symbol ?? 'NVDA';
  }, [searchParams, items]);

  const [customTickerInput, setCustomTickerInput] = useState('');
  const [customSensitivity, setCustomSensitivity] =
    useState<WatchlistAlertSensitivity>('normal');
  const [customTickerFeedback, setCustomTickerFeedback] = useState<
    string | null
  >(null);
  const [pageError, setPageError] = useState<string | null>(null);

  // Alert Rule form state
  const [alertSymbol, setAlertSymbol] = useState(initialSymbol);
  const [alertType, setAlertType] = useState<AlertRuleType>('price_above');
  const [thresholdInput, setThresholdInput] = useState('150');
  const [notifyDiscord, setNotifyDiscord] = useState(true);
  const [creatingRule, setCreatingRule] = useState(false);
  const [ruleFeedback, setRuleFeedback] = useState<string | null>(null);

  // Custom Executive & Watch Topics state
  const [topics, setTopics] = useState<CustomWatchTopic[]>([]);
  const [topicQuery, setTopicQuery] = useState('');
  const [topicTickers, setTopicTickers] = useState('NVDA,AAPL');
  const [calendarEvents, setCalendarEvents] = useState<CalendarEvent[]>([]);

  useEffect(() => {
    const paramSym = searchParams.get('symbol')?.toUpperCase();
    if (paramSym) setAlertSymbol(paramSym);
  }, [searchParams]);

  const loadTopics = useCallback(async () => {
    try {
      const res = await apiGet<
        { topics?: CustomWatchTopic[] } | CustomWatchTopic[]
      >('/api/topics', { skipCache: true });
      const list = Array.isArray(res) ? res : (res?.topics ?? []);
      setTopics(list);
    } catch {
      setPageError('Could not load custom keyword topics.');
    }
  }, []);

  const loadCalendar = useCallback(async () => {
    try {
      const res = await apiGet<CalendarResponse | { events: CalendarEvent[] }>(
        '/api/calendar',
        { skipCache: true },
      );
      if (Array.isArray(res?.events)) setCalendarEvents(res.events);
    } catch {
      // calendar falls back gracefully to static major dates
    }
  }, []);

  useEffect(() => {
    void loadTopics();
    void loadCalendar();
  }, [loadTopics, loadCalendar]);

  // Live state_sync for topics & calendar
  useEffect(() => {
    return onRealtimeStateSync((domain) => {
      if (domain === 'topics') {
        void loadTopics();
      } else if (domain === 'calendar') {
        void loadCalendar();
      }
    });
  }, [loadTopics, loadCalendar]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 150, tolerance: 5 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIdx = items.findIndex((i) => i.symbol === active.id);
    const newIdx = items.findIndex((i) => i.symbol === over.id);
    if (oldIdx === -1 || newIdx === -1) return;
    const reordered = arrayMove(items, oldIdx, newIdx).map((it, idx) => ({
      ...it,
      sortOrder: idx,
    }));
    reorderWatchlist(reordered);
  };

  const handleChangeSensitivity = (
    symbol: string,
    sensitivity: WatchlistAlertSensitivity,
  ) => {
    const next = items.map((it) =>
      it.symbol.toUpperCase() === symbol.toUpperCase()
        ? { ...it, alertSensitivity: sensitivity }
        : it,
    );
    reorderWatchlist(next);
    void apiPut('/api/watchlist', { items: next }).catch(() => {
      setPageError(`Could not save alert priority for ${symbol}.`);
    });
  };

  const availableToAdd = useMemo(() => {
    const watched = new Set(items.map((i) => i.symbol.toUpperCase()));
    return TICKERS.filter((t) => !watched.has(t.symbol.toUpperCase()));
  }, [items]);

  const handleRemoveSymbol = (symbol: string) => {
    removeSymbol(symbol);
    showSnackbar({
      message: `Removed ${symbol} from your watchlist.`,
      actionLabel: 'Undo',
      onAction: () => addSymbol(symbol),
    });
  };

  const handleAddCustomTicker = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = normalizeTickerSymbol(customTickerInput);
    if (!cleaned) return;
    setCustomTickerFeedback(null);
    setPageError(null);

    addSymbol(cleaned);
    setCustomTickerInput('');
    const priorityLabel =
      customSensitivity === 'siren'
        ? 'Urgent'
        : customSensitivity === 'silent'
          ? 'Muted'
          : 'Normal';
    setCustomTickerFeedback(
      `Added ${cleaned} (${priorityLabel} alert priority).`,
    );

    try {
      await apiPost('/api/watchlist/add-custom', {
        symbol: cleaned,
        alertSensitivity: customSensitivity,
      });
    } catch {
      setPageError(
        `Added ${cleaned} locally, but could not sync it to the server.`,
      );
    }
  };

  const handleAddTopic = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = topicQuery.trim();
    if (!q) return;
    const linked = topicTickers
      .split(',')
      .map((s) => normalizeTickerSymbol(s))
      .filter(Boolean);

    const optimistic: CustomWatchTopic = {
      id: `topic-${Date.now()}`,
      query: q,
      linkedTickers: linked.length > 0 ? linked : ['NVDA'],
      severityBoost: 20,
      enabled: true,
      createdAt: new Date().toISOString(),
    };
    setTopics((prev) => [optimistic, ...prev]);
    setTopicQuery('');

    try {
      const created = await apiPost<
        CustomWatchTopic | { topic: CustomWatchTopic }
      >('/api/topics', {
        query: q,
        linkedTickers: optimistic.linkedTickers,
        severityBoost: 20,
      });
      const topicObj =
        created && 'topic' in created ? created.topic : created;
      if (topicObj && topicObj.id) {
        setTopics((prev) =>
          prev.map((t) => (t.id === optimistic.id ? topicObj : t)),
        );
      }
    } catch {
      setPageError(`Added "${q}" locally, but server sync failed.`);
    }
  };

  const handleDeleteTopic = async (id: string) => {
    const removedTopic = topics.find((t) => t.id === id);
    setTopics((prev) => prev.filter((t) => t.id !== id));
    if (removedTopic) {
      showSnackbar({
        message: `Removed keyword "${removedTopic.query}".`,
        actionLabel: 'Undo',
        onAction: async () => {
          setTopics((prev) => [removedTopic, ...prev]);
          try {
            await apiPost('/api/topics', {
              query: removedTopic.query,
              linkedTickers: removedTopic.linkedTickers,
              severityBoost: removedTopic.severityBoost,
            });
          } catch {
            // optimistic restore kept
          }
        },
      });
    }
    try {
      await apiDelete(`/api/topics/${encodeURIComponent(id)}`);
    } catch {
      setPageError('Could not remove keyword from the server.');
    }
  };

  const handleDeleteRule = async (ruleId: string) => {
    const removedRule = rules.find((r) => r.id === ruleId);
    await deleteRule(ruleId);
    if (removedRule) {
      showSnackbar({
        message: `Deleted ${removedRule.symbol} alert rule.`,
        actionLabel: 'Undo',
        onAction: async () => {
          await createRule({
            symbol: removedRule.symbol,
            type: removedRule.type,
            threshold: removedRule.threshold ?? null,
          });
        },
      });
    }
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setRuleFeedback(null);
    const needsNum = NEEDS_THRESHOLD.has(alertType);
    const parsedNum = Number.parseFloat(thresholdInput);
    if (needsNum && (!Number.isFinite(parsedNum) || parsedNum <= 0)) {
      setRuleFeedback('Enter a valid positive threshold value.');
      return;
    }

    setCreatingRule(true);
    try {
      await createRule({
        symbol: alertSymbol,
        type: alertType,
        threshold: needsNum ? parsedNum : null,
      });
      setRuleFeedback(`Alert created for ${alertSymbol}.`);
    } catch (err) {
      setRuleFeedback(
        err instanceof Error ? err.message : 'Unable to save alert rule.',
      );
    } finally {
      setCreatingRule(false);
    }
  };

  const countdownEvents = useMemo<CalendarEvent[]>(() => {
    if (calendarEvents.length > 0) return calendarEvents.slice(0, 6);
    const earnings = TOP_12_PROFILES.filter((p) =>
      Boolean(p.nextEarningsDate),
    ).map((p) => ({
      id: `earn-${p.symbol}`,
      kind: 'earnings' as const,
      symbol: p.symbol,
      title: `${p.symbol} Earnings`,
      eventDate: p.nextEarningsDate!,
      eventTimeEt: 'AMC',
      importance: 'HIGH' as const,
      source: 'yahoo' as const,
      daysUntil: computeDaysUntil(p.nextEarningsDate!),
      updatedAt: new Date().toISOString(),
    }));
    return [...earnings, ...MACRO_CALENDAR_EVENTS].slice(0, 6);
  }, [calendarEvents]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-primary sm:text-2xl">
            Watchlist &amp; Alerts
          </h1>
          <p className="text-xs text-secondary">
            Drag rows to reorder, pick alert priority per stock, and set price or
            news notifications
          </p>
        </div>

        <GlassBadge size="sm" tone="accent">
          Live Alerts Active
        </GlassBadge>
      </div>

      {pageError && (
        <InlineError
          message={pageError}
          onRetry={() => {
            setPageError(null);
            void loadTopics();
            void loadCalendar();
          }}
        />
      )}

      {/* Unified Add Stock Bar */}
      <GlassVessel
        padding="sm"
        header={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-accent" />
              <span className="text-xs font-semibold text-primary">
                Add Stock or ETF
              </span>
            </div>
            <span className="text-xs text-secondary">
              Enter any US or Canadian (.TO) ticker — prices &amp; news start
              tracking automatically
            </span>
          </div>
        }
      >
        <form
          onSubmit={handleAddCustomTicker}
          className="flex flex-wrap items-center gap-2.5"
        >
          <input
            type="text"
            list="watchlist-quick-tickers"
            value={customTickerInput}
            onChange={(e) => setCustomTickerInput(e.target.value.toUpperCase())}
            placeholder="Type symbol (e.g. NVDA, XEQT.TO, SPY)"
            aria-label="Custom US, TSX, or ETF ticker symbol"
            className="h-10 min-w-[240px] flex-1 rounded-full border border-[var(--border-outline)] bg-[var(--surface-input)] px-4 font-mono text-base md:text-sm text-primary placeholder:text-muted focus:border-accent focus:outline-none"
          />
          {availableToAdd.length > 0 && (
            <datalist id="watchlist-quick-tickers">
              {availableToAdd.map((t) => (
                <option key={t.symbol} value={t.symbol}>
                  {t.symbol} — {t.name}
                </option>
              ))}
            </datalist>
          )}

          <GlassSegmentedPill
            size="sm"
            mode="segmented"
            ariaLabel="New stock alert priority"
            options={[
              { value: 'siren', label: 'Urgent' },
              { value: 'normal', label: 'Normal' },
              { value: 'silent', label: 'Muted' },
            ]}
            value={customSensitivity}
            onChange={setCustomSensitivity}
          />

          <GlassButton
            type="submit"
            size="sm"
            variant="primary"
            leftIcon={<Plus className="h-4 w-4" />}
          >
            Add Stock
          </GlassButton>
        </form>

        {customTickerFeedback && (
          <p className="mt-2 text-xs font-medium text-gain-text">
            {customTickerFeedback}
          </p>
        )}
      </GlassVessel>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Left Column: Pinned Watchlist + Custom Watch Topics (7 cols) */}
        <div className="space-y-6 xl:col-span-7">
          <GlassVessel
            aria-label="Drag and drop watchlist"
            readingWell
            header={
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
                  Watched Stocks ({items.length})
                </h2>
                <span className="text-xs text-muted">
                  Drag handle to reorder
                </span>
              </div>
            }
          >
            {items.length === 0 ? (
              <EmptyState
                title="No watched stocks yet"
                description="Use the Add Stock bar above to track prices and news for your favorite companies."
              />
            ) : (
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragEnd={handleDragEnd}
              >
                <SortableContext
                  items={items.map((i) => i.symbol)}
                  strategy={verticalListSortingStrategy}
                >
                  <div>
                    {items.map((item) => (
                      <SortableWatchRow
                        key={item.symbol}
                        item={item}
                        quote={quotesBySymbol[item.symbol.toUpperCase()]}
                        fxRate={fx.rate}
                        primaryCurrency={primaryCurrency}
                        flashDirection={
                          flashBySymbol[item.symbol.toUpperCase()] ?? null
                        }
                        onOpenTicker={(sym) =>
                          navigate(`/stock/${encodeURIComponent(sym)}`)
                        }
                        onRemove={handleRemoveSymbol}
                        onChangeSensitivity={handleChangeSensitivity}
                      />
                    ))}
                  </div>
                </SortableContext>
              </DndContext>
            )}
          </GlassVessel>

          {/* Custom Executive & Keyword Topics */}
          <GlassVessel
            readingWell
            header={
              <div className="flex items-center gap-2">
                <Network className="h-4 w-4 text-accent" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
                  Custom Keyword Alerts ({topics.length})
                </h2>
              </div>
            }
          >
            <form
              onSubmit={handleAddTopic}
              className="mb-3 flex flex-wrap items-center gap-2"
            >
              <input
                type="text"
                value={topicQuery}
                onChange={(e) => setTopicQuery(e.target.value)}
                placeholder='Keyword (e.g. "Jensen Huang", "TSMC Arizona")'
                aria-label="Custom watch topic phrase"
                className="h-10 min-w-[200px] flex-1 rounded-full border border-[var(--border-outline)] bg-[var(--surface-input)] px-3.5 text-base md:text-xs text-primary placeholder:text-muted focus:border-accent focus:outline-none"
              />
              <input
                type="text"
                value={topicTickers}
                onChange={(e) => setTopicTickers(e.target.value.toUpperCase())}
                placeholder="Stocks (NVDA,AAPL)"
                aria-label="Linked ticker symbols"
                className="h-10 w-44 rounded-full border border-[var(--border-outline)] bg-[var(--surface-input)] px-3.5 font-mono text-base md:text-xs text-primary focus:border-accent focus:outline-none"
              />
              <GlassButton
                type="submit"
                size="sm"
                variant="subtle"
                leftIcon={<Plus className="h-3.5 w-3.5" />}
              >
                Watch Topic
              </GlassButton>
            </form>

            {topics.length === 0 ? (
              <p className="text-xs text-secondary">
                Major executives, suppliers, and key products are already watched
                automatically. Add any custom topic or phrase above for extra
                alert priority.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {topics.map((t) => (
                  <div
                    key={t.id}
                    className="inline-flex items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-low)] px-3 py-1 text-xs"
                  >
                    <span className="font-semibold text-primary">
                      “{t.query}”
                    </span>
                    <span className="font-mono text-xs text-accent">
                      → {t.linkedTickers.join(', ')}
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove watch topic ${t.query}`}
                      onClick={() => void handleDeleteTopic(t.id)}
                      className="coarse-hit-target text-muted hover:text-loss-text"
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            )}
          </GlassVessel>
        </div>

        {/* Right Column: Create Alert Rule, Active Rules & Triggered History (5 cols) */}
        <div className="space-y-5 xl:col-span-5">
          {/* Create Alert Form */}
          <GlassVessel
            padding="md"
            header={
              <div className="flex items-center gap-2">
                <Bell className="h-4 w-4 text-accent" aria-hidden="true" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
                  Create Alert Rule
                </h2>
              </div>
            }
          >
            <form onSubmit={handleCreateRule} className="space-y-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-1">
                <div>
                  <label
                    htmlFor="alert-symbol"
                    className="mb-1 block text-xs font-medium text-secondary"
                  >
                    Ticker
                  </label>
                  <select
                    id="alert-symbol"
                    value={alertSymbol}
                    onChange={(e) => setAlertSymbol(e.target.value)}
                    className="meridian-select h-10 w-full rounded-full border border-[var(--border-outline)] bg-[var(--surface-input)] px-3 font-mono text-base md:text-xs"
                  >
                    {TICKERS.map((t) => (
                      <option key={t.symbol} value={t.symbol}>
                        {t.symbol} — {t.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="alert-type"
                    className="mb-1 block text-xs font-medium text-secondary"
                  >
                    Trigger Condition
                  </label>
                  <select
                    id="alert-type"
                    value={alertType}
                    onChange={(e) =>
                      setAlertType(e.target.value as AlertRuleType)
                    }
                    className="meridian-select h-10 w-full rounded-full border border-[var(--border-outline)] bg-[var(--surface-input)] px-3 text-base md:text-xs"
                  >
                    {Object.keys(RULE_TYPE_LABELS).map((key) => (
                      <option key={key} value={key}>
                        {RULE_TYPE_LABELS[key]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {NEEDS_THRESHOLD.has(alertType) && (
                <div>
                  <label
                    htmlFor="alert-threshold"
                    className="mb-1 block text-xs font-medium text-secondary"
                  >
                    {alertType === 'pct_move'
                      ? 'Percentage Move Threshold (%)'
                      : 'Target Price (USD)'}
                  </label>
                  <input
                    id="alert-threshold"
                    type="number"
                    min="0"
                    step="any"
                    value={thresholdInput}
                    onChange={(e) => setThresholdInput(e.target.value)}
                    className="tabular-nums h-11 w-full rounded-full border border-[var(--border-outline)] bg-[var(--surface-input)] px-4 font-mono text-base md:text-sm text-primary focus:border-accent focus:outline-none"
                  />
                </div>
              )}

              <AppPillSwitch
                checked={notifyDiscord}
                onChange={setNotifyDiscord}
                label="Also send alert to Discord"
              />

              {ruleFeedback && (
                <p className="text-xs font-medium text-accent">
                  {ruleFeedback}
                </p>
              )}

              <GlassButton
                type="submit"
                variant="primary"
                loading={creatingRule}
                className="w-full"
              >
                {creatingRule ? 'Saving Rule…' : 'Create Alert Rule'}
              </GlassButton>
            </form>
          </GlassVessel>

          {/* Active Rules */}
          <GlassVessel
            padding="md"
            readingWell
            header={
              <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
                Active Rules ({rules.length})
              </h2>
            }
          >
            {rules.length === 0 ? (
              <p className="text-xs text-muted">No alert rules configured.</p>
            ) : (
              <div className="space-y-2">
                {rules.map((rule) => (
                  <div
                    key={rule.id}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-low)] px-3.5 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-primary">
                          {rule.symbol}
                        </span>
                        <span className="text-secondary">
                          {RULE_TYPE_LABELS[rule.type] ?? rule.type}
                        </span>
                      </div>
                      {rule.threshold !== null &&
                        rule.threshold !== undefined && (
                          <div className="tabular-nums mt-0.5 font-mono text-xs text-muted">
                            Threshold:{' '}
                            {rule.type === 'pct_move'
                              ? `${rule.threshold}%`
                              : `$${rule.threshold}`}
                          </div>
                        )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteRule(rule.id)}
                      aria-label={`Delete alert rule for ${rule.symbol}`}
                      className="coarse-hit-target inline-flex h-9 w-9 items-center justify-center rounded-full text-muted hover:bg-[var(--loss-soft)] hover:text-loss-text"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </GlassVessel>

          {/* Triggered Alert History */}
          <GlassVessel
            padding="md"
            readingWell
            header={
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
                  Alert History ({events.length})
                </h2>
                {unreadCount > 0 && (
                  <GlassBadge size="xs" tone="loss">
                    {unreadCount} unread
                  </GlassBadge>
                )}
              </div>
            }
          >
            {events.length === 0 ? (
              <p className="text-xs text-muted">
                No alerts triggered yet. Rules check automatically against live
                prices, filings, and breaking news.
              </p>
            ) : (
              <div className="max-h-80 space-y-2 overflow-y-auto">
                {events.map((evt: AlertEvent & { read?: boolean; message?: string }) => {
                  const isRead = Boolean(evt.isRead ?? evt.read);
                  const bodyText = evt.body ?? evt.message ?? '';
                  return (
                    <div
                      key={evt.id}
                      className={`rounded-2xl border p-3 text-xs ${
                        isRead
                          ? 'border-[var(--border-subtle)] bg-[var(--surface-low)]'
                          : 'border-[var(--border-outline)] bg-[var(--accent-soft)]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold text-primary">
                              {evt.symbol}
                            </span>
                            <span className="font-medium text-primary">
                              {evt.title}
                            </span>
                          </div>
                          {bodyText && (
                            <p className="mt-1 text-secondary">{bodyText}</p>
                          )}
                          <div className="mt-1 font-mono text-xs text-muted">
                            {formatRelativeSeconds(evt.triggeredAt)}
                          </div>
                        </div>
                        {!isRead && (
                          <button
                            type="button"
                            onClick={() => void markAsRead(evt.id)}
                            aria-label="Mark alert as read"
                            className="coarse-hit-target inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-accent hover:bg-[var(--surface-hover)]"
                          >
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </GlassVessel>
        </div>
      </div>

      {/* Compact Upcoming Earnings & Market Events (replaces duplicate orb row) */}
      <GlassVessel
        padding="md"
        header={
          <div className="flex items-center gap-2">
            <Calendar className="h-4 w-4 text-accent" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
              Upcoming Earnings &amp; Market Dates
            </h2>
          </div>
        }
      >
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {countdownEvents.map((ev) => {
            const days = ev.daysUntil ?? computeDaysUntil(ev.eventDate);
            return (
              <div
                key={ev.id}
                className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-low)] px-3.5 py-2.5 text-xs"
              >
                <div className="min-w-0">
                  <div className="truncate font-semibold text-primary">
                    {ev.title}
                  </div>
                  <div className="mt-0.5 font-mono text-xs text-secondary">
                    {formatDateShort(ev.eventDate)}
                  </div>
                </div>
                <GlassBadge
                  tone={ev.importance === 'CRITICAL' ? 'warn' : 'accent'}
                  size="sm"
                >
                  {days === 0 ? 'TODAY' : `${days}d`}
                </GlassBadge>
              </div>
            );
          })}
        </div>
      </GlassVessel>
    </div>
  );
};

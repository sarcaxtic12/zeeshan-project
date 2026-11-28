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
  GlassOrb,
  GlassSegmentedPill,
  GlassVessel,
} from '../components/glass';
import { DualPrice } from '../components/common/DualPrice';
import { Sparkline } from '../components/common/Sparkline';
import { useAlerts } from '../hooks/useAlerts';
import { onRealtimeStateSync, useLiveQuotes } from '../hooks/useLiveQuotes';
import { useTheme } from '../hooks/useTheme';
import { useWatchlist } from '../hooks/useWatchlist';
import { apiDelete, apiGet, apiPost, apiPut } from '../lib/api';
import { useScreenContext } from '../lib/contextBus';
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
      className={`flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-3 py-3 transition-colors last:border-b-0 hover:bg-[var(--glass-fill-subtle)] ${
        isDragging ? 'rounded-[18px] shadow-md ring-1 ring-accent' : ''
      }`}
    >
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          {...attributes}
          {...listeners}
          aria-label={`Reorder ${item.symbol}`}
          className="inline-flex h-10 w-10 cursor-grab touch-none items-center justify-center rounded-full text-muted hover:bg-[var(--glass-fill-elevated)] hover:text-primary active:cursor-grabbing"
        >
          <GripVertical className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => onOpenTicker(item.symbol)}
          className="min-w-0 text-left"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-bold text-primary">
              {item.symbol}
            </span>
            {profile?.sector && (
              <span className="hidden rounded-full bg-[var(--glass-fill)] px-2 py-0.5 text-[10px] text-secondary sm:inline">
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
        {/* Per-Stock Discord Alert Sensitivity Pill */}
        <div
          className="inline-flex items-center rounded-full border border-[var(--border-subtle)] bg-[var(--glass-fill)] p-0.5 text-[11px]"
          role="group"
          aria-label={`Discord alert sensitivity for ${item.symbol}`}
        >
          {(['siren', 'normal', 'silent'] as const).map((level) => {
            const active = sensitivity === level;
            return (
              <button
                key={level}
                type="button"
                aria-pressed={active}
                onClick={() => onChangeSensitivity(item.symbol, level)}
                className={`rounded-full px-2 py-0.5 capitalize transition-colors ${
                  active
                    ? level === 'siren'
                      ? 'bg-[var(--loss)] text-white font-semibold'
                      : level === 'normal'
                        ? 'bg-[var(--accent)] text-[var(--accent-fg)] font-semibold'
                        : 'bg-[var(--glass-fill-elevated)] text-primary font-semibold'
                    : 'font-medium text-secondary hover:text-primary'
                }`}
              >
                {level}
              </button>
            );
          })}
        </div>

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
  const { setScreenContext } = useScreenContext();

  const initialSymbol = useMemo(() => {
    const paramSym = searchParams.get('symbol')?.toUpperCase();
    if (paramSym && getTickerProfile(paramSym)) return paramSym;
    return items[0]?.symbol ?? 'NVDA';
  }, [searchParams, items]);

  const [addTickerChoice, setAddTickerChoice] = useState('AAPL');
  const [customTickerInput, setCustomTickerInput] = useState('');
  const [customSensitivity, setCustomSensitivity] =
    useState<WatchlistAlertSensitivity>('normal');
  const [customTickerFeedback, setCustomTickerFeedback] = useState<
    string | null
  >(null);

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
      // keep existing topics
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
      // keep existing calendar
    }
  }, []);

  useEffect(() => {
    void loadTopics();
    void loadCalendar();
  }, [loadTopics, loadCalendar]);

  // Live Discord-to-Web state_sync for topics & calendar
  useEffect(() => {
    return onRealtimeStateSync((domain) => {
      if (domain === 'topics') {
        void loadTopics();
      } else if (domain === 'calendar') {
        void loadCalendar();
      }
    });
  }, [loadTopics, loadCalendar]);

  useEffect(() => {
    setScreenContext({
      route: '/watchlist',
      primaryCurrency,
      contextChipLabel: `Watchlist (${items.length}) · ${rules.length} alert rules`,
    });
  }, [primaryCurrency, items.length, rules.length, setScreenContext]);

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
    void apiPut('/api/watchlist', { items: next }).catch(() => {});
  };

  const availableToAdd = useMemo(() => {
    const watched = new Set(items.map((i) => i.symbol.toUpperCase()));
    return TICKERS.filter((t) => !watched.has(t.symbol.toUpperCase()));
  }, [items]);

  useEffect(() => {
    if (
      availableToAdd.length > 0 &&
      !availableToAdd.some((t) => t.symbol === addTickerChoice)
    ) {
      setAddTickerChoice(availableToAdd[0].symbol);
    }
  }, [availableToAdd, addTickerChoice]);

  const handleAddCustomTicker = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = normalizeTickerSymbol(customTickerInput);
    if (!cleaned) return;
    setCustomTickerFeedback(null);

    addSymbol(cleaned);
    setCustomTickerInput('');
    setCustomTickerFeedback(
      `Added ${cleaned} (${customSensitivity.toUpperCase()} Discord alert priority).`,
    );

    try {
      await apiPost('/api/watchlist/add-custom', {
        symbol: cleaned,
        alertSensitivity: customSensitivity,
      });
    } catch {
      // optimistic local addition already applied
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
      // keep optimistic
    }
  };

  const handleDeleteTopic = async (id: string) => {
    setTopics((prev) => prev.filter((t) => t.id !== id));
    try {
      await apiDelete(`/api/topics/${encodeURIComponent(id)}`);
    } catch {
      // ignore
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
            Focused Top 12 Bellwethers + Unlimited Custom US/TSX/ETF Tickers •
            Per-Stock Discord Alert Sensitivity • Executive Watch Topics
          </p>
        </div>

        <GlassBadge size="sm" tone="accent">
          Discord Sentinel Routing Active
        </GlassBadge>
      </div>

      {/* Custom US / Canadian TSX (.TO) / ETF Onboarding Capsule Bar */}
      <GlassVessel
        padding="sm"
        header={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-accent" />
              <span className="text-xs font-semibold text-primary">
                Add Any Custom US, Canadian TSX (.TO), or ETF Ticker
              </span>
            </div>
            <span className="text-[11px] text-secondary">
              Automatically validates against Yahoo Finance v8, backfills 5Y
              OHLCV, and activates 24/7 news &amp; anomaly monitoring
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
            value={customTickerInput}
            onChange={(e) => setCustomTickerInput(e.target.value.toUpperCase())}
            placeholder="Add ticker (e.g. XEQT.TO, SPY)"
            aria-label="Custom US, TSX, or ETF ticker symbol"
            className="h-10 min-w-[240px] flex-1 rounded-full border border-strong bg-input px-4 font-mono text-xs text-primary placeholder:text-muted focus:border-accent focus:outline-none"
          />

          <GlassSegmentedPill
            size="sm"
            ariaLabel="Custom ticker Discord alert sensitivity"
            options={[
              { value: 'siren', label: 'Siren (Critical+High)' },
              { value: 'normal', label: 'Normal (Critical)' },
              { value: 'silent', label: 'Silent (Web Only)' },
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
            Onboard Ticker
          </GlassButton>
        </form>

        {customTickerFeedback && (
          <p className="mt-2 text-xs font-medium text-gain-text">
            {customTickerFeedback}
          </p>
        )}
      </GlassVessel>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Left Column: Pinned Watchlist + Custom Executive Watch Topics (7 cols) */}
        <div className="space-y-6 xl:col-span-7">
          <GlassVessel
            aria-label="Drag and drop watchlist"
            readingWell
            header={
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
                  Pinned Equities ({items.length})
                </h2>

                {availableToAdd.length > 0 && (
                  <div className="flex items-center gap-2">
                    <select
                      value={addTickerChoice}
                      onChange={(e) => setAddTickerChoice(e.target.value)}
                      aria-label="Select ticker to add to watchlist"
                      className="meridian-select h-9 max-w-[220px] font-mono text-xs"
                    >
                      {availableToAdd.map((t) => (
                        <option key={t.symbol} value={t.symbol}>
                          {t.symbol} — {t.name}
                        </option>
                      ))}
                    </select>
                    <GlassButton
                      size="sm"
                      variant="primary"
                      leftIcon={<Plus className="h-3.5 w-3.5" />}
                      onClick={() => addSymbol(addTickerChoice)}
                    >
                      Add
                    </GlassButton>
                  </div>
                )}
              </div>
            }
          >
            {items.length === 0 ? (
              <div className="px-4 py-10 text-center text-sm text-muted">
                Your watchlist is empty. Select or onboard a ticker above to
                begin tracking.
              </div>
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
                        onRemove={removeSymbol}
                        onChangeSensitivity={handleChangeSensitivity}
                      />
                    ))}
                  </div>
                </SortableContext>
              </DndContext>
            )}
          </GlassVessel>

          {/* Custom Executive, Supply-Chain & Macro Watch Topics */}
          <GlassVessel
            readingWell
            header={
              <div className="flex items-center gap-2">
                <Network className="h-4 w-4 text-accent" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
                  Custom Executive &amp; Keyword Watch Topics ({topics.length})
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
                placeholder='Phrase (e.g. "Jensen Huang", "TSMC Arizona", "CoWoS")'
                aria-label="Custom watch topic phrase"
                className="h-9 min-w-[200px] flex-1 rounded-full border border-strong bg-input px-3.5 text-xs text-primary placeholder:text-muted focus:border-accent focus:outline-none"
              />
              <input
                type="text"
                value={topicTickers}
                onChange={(e) => setTopicTickers(e.target.value.toUpperCase())}
                placeholder="Linked tickers (NVDA,AAPL)"
                aria-label="Linked ticker symbols"
                className="h-9 w-40 rounded-full border border-strong bg-input px-3.5 font-mono text-xs text-primary focus:border-accent focus:outline-none"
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
                Built-in <code className="font-mono">entity-graph.json</code>{' '}
                already tracks C-suite executives (Jensen Huang, Tim Cook, Satya
                Nadella, Lisa Su, Elon Musk) and supply-chain nodes (TSMC, ASML,
                SK Hynix). Add custom phrases above for extra +20 triage boost.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {topics.map((t) => (
                  <div
                    key={t.id}
                    className="lg-surface lg-surface-subtle inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs"
                  >
                    <span className="font-semibold text-primary">
                      “{t.query}”
                    </span>
                    <span className="font-mono text-[11px] text-accent">
                      → {t.linkedTickers.join(', ')}
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove watch topic ${t.query}`}
                      onClick={() => void handleDeleteTopic(t.id)}
                      className="text-muted hover:text-loss-text"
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
                    className="mb-1 block text-[11px] font-medium text-secondary"
                  >
                    Ticker
                  </label>
                  <select
                    id="alert-symbol"
                    value={alertSymbol}
                    onChange={(e) => setAlertSymbol(e.target.value)}
                    className="meridian-select h-10 w-full font-mono text-xs"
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
                    className="mb-1 block text-[11px] font-medium text-secondary"
                  >
                    Trigger Condition
                  </label>
                  <select
                    id="alert-type"
                    value={alertType}
                    onChange={(e) =>
                      setAlertType(e.target.value as AlertRuleType)
                    }
                    className="meridian-select h-10 w-full text-xs"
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
                    className="mb-1 block text-[11px] font-medium text-secondary"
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
                    className="tabular-nums h-11 w-full rounded-full border border-strong bg-input px-4 font-mono text-sm text-primary focus:border-accent focus:outline-none"
                  />
                </div>
              )}

              <label className="flex min-h-[34px] cursor-pointer items-center gap-2 text-xs text-secondary">
                <input
                  type="checkbox"
                  checked={notifyDiscord}
                  onChange={(e) => setNotifyDiscord(e.target.checked)}
                  className="h-4 w-4 accent-accent"
                />
                <span>Dispatch triggered alert to Discord Sentinel bot</span>
              </label>

              {ruleFeedback && (
                <p className="text-xs font-medium text-accent">
                  {ruleFeedback}
                </p>
              )}

              <button
                type="submit"
                disabled={creatingRule}
                className="inline-flex min-h-[42px] w-full items-center justify-center rounded-full bg-accent px-4 text-xs font-semibold text-accent-fg transition-colors hover:bg-accent-hover disabled:opacity-60"
              >
                {creatingRule ? 'Saving Rule…' : 'Create Alert Rule'}
              </button>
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
                    className="lg-surface lg-surface-subtle flex items-center justify-between gap-3 rounded-[18px] px-3.5 py-2.5 text-xs"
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
                          <div className="tabular-nums mt-0.5 font-mono text-[11px] text-muted">
                            Threshold:{' '}
                            {rule.type === 'pct_move'
                              ? `${rule.threshold}%`
                              : `$${rule.threshold}`}
                          </div>
                        )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void deleteRule(rule.id)}
                      aria-label={`Delete alert rule for ${rule.symbol}`}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-full text-muted hover:bg-[var(--loss-soft)] hover:text-loss-text"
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
                  Triggered Alert History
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
                No alerts triggered yet. Rules evaluate automatically on live
                market ticks, SEC 8-K filings, and Gemini critical news triage.
              </p>
            ) : (
              <div className="max-h-80 space-y-2 overflow-y-auto">
                {events.map((evt: AlertEvent & { read?: boolean; message?: string }) => {
                  const isRead = Boolean(evt.isRead ?? evt.read);
                  const bodyText = evt.body ?? evt.message ?? '';
                  return (
                    <div
                      key={evt.id}
                      className={`rounded-[18px] border p-3 text-xs ${
                        isRead
                          ? 'border-[var(--border-subtle)] bg-[var(--glass-fill-subtle)]'
                          : 'border-[var(--accent)]/40 bg-[var(--accent-soft)]'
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
                          <div className="mt-1 font-mono text-[10px] text-muted">
                            {formatRelativeSeconds(evt.triggeredAt)}
                          </div>
                        </div>
                        {!isRead && (
                          <button
                            type="button"
                            onClick={() => void markAsRead(evt.id)}
                            aria-label="Mark alert as read"
                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--glass-fill)] text-accent hover:bg-[var(--bg-hover)]"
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

      {/* Upcoming Earnings & Macro Countdown Orbs */}
      <GlassVessel
        padding="md"
        header={
          <div className="flex items-center gap-2">
            <Calendar className="h-4 w-4 text-accent" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
              Watched Earnings &amp; Macro Event Countdowns
            </h2>
          </div>
        }
      >
        <div className="flex items-center gap-4 overflow-x-auto pb-1">
          {countdownEvents.map((ev) => {
            const days = ev.daysUntil ?? computeDaysUntil(ev.eventDate);
            return (
              <div
                key={ev.id}
                className="flex min-w-[110px] shrink-0 flex-col items-center text-center"
              >
                <GlassOrb
                  size="md"
                  tone={ev.importance === 'CRITICAL' ? 'warn' : 'accent'}
                  progress={Math.max(10, Math.min(100, 100 - days * 3))}
                  label={days === 0 ? 'TODAY' : `${days}d`}
                  sublabel={ev.symbol ?? ev.kind.toUpperCase()}
                />
                <span className="mt-1.5 max-w-[116px] truncate text-xs font-medium text-primary">
                  {ev.title}
                </span>
                <span className="font-mono text-[10px] text-secondary">
                  {formatDateShort(ev.eventDate)}
                </span>
              </div>
            );
          })}
        </div>
      </GlassVessel>
    </div>
  );
};

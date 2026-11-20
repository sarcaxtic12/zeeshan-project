import React, { useEffect, useMemo, useState } from 'react';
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
  BellRing,
  Check,
  GripVertical,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  TICKERS,
  getTickerProfile,
  type AlertChannel,
  type AlertRuleType,
  type CurrencyCode,
  type Quote,
  type WatchlistItem,
} from '@meridian/shared';
import { DualPrice } from '../components/common/DualPrice';
import { Sparkline } from '../components/common/Sparkline';
import { useAlerts } from '../hooks/useAlerts';
import { useLiveQuotes } from '../hooks/useLiveQuotes';
import { useTheme } from '../hooks/useTheme';
import { useWatchlist } from '../hooks/useWatchlist';
import { useScreenContext } from '../lib/contextBus';
import { formatRelativeSeconds } from '../lib/format';
import { isNativeAndroid } from '../lib/native';

const RULE_TYPE_LABELS: Record<AlertRuleType, string> = {
  price_above: 'Price crosses above (USD)',
  price_below: 'Price crosses below (USD)',
  pct_move: 'Daily move exceeds (+/- %)',
  breaking_news: 'Breaking news catalyst',
  insider_trade: 'SEC Form 4 insider trade',
  congress_trade: 'Congressional STOCK Act trade',
  sentiment_flip: 'Sentiment flip detected',
};

const NEEDS_THRESHOLD = new Set<AlertRuleType>([
  'price_above',
  'price_below',
  'pct_move',
]);

interface SortableWatchRowProps {
  item: WatchlistItem;
  quote?: Quote;
  fxRate: number;
  primaryCurrency: CurrencyCode;
  flashDirection?: 'up' | 'down' | null;
  onOpenTicker: (symbol: string) => void;
  onRemove: (symbol: string) => void;
}

const SortableWatchRow: React.FC<SortableWatchRowProps> = ({
  item,
  quote,
  fxRate,
  primaryCurrency,
  flashDirection,
  onOpenTicker,
  onRemove,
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
    opacity: isDragging ? 0.72 : 1,
    zIndex: isDragging ? 10 : undefined,
  };

  const profile = getTickerProfile(item.symbol);
  const priceUsd = quote?.priceUsd ?? profile?.baselinePrice ?? 0;

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`flex flex-wrap items-center justify-between gap-3 border-b border-subtle bg-surface px-3 py-2.5 transition-colors last:border-b-0 hover:bg-hover ${
        isDragging ? 'shadow-md ring-1 ring-accent' : ''
      }`}
    >
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          {...attributes}
          {...listeners}
          aria-label={`Reorder ${item.symbol}`}
          className="inline-flex h-12 w-12 cursor-grab touch-none items-center justify-center rounded-md text-muted hover:bg-elevated hover:text-primary active:cursor-grabbing"
        >
          <GripVertical className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => onOpenTicker(item.symbol)}
          className="min-w-0 text-left"
        >
          <div className="flex items-center gap-2">
            <span className="font-mono text-sm font-semibold text-primary">
              {item.symbol}
            </span>
            {profile?.sector && (
              <span className="hidden rounded bg-elevated px-1.5 py-0.5 text-[10px] text-muted sm:inline">
                {profile.sector}
              </span>
            )}
          </div>
          <div className="max-w-[180px] truncate text-xs text-secondary">
            {profile?.name ?? item.symbol}
          </div>
        </button>
      </div>

      <div className="flex items-center gap-4">
        <div className="hidden sm:block">
          <Sparkline
            data={quote?.sparkline ?? []}
            width={72}
            height={24}
            positive={(quote?.changePct ?? 0) >= 0}
            label={`${item.symbol} sparkline`}
          />
        </div>

        <button
          type="button"
          onClick={() => onOpenTicker(item.symbol)}
          className="text-right"
        >
          <DualPrice
            priceUsd={priceUsd}
            fxRate={fxRate}
            primaryCurrency={primaryCurrency}
            changePct={quote?.changePct}
            flashDirection={flashDirection}
            size="sm"
            layout="stacked"
          />
        </button>

        <button
          type="button"
          onClick={() => onRemove(item.symbol)}
          aria-label={`Remove ${item.symbol} from watchlist`}
          className="inline-flex h-12 w-12 items-center justify-center rounded-md text-muted hover:bg-loss-soft hover:text-loss-text lg:h-11 lg:w-11"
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
    pushStatus,
    createRule,
    deleteRule,
    markAsRead,
    enablePushNotifications,
  } = useAlerts();
  const { setScreenContext } = useScreenContext();

  const initialSymbol = useMemo(() => {
    const paramSym = searchParams.get('symbol')?.toUpperCase();
    if (paramSym && getTickerProfile(paramSym)) return paramSym;
    return items[0]?.symbol ?? 'NVDA';
  }, [searchParams, items]);

  const [addTickerChoice, setAddTickerChoice] = useState('AAPL');
  const [alertSymbol, setAlertSymbol] = useState(initialSymbol);
  const [alertType, setAlertType] = useState<AlertRuleType>('price_above');
  const [thresholdInput, setThresholdInput] = useState('150');
  const [enablePushChannel, setEnablePushChannel] = useState(true);
  const [creatingRule, setCreatingRule] = useState(false);
  const [ruleFeedback, setRuleFeedback] = useState<string | null>(null);

  useEffect(() => {
    const paramSym = searchParams.get('symbol')?.toUpperCase();
    if (paramSym) setAlertSymbol(paramSym);
  }, [searchParams]);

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

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setRuleFeedback(null);
    const needsNum = NEEDS_THRESHOLD.has(alertType);
    const parsedNum = Number.parseFloat(thresholdInput);
    if (needsNum && (!Number.isFinite(parsedNum) || parsedNum <= 0)) {
      setRuleFeedback('Enter a valid positive threshold value.');
      return;
    }

    const channels: AlertChannel[] = ['in_app'];
    if (enablePushChannel) {
      channels.push(isNativeAndroid() ? 'fcm' : 'web_push');
    }

    setCreatingRule(true);
    try {
      await createRule({
        symbol: alertSymbol,
        type: alertType,
        threshold: needsNum ? parsedNum : null,
        channels,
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

  return (
    <div className="space-y-6 animate-enter">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-primary sm:text-xl">
            Watchlist &amp; Alerts
          </h1>
          <p className="text-xs text-secondary">
            Drag to prioritize watched equities · Real-time price, breaking news,
            insider &amp; congressional alert rules
          </p>
        </div>

        {/* Web Push / FCM Status Control */}
        <div className="flex items-center gap-2">
          <span className="rounded border border-subtle bg-surface px-2.5 py-1.5 font-mono text-xs text-secondary">
            Push:{' '}
            <strong className="uppercase text-primary">{pushStatus}</strong>
          </span>
          {pushStatus !== 'granted' && pushStatus !== 'unsupported' && (
            <button
              type="button"
              onClick={() => void enablePushNotifications()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded bg-accent px-3 text-xs font-semibold text-accent-fg hover:bg-accent-hover lg:min-h-[40px]"
            >
              <BellRing className="h-3.5 w-3.5" aria-hidden="true" />
              Enable Push Alerts
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Watchlist Panel */}
        <section
          aria-label="Drag and drop watchlist"
          className="theme-surface overflow-hidden xl:col-span-7"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-subtle px-4 py-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
              Pinned Equities ({items.length})
            </h2>

            {availableToAdd.length > 0 && (
              <div className="flex items-center gap-2">
                <select
                  value={addTickerChoice}
                  onChange={(e) => setAddTickerChoice(e.target.value)}
                  aria-label="Select ticker to add to watchlist"
                  className="h-10 max-w-[210px] self-center rounded border border-strong bg-input px-2.5 py-0 font-mono text-xs leading-normal text-primary focus:border-accent focus:outline-none sm:max-w-[260px] md:h-9"
                >
                  {availableToAdd.map((t) => (
                    <option key={t.symbol} value={t.symbol}>
                      {t.symbol} — {t.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => addSymbol(addTickerChoice)}
                  className="inline-flex h-10 shrink-0 items-center gap-1 rounded bg-accent px-3 text-xs font-semibold text-accent-fg hover:bg-accent-hover md:h-9"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Add
                </button>
              </div>
            )}
          </div>

          {items.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-muted">
              Your watchlist is empty. Select a ticker above to begin tracking.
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
                    />
                  ))}
                </div>
              </SortableContext>
            </DndContext>
          )}
        </section>

        {/* Alert Rule Creator & History */}
        <div className="space-y-5 xl:col-span-5">
          {/* Create Alert Form */}
          <section className="theme-surface p-4">
            <div className="mb-3 flex items-center gap-2">
              <Bell className="h-4 w-4 text-accent" aria-hidden="true" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
                Create Alert Rule
              </h2>
            </div>

            <form onSubmit={handleCreateRule} className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
                    className="h-10 w-full self-center rounded border border-strong bg-input px-3 py-0 font-mono text-xs leading-normal text-primary focus:border-accent focus:outline-none md:h-9"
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
                    className="h-10 w-full self-center rounded border border-strong bg-input px-3 py-0 text-xs leading-normal text-primary focus:border-accent focus:outline-none md:h-9"
                  >
                    {(Object.keys(RULE_TYPE_LABELS) as AlertRuleType[]).map(
                      (key) => (
                        <option key={key} value={key}>
                          {RULE_TYPE_LABELS[key]}
                        </option>
                      ),
                    )}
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
                    className="h-11 w-full rounded-md border border-subtle bg-input px-3 font-mono text-sm tabular-nums text-primary focus:border-accent focus:outline-none"
                  />
                </div>
              )}

              <label className="flex min-h-[36px] cursor-pointer items-center gap-2 text-xs text-secondary">
                <input
                  type="checkbox"
                  checked={enablePushChannel}
                  onChange={(e) => setEnablePushChannel(e.target.checked)}
                  className="h-4 w-4 rounded border-subtle accent-accent"
                />
                <span>Send Web Push / Android FCM notification</span>
              </label>

              {ruleFeedback && (
                <p className="text-xs font-medium text-accent">
                  {ruleFeedback}
                </p>
              )}

              <button
                type="submit"
                disabled={creatingRule}
                className="inline-flex min-h-[44px] w-full items-center justify-center rounded bg-accent px-4 text-xs font-semibold text-accent-fg transition-colors hover:bg-accent-hover disabled:opacity-60"
              >
                {creatingRule ? 'Saving Rule…' : 'Create Alert Rule'}
              </button>
            </form>
          </section>

          {/* Active Rules */}
          <section className="theme-surface p-4">
            <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-secondary">
              Active Rules ({rules.length})
            </h2>
            {rules.length === 0 ? (
              <p className="text-xs text-muted">No alert rules configured.</p>
            ) : (
              <div className="space-y-2">
                {rules.map((rule) => (
                  <div
                    key={rule.id}
                    className="flex items-center justify-between gap-3 rounded border border-subtle bg-elevated px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-primary">
                          {rule.symbol}
                        </span>
                        <span className="text-secondary">
                          {RULE_TYPE_LABELS[rule.type]}
                        </span>
                      </div>
                      {rule.threshold !== null &&
                        rule.threshold !== undefined && (
                          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-muted">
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
                      className="inline-flex h-12 w-12 items-center justify-center rounded-md text-muted hover:bg-loss-soft hover:text-loss-text lg:h-10 lg:w-10"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Triggered Alert History */}
          <section className="theme-surface p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
                Triggered Alert History
              </h2>
              {unreadCount > 0 && (
                <span className="rounded-sm bg-loss-soft px-2 py-0.5 font-mono text-[11px] font-semibold text-loss-text">
                  {unreadCount} unread
                </span>
              )}
            </div>

            {events.length === 0 ? (
              <p className="text-xs text-muted">
                No alerts triggered yet. Rules evaluate automatically on live
                market ticks, breaking news, and filings.
              </p>
            ) : (
              <div className="max-h-80 space-y-2 overflow-y-auto">
                {events.map((evt) => (
                  <div
                    key={evt.id}
                    className={`rounded border p-3 text-xs ${
                      evt.read
                        ? 'border-subtle bg-elevated'
                        : 'border-accent/40 bg-accent-soft'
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
                        <p className="mt-1 text-secondary">{evt.message}</p>
                        <div className="mt-1 font-mono text-[10px] text-muted">
                          {formatRelativeSeconds(evt.triggeredAt)}
                        </div>
                      </div>
                      {!evt.read && (
                        <button
                          type="button"
                          onClick={() => void markAsRead(evt.id)}
                          aria-label="Mark alert as read"
                          className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-md border border-subtle bg-surface text-accent hover:bg-hover lg:h-9 lg:w-9"
                        >
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};

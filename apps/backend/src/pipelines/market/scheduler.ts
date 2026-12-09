import {
  getEasternTimeParts,
  getMarketStatus,
  type MarketSession,
} from '@meridian/shared';
import type {
  CalendarService,
  MarketService,
  NewsService,
  OwnerStateService,
  SmartMoneyService,
  StorageAdapter,
} from '../../types/container.js';

export interface SchedulerFeedTrackerLike {
  recordSuccess(name: string): void;
  recordError(name: string, err: unknown): void;
}

export interface SchedulerOptions {
  marketService: MarketService;
  storage?: StorageAdapter;
  ownerState?: OwnerStateService;
  calendarService?: CalendarService;
  newsService?: NewsService;
  smartMoneyService?: SmartMoneyService;
  feedTracker?: SchedulerFeedTrackerLike;
  /** Optional override for test suites */
  quoteIntervalMs?: number;
  newsIntervalMs?: number;
  smartMoneyIntervalMs?: number;
}

export interface MarketSchedulerHandle {
  stop(): void;
  getCurrentRegime(): MarketSession;
}

/**
 * Adaptive 3-Regime Market-Hours & Thermal-Safe Scheduler (Section 3.3).
 *
 * Regime 1 — Active Market Hours (Mon-Fri 09:30-16:00 ET, `session === 'open'`):
 *   • Tracked Universe Quotes + Macro: every 35s (with jitter)
 *   • Breaking News & SEC 8-K Atom: every 40s (conditional GET)
 *   • USD/CAD FX & SEC Form 4: every 15m
 *
 * Regime 2 — Pre / After-Hours (04:00-09:30 & 16:00-20:00 ET, `session === 'pre' | 'after'`):
 *   • Tracked Universe Quotes + Macro: every 2.5m (150s)
 *   • Breaking News: every 60s
 *   • USD/CAD FX & SEC Form 4: every 30m
 *
 * Regime 3 — Overnight & Weekends (`session === 'closed'`):
 *   • Equity Quotes: PAUSED (uses last real close — saves 100% of overnight Yahoo equity polls)
 *   • Breaking News: every 3m (180s — executive/geopolitical/tariff news breaks 24/7!)
 *   • USD/CAD FX: every 4h
 *   • SEC Form 4: every 6h
 *   • Nightly SQLite Maintenance & Hot Backup (`VACUUM INTO`): 03:15 AM ET
 */
export function startMarketScheduler(
  options: SchedulerOptions,
): MarketSchedulerHandle {
  let stopped = false;
  let quoteBusy = false;
  let newsBusy = false;
  let smartMoneyBusy = false;
  let maintenanceBusy = false;

  let lastQuoteTickMs = 0;
  let lastFxTickMs = 0;
  let lastNewsTickMs = 0;
  let lastSmartMoneyTickMs = 0;
  let lastCalendarSyncDate = '';
  let lastMaintenanceDateEt = '';

  function getRegimeIntervals(session: MarketSession): {
    quoteMs: number | null;
    fxMs: number;
    newsMs: number;
    smartMoneyMs: number;
  } {
    if (options.quoteIntervalMs || options.newsIntervalMs || options.smartMoneyIntervalMs) {
      return {
        quoteMs: options.quoteIntervalMs ?? 35_000,
        fxMs: options.quoteIntervalMs ?? 15 * 60_000,
        newsMs: options.newsIntervalMs ?? 40_000,
        smartMoneyMs: options.smartMoneyIntervalMs ?? 15 * 60_000,
      };
    }

    switch (session) {
      case 'open':
        return {
          quoteMs: 35_000 + Math.floor(Math.random() * 5_000),
          fxMs: 15 * 60_000,
          newsMs: 40_000,
          smartMoneyMs: 15 * 60_000,
        };
      case 'pre':
      case 'after':
        return {
          quoteMs: 150_000,
          fxMs: 30 * 60_000,
          newsMs: 60_000,
          smartMoneyMs: 30 * 60_000,
        };
      case 'closed':
      default:
        return {
          quoteMs: null, // Paused overnight & weekends
          fxMs: 4 * 3_600_000,
          newsMs: 180_000,
          smartMoneyMs: 6 * 3_600_000,
        };
    }
  }

  const runQuoteAndMacroTick = async (): Promise<void> => {
    if (quoteBusy || stopped) return;
    quoteBusy = true;
    try {
      try {
        const quotes = await options.marketService.refreshLiveQuotes();
        if (quotes.length > 0) {
          options.feedTracker?.recordSuccess('quotes');
        }
      } catch (err) {
        options.feedTracker?.recordError('quotes', err);
        console.warn('[scheduler] market quote tick error:', err);
      }

      try {
        const macro = await options.marketService.refreshMacroQuotes();
        if (macro.length > 0) {
          options.feedTracker?.recordSuccess('macro');
        }
      } catch (err) {
        options.feedTracker?.recordError('macro', err);
        console.warn('[scheduler] macro quote tick error:', err);
      }

      if (options.ownerState) {
        try {
          await options.ownerState.evaluateAlerts();
        } catch (err) {
          console.warn('[scheduler] alert evaluation error:', err);
        }
      }
    } finally {
      quoteBusy = false;
    }
  };

  const runFxTick = async (): Promise<void> => {
    if (stopped) return;
    try {
      const fx = await options.marketService.refreshFxRate();
      if (fx.provenance !== 'unavailable' && fx.rate != null) {
        options.feedTracker?.recordSuccess('fx');
      } else {
        options.feedTracker?.recordError('fx', new Error('FX rate unavailable'));
      }
    } catch (err) {
      options.feedTracker?.recordError('fx', err);
      console.warn('[scheduler] fx tick error:', err);
    }
  };

  const runNewsTick = async (): Promise<void> => {
    if (!options.newsService || newsBusy || stopped) return;
    newsBusy = true;
    try {
      await options.newsService.pollNewsSources();
      options.feedTracker?.recordSuccess('news');
      if (options.ownerState) {
        await options.ownerState.evaluateAlerts();
      }
    } catch (err) {
      options.feedTracker?.recordError('news', err);
      console.warn('[scheduler] news tick error:', err);
    } finally {
      newsBusy = false;
    }
  };

  const runSmartMoneyTick = async (): Promise<void> => {
    if (!options.smartMoneyService || smartMoneyBusy || stopped) return;
    smartMoneyBusy = true;
    try {
      await options.smartMoneyService.refreshSmartMoney();
      options.feedTracker?.recordSuccess('sec_edgar');
      if (options.ownerState) {
        await options.ownerState.evaluateAlerts();
      }
    } catch (err) {
      options.feedTracker?.recordError('sec_edgar', err);
      console.warn('[scheduler] smart-money tick error:', err);
    } finally {
      smartMoneyBusy = false;
    }
  };

  const runNightlyMaintenanceCheck = async (now: Date): Promise<void> => {
    if (!options.storage || maintenanceBusy || stopped) return;
    const et = getEasternTimeParts(now);
    const dateEt = `${et.year}-${String(et.month).padStart(2, '0')}-${String(et.day).padStart(2, '0')}`;

    // Daily calendar sync once per ET day
    if (options.calendarService && lastCalendarSyncDate !== dateEt) {
      lastCalendarSyncDate = dateEt;
      void options.calendarService.syncEarningsCalendar().catch(() => undefined);
    }

    // Nightly SQLite WAL checkpoint, retention prune & hot backup at 03:15 AM ET
    if (
      et.hour === 3 &&
      et.minute >= 15 &&
      et.minute <= 25 &&
      lastMaintenanceDateEt !== dateEt
    ) {
      maintenanceBusy = true;
      lastMaintenanceDateEt = dateEt;
      try {
        await options.storage.runNightlyMaintenance();
      } catch (err) {
        console.warn('[scheduler] nightly maintenance error:', err);
      } finally {
        maintenanceBusy = false;
      }
    }
  };

  const heartbeatIntervalMs = Math.min(
    10_000,
    options.quoteIntervalMs ?? 10_000,
    options.newsIntervalMs ?? 10_000,
  );

  const supervisorTimer = setInterval(() => {
    if (stopped) return;
    const now = new Date();
    const nowMs = now.getTime();
    const status = getMarketStatus(now);
    const intervals = getRegimeIntervals(status.session);

    if (nowMs - lastFxTickMs >= intervals.fxMs) {
      lastFxTickMs = nowMs;
      void runFxTick();
    }

    if (
      intervals.quoteMs !== null &&
      nowMs - lastQuoteTickMs >= intervals.quoteMs
    ) {
      lastQuoteTickMs = nowMs;
      void runQuoteAndMacroTick();
    }

    if (nowMs - lastNewsTickMs >= intervals.newsMs) {
      lastNewsTickMs = nowMs;
      void runNewsTick();
    }

    if (nowMs - lastSmartMoneyTickMs >= intervals.smartMoneyMs) {
      lastSmartMoneyTickMs = nowMs;
      void runSmartMoneyTick();
    }

    void runNightlyMaintenanceCheck(now);
  }, heartbeatIntervalMs);

  supervisorTimer.unref();

  return {
    stop(): void {
      stopped = true;
      clearInterval(supervisorTimer);
    },
    getCurrentRegime(): MarketSession {
      return getMarketStatus().session;
    },
  };
}

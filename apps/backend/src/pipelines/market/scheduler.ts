import type {
  MarketService,
  NewsService,
  SmartMoneyService,
  UserService,
} from '../../types/container.js';

export interface SchedulerOptions {
  marketService: MarketService;
  newsService?: NewsService;
  smartMoneyService?: SmartMoneyService;
  userService?: UserService;
  quoteIntervalMs?: number;
  newsIntervalMs?: number;
  smartMoneyIntervalMs?: number;
}

export interface MarketSchedulerHandle {
  stop(): void;
}

export function startMarketScheduler(
  options: SchedulerOptions,
): MarketSchedulerHandle {
  const quoteIntervalMs = options.quoteIntervalMs ?? 60_000;
  const newsIntervalMs = options.newsIntervalMs ?? 60_000;
  const smartMoneyIntervalMs = options.smartMoneyIntervalMs ?? 15 * 60_000;

  let quoteBusy = false;
  let newsBusy = false;
  let smartMoneyBusy = false;

  const runMarketTick = async (): Promise<void> => {
    if (quoteBusy) return;
    quoteBusy = true;
    try {
      await options.marketService.refreshFxRate();
      await options.marketService.refreshLiveQuotes();
      if (options.userService) {
        await options.userService.evaluateAlerts();
      }
    } catch (err) {
      console.warn('[scheduler] market tick error:', err);
    } finally {
      quoteBusy = false;
    }
  };

  const runNewsTick = async (): Promise<void> => {
    if (!options.newsService || newsBusy) return;
    newsBusy = true;
    try {
      await options.newsService.pollNewsSources();
      if (options.userService) {
        await options.userService.evaluateAlerts();
      }
    } catch (err) {
      console.warn('[scheduler] news tick error:', err);
    } finally {
      newsBusy = false;
    }
  };

  const runSmartMoneyTick = async (): Promise<void> => {
    if (!options.smartMoneyService || smartMoneyBusy) return;
    smartMoneyBusy = true;
    try {
      await options.smartMoneyService.refreshSmartMoney();
      if (options.userService) {
        await options.userService.evaluateAlerts();
      }
    } catch (err) {
      console.warn('[scheduler] smart-money tick error:', err);
    } finally {
      smartMoneyBusy = false;
    }
  };

  const timers: NodeJS.Timeout[] = [];

  const marketTimer = setInterval(() => {
    void runMarketTick();
  }, quoteIntervalMs);
  marketTimer.unref();
  timers.push(marketTimer);

  if (options.newsService) {
    const newsTimer = setInterval(() => {
      void runNewsTick();
    }, newsIntervalMs);
    newsTimer.unref();
    timers.push(newsTimer);
  }

  if (options.smartMoneyService) {
    const smTimer = setInterval(() => {
      void runSmartMoneyTick();
    }, smartMoneyIntervalMs);
    smTimer.unref();
    timers.push(smTimer);
  }

  return {
    stop(): void {
      for (const t of timers) {
        clearInterval(t);
      }
      timers.length = 0;
    },
  };
}

import type { MarketSession, MarketStatusInfo } from '../types/market.js';

export interface EasternTimeParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number; // 0-59
  second: number; // 0-59
  weekday: number; // 0 = Sunday .. 6 = Saturday
}

const ET_TIMEZONE = 'America/New_York';

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const etFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: ET_TIMEZONE,
  weekday: 'short',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/**
 * Extract calendar & wall-clock components in America/New_York timezone.
 */
export function getEasternTimeParts(date: Date): EasternTimeParts {
  const parts = etFormatter.formatToParts(date);
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let second = 0;
  let weekday = 0;

  for (const part of parts) {
    switch (part.type) {
      case 'year':
        year = Number(part.value);
        break;
      case 'month':
        month = Number(part.value);
        break;
      case 'day':
        day = Number(part.value);
        break;
      case 'hour':
        hour = Number(part.value) % 24;
        break;
      case 'minute':
        minute = Number(part.value);
        break;
      case 'second':
        second = Number(part.value);
        break;
      case 'weekday':
        weekday = WEEKDAY_MAP[part.value] ?? 0;
        break;
      default:
        break;
    }
  }

  return { year, month, day, hour, minute, second, weekday };
}

/**
 * Convert an America/New_York wall-clock date & time into an exact UTC Date instance.
 */
export function easternWallClockToDate(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second = 0,
): Date {
  // Initial estimate using EST (UTC-5)
  let utcMs = Date.UTC(year, month - 1, day, hour + 5, minute, second);
  const targetWallMs = Date.UTC(year, month - 1, day, hour, minute, second);

  for (let i = 0; i < 3; i++) {
    const actual = getEasternTimeParts(new Date(utcMs));
    const actualWallMs = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      actual.second,
    );
    const diff = targetWallMs - actualWallMs;
    if (diff === 0) {
      break;
    }
    utcMs += diff;
  }

  return new Date(utcMs);
}

/**
 * Compute Gregorian Easter Sunday (month 1-12, day 1-31) for a given year.
 */
function getEasterSunday(year: number): { month: number; day: number } {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { month, day };
}

function getWeekday(year: number, month: number, day: number): number {
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

function getNthWeekdayOfMonth(
  year: number,
  month: number,
  targetWeekday: number,
  nth: number,
): number {
  const firstDow = getWeekday(year, month, 1);
  const offset = (targetWeekday - firstDow + 7) % 7;
  return 1 + offset + (nth - 1) * 7;
}

function getLastWeekdayOfMonth(
  year: number,
  month: number,
  targetWeekday: number,
): number {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const lastDow = getWeekday(year, month, lastDay);
  const backOffset = (lastDow - targetWeekday + 7) % 7;
  return lastDay - backOffset;
}

/**
 * Return the official NYSE/NASDAQ market holiday name for a calendar date (ET),
 * or null if the date is not a holiday.
 */
export function getUsMarketHolidayName(
  year: number,
  month: number,
  day: number,
): string | null {
  // 1. New Year's Day (Jan 1; observed Mon Jan 2 if Sun; per NYSE Rule 7.2 not observed on Dec 31)
  const jan1Dow = getWeekday(year, 1, 1);
  if (month === 1 && day === 1 && jan1Dow >= 1 && jan1Dow <= 5) {
    return "New Year's Day";
  }
  if (month === 1 && day === 2 && jan1Dow === 0) {
    return "New Year's Day (Observed)";
  }

  // 2. Martin Luther King Jr. Day (3rd Monday in Jan)
  if (month === 1 && day === getNthWeekdayOfMonth(year, 1, 1, 3)) {
    return 'Martin Luther King Jr. Day';
  }

  // 3. Presidents' Day / Washington's Birthday (3rd Monday in Feb)
  if (month === 2 && day === getNthWeekdayOfMonth(year, 2, 1, 3)) {
    return "Presidents' Day";
  }

  // 4. Good Friday (2 days before Easter Sunday)
  const easter = getEasterSunday(year);
  const goodFridayDate = new Date(
    Date.UTC(year, easter.month - 1, easter.day - 2),
  );
  if (
    month === goodFridayDate.getUTCMonth() + 1 &&
    day === goodFridayDate.getUTCDate()
  ) {
    return 'Good Friday';
  }

  // 5. Memorial Day (last Monday in May)
  if (month === 5 && day === getLastWeekdayOfMonth(year, 5, 1)) {
    return 'Memorial Day';
  }

  // 6. Juneteenth National Independence Day (June 19 from 2022+; Sat->Fri, Sun->Mon)
  if (year >= 2022) {
    const june19Dow = getWeekday(year, 6, 19);
    if (
      (month === 6 && day === 19 && june19Dow >= 1 && june19Dow <= 5) ||
      (month === 6 && day === 18 && june19Dow === 6) ||
      (month === 6 && day === 20 && june19Dow === 0)
    ) {
      return 'Juneteenth National Independence Day';
    }
  }

  // 7. Independence Day (July 4; Sat->Fri July 3, Sun->Mon July 5)
  const july4Dow = getWeekday(year, 7, 4);
  if (
    (month === 7 && day === 4 && july4Dow >= 1 && july4Dow <= 5) ||
    (month === 7 && day === 3 && july4Dow === 6) ||
    (month === 7 && day === 5 && july4Dow === 0)
  ) {
    return 'Independence Day';
  }

  // 8. Labor Day (1st Monday in September)
  if (month === 9 && day === getNthWeekdayOfMonth(year, 9, 1, 1)) {
    return 'Labor Day';
  }

  // 9. Thanksgiving Day (4th Thursday in November)
  if (month === 11 && day === getNthWeekdayOfMonth(year, 11, 4, 4)) {
    return 'Thanksgiving Day';
  }

  // 10. Christmas Day (Dec 25; Sat->Fri Dec 24, Sun->Mon Dec 26)
  const dec25Dow = getWeekday(year, 12, 25);
  if (
    (month === 12 && day === 25 && dec25Dow >= 1 && dec25Dow <= 5) ||
    (month === 12 && day === 24 && dec25Dow === 6) ||
    (month === 12 && day === 26 && dec25Dow === 0)
  ) {
    return 'Christmas Day';
  }

  return null;
}

/**
 * Returns true if the given ET calendar date is a NYSE/NASDAQ trading day
 * (Monday-Friday and not a U.S. market holiday).
 */
export function isTradingDay(year: number, month: number, day: number): boolean {
  const dow = getWeekday(year, month, day);
  if (dow === 0 || dow === 6) {
    return false;
  }
  return getUsMarketHolidayName(year, month, day) === null;
}

function addCalendarDays(
  year: number,
  month: number,
  day: number,
  deltaDays: number,
): { year: number; month: number; day: number } {
  const d = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
}

function findNextTradingDay(
  startYear: number,
  startMonth: number,
  startDay: number,
): { year: number; month: number; day: number } {
  for (let offset = 1; offset <= 14; offset++) {
    const candidate = addCalendarDays(startYear, startMonth, startDay, offset);
    if (isTradingDay(candidate.year, candidate.month, candidate.day)) {
      return candidate;
    }
  }
  return addCalendarDays(startYear, startMonth, startDay, 1);
}

const SESSION_LABELS: Record<MarketSession, string> = {
  pre: 'Pre-Market',
  open: 'Market Open',
  after: 'After-Hours',
  closed: 'Closed',
};

/**
 * Calculate live NYSE/NASDAQ market session status, next transition timestamp (ISO),
 * and countdown in seconds using America/New_York rules.
 */
export function getMarketStatus(now: Date = new Date()): MarketStatusInfo {
  const et = getEasternTimeParts(now);
  const holidayName = getUsMarketHolidayName(et.year, et.month, et.day);
  const tradingToday = isTradingDay(et.year, et.month, et.day);
  const minutesSinceMidnight = et.hour * 60 + et.minute;

  let session: MarketSession = 'closed';
  let nextTransitionDate: Date;
  let nextTransitionLabel = 'Pre-market opens in';

  if (tradingToday) {
    if (minutesSinceMidnight < 4 * 60) {
      session = 'closed';
      nextTransitionDate = easternWallClockToDate(
        et.year,
        et.month,
        et.day,
        4,
        0,
        0,
      );
      nextTransitionLabel = 'Pre-market opens in';
    } else if (minutesSinceMidnight < 9 * 60 + 30) {
      session = 'pre';
      nextTransitionDate = easternWallClockToDate(
        et.year,
        et.month,
        et.day,
        9,
        30,
        0,
      );
      nextTransitionLabel = 'Market opens in';
    } else if (minutesSinceMidnight < 16 * 60) {
      session = 'open';
      nextTransitionDate = easternWallClockToDate(
        et.year,
        et.month,
        et.day,
        16,
        0,
        0,
      );
      nextTransitionLabel = 'Market closes in';
    } else if (minutesSinceMidnight < 20 * 60) {
      session = 'after';
      nextTransitionDate = easternWallClockToDate(
        et.year,
        et.month,
        et.day,
        20,
        0,
        0,
      );
      nextTransitionLabel = 'After-hours ends in';
    } else {
      session = 'closed';
      const nextDay = findNextTradingDay(et.year, et.month, et.day);
      nextTransitionDate = easternWallClockToDate(
        nextDay.year,
        nextDay.month,
        nextDay.day,
        4,
        0,
        0,
      );
      nextTransitionLabel = 'Pre-market opens in';
    }
  } else {
    session = 'closed';
    const nextDay = findNextTradingDay(et.year, et.month, et.day);
    nextTransitionDate = easternWallClockToDate(
      nextDay.year,
      nextDay.month,
      nextDay.day,
      4,
      0,
      0,
    );
    nextTransitionLabel = 'Pre-market opens in';
  }

  const countdownSec = Math.max(
    0,
    Math.round((nextTransitionDate.getTime() - now.getTime()) / 1000),
  );

  return {
    session,
    label: SESSION_LABELS[session],
    timezone: ET_TIMEZONE,
    nowIso: now.toISOString(),
    nextTransitionIso: nextTransitionDate.toISOString(),
    nextTransitionLabel,
    countdownSec,
    isTradingDay: tradingToday,
    holidayName,
  };
}

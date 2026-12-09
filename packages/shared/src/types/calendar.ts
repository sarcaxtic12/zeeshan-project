import type { DataProvenance } from './market.js';

export type CalendarEventKind =
  | 'earnings'
  | 'fomc'
  | 'cpi'
  | 'jobs'
  | 'boc_rate'
  | 'gdp';

export type CalendarImportance = 'CRITICAL' | 'HIGH' | 'MEDIUM';

export type CalendarSource =
  | 'yahoo'
  | 'static_fed_schedule'
  | 'static_bls_schedule'
  | 'static_boc_schedule';

export interface CalendarEvent {
  id: string;
  kind: CalendarEventKind;
  symbol: string | null;
  title: string;
  eventDate: string; // YYYY-MM-DD
  eventTimeEt: string | null; // e.g., 'AMC' | 'BMO' | '14:00 ET' | '08:30 ET' | '09:45 ET'
  importance: CalendarImportance;
  source: CalendarSource;
  daysUntil?: number;
  updatedAt: string;
}

export interface CalendarResponse {
  events: CalendarEvent[];
  provenance: DataProvenance;
  asOf: string;
  updatedAt: string;
}

export interface EarningsCalendarItem {
  symbol: string;
  name: string;
  sector: string;
  reportDate: string;
  fiscalQuarter?: string;
  timing?: 'BMO' | 'AMC' | 'TBA' | null;
  epsEstimate?: number | null;
  revenueEstimateBillions?: number | null;
  priceUsd?: number;
  changePct?: number;
}

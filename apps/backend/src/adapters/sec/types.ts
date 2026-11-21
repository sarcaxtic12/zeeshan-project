import type {
  FundProfile,
  InsiderTrade,
  InstitutionalHolding,
  Sec8kFilingEvent,
} from '@meridian/shared';

export interface Sec8kItemDefinition {
  code: string;
  label: string;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM';
}

export interface SmartMoneySnapshot {
  funds: FundProfile[];
  institutional: InstitutionalHolding[];
  insiders: InsiderTrade[];
  sec8k: Sec8kFilingEvent[];
  lagNotice: string;
  sources: {
    edgarLiveCount: number;
    sec8kLiveCount: number;
    usedFallback: false;
  };
}

export interface SmartMoneyOrchestrator {
  loadSnapshot(trackedSymbols?: readonly string[]): Promise<SmartMoneySnapshot>;
  fetchTickerLive(symbol: string): Promise<{
    institutional: InstitutionalHolding[];
    insiders: InsiderTrade[];
    sec8k: Sec8kFilingEvent[];
  }>;
  fetchFund13FLive(fundIdOrProfile: string | FundProfile): Promise<InstitutionalHolding[]>;
  fetchRecent8kLive(trackedSymbols?: readonly string[]): Promise<Sec8kFilingEvent[]>;
}

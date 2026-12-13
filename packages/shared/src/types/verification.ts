export type SourceTier =
  | 'PRIMARY_REGULATORY'
  | 'ISSUER_WIRE'
  | 'EDITORIAL_T1'
  | 'EDITORIAL_T2'
  | 'SECONDARY_TRADE'
  | 'UNVERIFIED_SOCIAL';

export type VerificationTier =
  | 'confirmed'
  | 'corroborated'
  | 'single_source'
  | 'unverified_disputed';

export type MarketSessionState =
  | 'RTH'
  | 'PRE_MARKET'
  | 'AFTER_HOURS'
  | 'OVERNIGHT_23_5'
  | 'CLOSED';

export type TimingState =
  | 'HALTED_PENDING_NEWS'
  | 'MARKET_CLOSED_PENDING_OPEN'
  | 'UNVERIFIED_RUMOR_OVERREACTION'
  | 'EARLY_UNPRICED'
  | 'ACTIVELY_REACTING'
  | 'LIKELY_PRICED_IN'
  | 'NO_MATERIAL_REACTION_OR_PRICED_PRIOR';

export type ExtractionStatus =
  | 'FULL_TEXT'
  | 'PAYWALL_STUB'
  | 'RSS_ONLY'
  | 'BLOCKED_ROBOTS'
  | 'FETCH_ERROR';

export interface VerificationAuditContribution {
  articleId: string;
  sourceName: string;
  domain: string;
  tier: SourceTier;
  alpha: number;
  baseWeight: number;
  rankDecay: number;
  pointsAdded: number;
  independenceNote:
    | 'INDEPENDENT_FULLTEXT'
    | 'PAYWALL_STUB_FIRST'
    | 'PAYWALL_STUB_FOLLOWUP'
    | 'SECONDARY_ATTRIBUTION'
    | 'CIRCULAR_OR_RUMOR_ECHO'
    | 'SYNDICATION_COLLAPSED';
}

export interface VerificationAuditJson {
  rawScore: number;
  finalScore: number;
  roundedScore: number;
  tier: VerificationTier;
  basePoints: 1.0;
  regulatoryPoints: number;
  wirePoints: number;
  independentEditorialPoints: number;
  secondaryPoints: number;
  penalties: {
    circularLoop: number;
    anonymousOnly: number;
    promoOrLawfirmWire: number;
  };
  appliedCaps: string[];
  paywallLimited: boolean;
  independentCount: number;
  syndicationCollapsedCount: number;
  contributions: VerificationAuditContribution[];
}

export interface ClusterSourceChip {
  sourceId: string;
  articleId: string;
  sourceName: string;
  domain: string;
  tier: SourceTier;
  url: string;
  publishedAt: string;
  extractionStatus: ExtractionStatus;
  verbatimPassage: string | null;
}

export interface ExposureImpactCard {
  symbol: string;
  hopCount: 0 | 1 | 2;
  exposureScore: number;
  pathLabels: string[];
  mechanismSummary: string;
  marketSession: MarketSessionState;
  timingState: TimingState;
  priceNative: number | null;
  priceCurrency: 'USD' | 'CAD' | null;
  priceCad: number | null;
  deltaSinceWirePct: number | null;
  intradayZScore: number | null;
  relativeVolume: number | null;
  quoteLagSec: number | null;
  quoteDelayWarning: boolean;
  peadWatch: boolean;
}

export interface VerifiedStoryCluster {
  clusterId: string;
  headline: string;
  verificationTier: VerificationTier;
  verificationScore: number;
  roundedScore: number;
  paywallLimited: boolean;
  firstSeenAt: string;
  lastSeenAt: string;
  wireAnchorAt: string | null;
  sources: ClusterSourceChip[];
  audit: VerificationAuditJson;
  confirmedFacts: Array<{
    statement: string;
    sourceIds: string[];
  }>;
  unverifiedOrSpeculativeClaims: Array<{
    statement: string;
    sourceIds: string[];
    forceDemotedReason?: string | null;
  }>;
  calmActionFraming: string;
  impacts: ExposureImpactCard[];
  aiDisclosure: 'ai_synthesized' | 'deterministic_extractive';
  // NOTE: Intentionally omits synthesisModel / raw LLM telemetry from user-facing contract
}

export interface VerifyCheckRequest {
  input: string;
  title?: string;
}

export interface VerifyCheckResponse {
  mode: 'url_inspected' | 'claim_matched' | 'uncorroborated_claim';
  matchedCluster: VerifiedStoryCluster | null;
  inspectedUrl?: {
    canonicalUrl: string;
    domain: string;
    sourceTier: SourceTier;
    extractionStatus: ExtractionStatus;
    title: string | null;
    excerpt: string | null;
    robotsAllowed: boolean;
    ssrfBlockedReason?: string | null;
  };
  verificationTier: VerificationTier;
  verificationScore: number;
  roundedScore: number;
  audit: VerificationAuditJson;
  relatedSources: ClusterSourceChip[];
  impacts: ExposureImpactCard[];
  checkedAt: string;
}

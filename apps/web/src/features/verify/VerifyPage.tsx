import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ExternalLink,
  Globe,
  HelpCircle,
  SearchCheck,
  Share2,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type {
  ExposureImpactCard,
  ExtractionStatus,
  MarketSessionState,
  SourceTier,
  TimingState,
  VerifyCheckResponse,
} from '@meridian/shared';
import { SourceChipsRow } from '../../components/feed/SourceChipsRow';
import { VerificationBadge } from '../../components/feed/VerificationBadge';
import {
  AppPillButton,
  AppStatusBadge,
  EmptyState,
  FlatDataCard,
  InlineError,
  SurfaceTile,
  cn,
  showSnackbar,
  uxDensityStack,
  uxFocusRing,
  uxMotion,
  uxRadius,
} from '../../design-system';
import { verifyCheck } from '../../lib/api';
import { formatLocalTimeShort, safeExternalHref } from '../../lib/format';
import { shareContent } from '../../lib/share';
import { stockDetailPath } from '../../routes';

const URL_IN_TEXT_RE = /https?:\/\/[^\s<>()]+/i;

const MODE_LABELS: Record<VerifyCheckResponse['mode'], string> = {
  url_inspected: 'URL Inspected',
  claim_matched: 'Matched Active Story',
  uncorroborated_claim: 'Uncorroborated Claim',
};

const SOURCE_TIER_LABELS: Record<SourceTier, string> = {
  PRIMARY_REGULATORY: 'Primary Regulatory',
  ISSUER_WIRE: 'Issuer Wire',
  EDITORIAL_T1: 'Tier 1 Editorial',
  EDITORIAL_T2: 'Tier 2 Editorial',
  SECONDARY_TRADE: 'Secondary Trade',
  UNVERIFIED_SOCIAL: 'Unverified Social',
};

const EXTRACTION_LABELS: Record<ExtractionStatus, string> = {
  FULL_TEXT: 'Full Text Extracted',
  PAYWALL_STUB: 'Paywall Stub',
  RSS_ONLY: 'RSS Metadata Only',
  BLOCKED_ROBOTS: 'Blocked by robots.txt',
  FETCH_ERROR: 'Fetch Unavailable',
};

const TIMING_LABELS: Record<TimingState, string> = {
  HALTED_PENDING_NEWS: 'Halted Pending News',
  MARKET_CLOSED_PENDING_OPEN: 'Market Closed · Pending Open',
  UNVERIFIED_RUMOR_OVERREACTION: 'Unverified Rumor Volatility',
  EARLY_UNPRICED: 'Early · Potentially Unpriced',
  ACTIVELY_REACTING: 'Actively Reacting',
  LIKELY_PRICED_IN: 'Likely Priced In',
  NO_MATERIAL_REACTION_OR_PRICED_PRIOR: 'Muted / Priced Prior',
};

const SESSION_LABELS: Record<MarketSessionState, string> = {
  RTH: 'Regular Hours',
  PRE_MARKET: 'Pre-Market',
  AFTER_HOURS: 'After Hours',
  OVERNIGHT_23_5: 'Overnight',
  CLOSED: 'Market Closed',
};

function formatSignedPoints(value: number): string {
  if (value === 0) return '0.0';
  return value > 0 ? `+${value.toFixed(1)}` : value.toFixed(1);
}

function formatSignedPct(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
}

function formatPrice(
  priceNative: number | null,
  currency: 'USD' | 'CAD' | null,
): string {
  if (priceNative === null || !Number.isFinite(priceNative)) return '—';
  const prefix = currency === 'CAD' ? 'CAD $' : '$';
  return `${prefix}${priceNative.toFixed(2)}`;
}

function extractShareTargetInput(params: URLSearchParams): {
  input: string;
  title?: string;
} | null {
  const title = params.get('title')?.trim() || '';
  const text = params.get('text')?.trim() || '';
  const url = params.get('url')?.trim() || '';

  if (url) {
    return { input: url, ...(title ? { title } : {}) };
  }

  const embeddedUrlMatch = text.match(URL_IN_TEXT_RE);
  if (embeddedUrlMatch && embeddedUrlMatch[0]) {
    return {
      input: embeddedUrlMatch[0],
      ...(title ? { title } : {}),
    };
  }

  const combined = [title, text].filter(Boolean).join(' — ');
  if (combined) {
    return {
      input: combined,
      ...(title ? { title } : {}),
    };
  }

  return null;
}

const ImpactRow: React.FC<{ impact: ExposureImpactCard }> = ({ impact }) => {
  const deltaClass =
    impact.deltaSinceWirePct === null
      ? 'text-[var(--text-muted)]'
      : impact.deltaSinceWirePct > 0
        ? 'text-[var(--gain-text)]'
        : impact.deltaSinceWirePct < 0
          ? 'text-[var(--loss-text)]'
          : 'text-[var(--text-secondary)]';

  return (
    <SurfaceTile tier="nested" padding="sm" border="hairline">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to={stockDetailPath(impact.symbol)}
              data-testid={`verify-impact-link-${impact.symbol}`}
              className={cn(
                'inline-flex items-center gap-1 text-sm font-semibold text-[var(--accent)] hover:underline',
                uxFocusRing(),
              )}
            >
              <span>{impact.symbol}</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
            <AppStatusBadge size="xs" tone="neutral" shape="capsule">
              {impact.hopCount === 0
                ? 'Direct'
                : impact.hopCount === 1
                  ? '1-Hop Exposure'
                  : '2-Hop Exposure'}
            </AppStatusBadge>
            <AppStatusBadge size="xs" tone="neutral" shape="capsule">
              {TIMING_LABELS[impact.timingState]}
            </AppStatusBadge>
            <AppStatusBadge size="xs" tone="quiet">
              {SESSION_LABELS[impact.marketSession]}
            </AppStatusBadge>
          </div>

          <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
            {impact.mechanismSummary}
          </p>

          {impact.pathLabels.length > 0 && (
            <p className="text-xs text-[var(--text-muted)]">
              {impact.pathLabels.join(' → ')}
            </p>
          )}
        </div>

        <div className="flex shrink-0 flex-row items-center gap-3 sm:flex-col sm:items-end sm:gap-1">
          <span className="text-sm font-semibold tabular-nums text-[var(--text-primary)]">
            {formatPrice(impact.priceNative, impact.priceCurrency)}
          </span>
          <span className={cn('text-xs font-semibold tabular-nums', deltaClass)}>
            {formatSignedPct(impact.deltaSinceWirePct)}
          </span>
          {impact.quoteDelayWarning && (
            <AppStatusBadge size="xs" tone="warn" shape="capsule">
              Delayed Quote
            </AppStatusBadge>
          )}
        </div>
      </div>
    </SurfaceTile>
  );
};

export const VerifyPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const [input, setInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VerifyCheckResponse | null>(null);
  const shareTargetConsumedRef = useRef(false);

  const runVerification = useCallback(
    async (rawInput: string, sharedTitle?: string) => {
      const trimmed = rawInput.trim();
      if (!trimmed) {
        setError('Paste a URL, headline, or rumor to verify.');
        return;
      }

      setSubmitting(true);
      setError(null);
      try {
        const res = await verifyCheck({
          input: trimmed,
          ...(sharedTitle ? { title: sharedTitle } : {}),
        });
        setResult(res);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Verification could not be completed right now.',
        );
      } finally {
        setSubmitting(false);
      }
    },
    [],
  );

  // Consume Android PWA share_target query params (?title=...&text=...&url=...) once on mount
  useEffect(() => {
    if (shareTargetConsumedRef.current) return;
    shareTargetConsumedRef.current = true;

    const extracted = extractShareTargetInput(searchParams);
    if (extracted) {
      setInput(extracted.input);
      void runVerification(extracted.input, extracted.title);
    }
  }, [searchParams, runVerification]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    void runVerification(input);
  };

  const handleShareResult = () => {
    if (!result) return;
    const headline =
      result.matchedCluster?.headline ??
      result.inspectedUrl?.title ??
      'Meridian Verification Check';
    const shareUrl =
      result.inspectedUrl?.canonicalUrl ??
      (typeof window !== 'undefined' ? window.location.href : undefined);
    const summaryText = `${headline} — ${MODE_LABELS[result.mode]} (${result.roundedScore}/10)`;

    void shareContent({
      title: headline,
      text: summaryText,
      url: shareUrl,
    }).then((outcome) => {
      if (outcome.method === 'clipboard') {
        showSnackbar({
          tone: 'neutral',
          message: 'Verification summary copied to clipboard.',
        });
      } else if (outcome.method === 'unsupported') {
        showSnackbar({
          tone: 'warn',
          message: 'Your browser does not support sharing or clipboard copy.',
        });
      }
    });
  };

  const inspectedHref = result?.inspectedUrl
    ? safeExternalHref(result.inspectedUrl.canonicalUrl)
    : undefined;

  return (
    <div
      className={cn('mx-auto max-w-4xl', uxDensityStack())}
      data-testid="verify-page"
    >
      {/* Input Form Card */}
      <FlatDataCard
        as="section"
        padding="md"
        header={
          <div className="flex items-center gap-2">
            <SearchCheck
              className="h-4 w-4 text-[var(--accent)]"
              aria-hidden="true"
            />
            <h1 className="text-sm font-semibold text-[var(--text-primary)]">
              Verify a URL, Headline, or Rumor
            </h1>
          </div>
        }
      >
        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="space-y-1.5">
            <label
              htmlFor="verify-claim-input"
              className="block text-xs font-medium text-[var(--text-secondary)]"
            >
              Paste an article link, social post, or market claim to cross-check
              against primary filings, issuer wires, and independent reporting.
            </label>
            <textarea
              id="verify-claim-input"
              rows={3}
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                if (error) setError(null);
              }}
              placeholder="https://... or paste a headline or rumor"
              data-testid="verify-input"
              className={cn(
                'w-full resize-y border border-[var(--border-subtle)] bg-[var(--surface-low)] px-3.5 py-2.5 text-base text-[var(--text-primary)] placeholder:text-[var(--text-muted)] md:text-sm',
                uxRadius('nested'),
                uxMotion('micro'),
                uxFocusRing(),
              )}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-[var(--text-muted)]">
              Cross-checks rolling 48-hour verified story clusters and live URL
              provenance.
            </span>
            <AppPillButton
              type="submit"
              variant="primary"
              size="md"
              loading={submitting}
              disabled={submitting || input.trim().length === 0}
              data-testid="verify-submit-btn"
              leftIcon={<SearchCheck className="h-4 w-4" />}
            >
              Verify Claim
            </AppPillButton>
          </div>
        </form>
      </FlatDataCard>

      {error && (
        <InlineError
          title="Verification check failed"
          message={error}
          onRetry={() => void runVerification(input)}
          retrying={submitting}
          data-testid="verify-error"
        />
      )}

      {!result && !submitting && !error && (
        <EmptyState
          icon={<SearchCheck className="h-5 w-5" />}
          title="Paste a link or claim to inspect"
          description="Meridian scores epistemic verification on a transparent 1–10 scale using primary regulatory filings, issuer wires, and independent editorial corroboration."
        />
      )}

      {result && (
        <div className={uxDensityStack()} data-testid="verify-result">
          {/* Result Header Summary Card */}
          <FlatDataCard
            as="section"
            padding="md"
            header={
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <VerificationBadge
                    tier={result.verificationTier}
                    roundedScore={result.roundedScore}
                  />
                  <AppStatusBadge
                    tone="neutral"
                    size="sm"
                    shape="capsule"
                    data-testid="verify-mode-badge"
                  >
                    {MODE_LABELS[result.mode]}
                  </AppStatusBadge>
                  <span className="text-xs text-[var(--text-muted)]">
                    Checked {formatLocalTimeShort(result.checkedAt)}
                  </span>
                </div>

                <AppPillButton
                  size="sm"
                  variant="subtle"
                  data-testid="verify-share-btn"
                  leftIcon={<Share2 className="h-3.5 w-3.5" />}
                  onClick={handleShareResult}
                >
                  Share
                </AppPillButton>
              </div>
            }
          >
            <div className="space-y-4">
              {/* Uncorroborated Claim Honest Notice */}
              {result.mode === 'uncorroborated_claim' && (
                <SurfaceTile
                  tier="nested"
                  padding="sm"
                  border="subtle"
                  data-testid="verify-uncorroborated-notice"
                  style={{
                    backgroundColor: 'var(--epistemic-unverified-bg)',
                    borderColor: 'var(--epistemic-unverified-border)',
                  }}
                >
                  <div className="flex items-start gap-2.5">
                    <HelpCircle
                      className="mt-0.5 h-4 w-4 shrink-0"
                      style={{ color: 'var(--epistemic-unverified-fg)' }}
                      aria-hidden="true"
                    />
                    <div className="min-w-0 space-y-1">
                      <p
                        className="text-xs font-semibold"
                        style={{ color: 'var(--epistemic-unverified-fg)' }}
                      >
                        No corroborating sources found in the last 48 hours
                      </p>
                      <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                        We checked primary regulatory filings, official issuer
                        wires, and tracked editorial feeds over the rolling
                        48-hour window and found no corroborating coverage for
                        this claim. Treat unverified social posts or rumors with
                        caution until primary confirmation appears.
                      </p>
                    </div>
                  </div>
                </SurfaceTile>
              )}

              {/* Inspected URL Details */}
              {result.inspectedUrl && (
                <SurfaceTile
                  tier="nested"
                  padding="sm"
                  border="hairline"
                  data-testid="verify-inspected-url"
                >
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <Globe
                          className="h-4 w-4 shrink-0 text-[var(--accent)]"
                          aria-hidden="true"
                        />
                        <span className="text-xs font-semibold text-[var(--text-primary)]">
                          {result.inspectedUrl.domain}
                        </span>
                        <AppStatusBadge size="xs" tone="neutral" shape="capsule">
                          {SOURCE_TIER_LABELS[result.inspectedUrl.sourceTier]}
                        </AppStatusBadge>
                        <AppStatusBadge
                          size="xs"
                          tone={
                            result.inspectedUrl.extractionStatus === 'FULL_TEXT'
                              ? 'neutral'
                              : 'warn'
                          }
                          shape="capsule"
                        >
                          {EXTRACTION_LABELS[result.inspectedUrl.extractionStatus]}
                        </AppStatusBadge>
                        <AppStatusBadge
                          size="xs"
                          tone={
                            result.inspectedUrl.robotsAllowed
                              ? 'neutral'
                              : 'warn'
                          }
                          shape="capsule"
                        >
                          {result.inspectedUrl.robotsAllowed
                            ? 'robots.txt Allowed'
                            : 'robots.txt Restricted'}
                        </AppStatusBadge>
                      </div>

                      {inspectedHref && (
                        <a
                          href={inspectedHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={cn(
                            'inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent)] hover:underline',
                            uxFocusRing(),
                          )}
                        >
                          <span>Open link</span>
                          <ExternalLink
                            className="h-3 w-3 shrink-0"
                            aria-hidden="true"
                          />
                        </a>
                      )}
                    </div>

                    {result.inspectedUrl.title && (
                      <p className="text-sm font-semibold text-[var(--text-primary)]">
                        {result.inspectedUrl.title}
                      </p>
                    )}

                    {result.inspectedUrl.excerpt && (
                      <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                        {result.inspectedUrl.excerpt}
                      </p>
                    )}

                    {result.inspectedUrl.ssrfBlockedReason && (
                      <div
                        role="alert"
                        data-testid="verify-ssrf-warning"
                        className={cn(
                          'flex items-start gap-2 border border-[var(--warn-border)] bg-[var(--warn-soft)] px-3 py-2 text-xs text-[var(--warn-text)]',
                          uxRadius('nested'),
                        )}
                      >
                        <ShieldAlert
                          className="mt-0.5 h-3.5 w-3.5 shrink-0"
                          aria-hidden="true"
                        />
                        <span>
                          URL fetch blocked for safety:{' '}
                          {result.inspectedUrl.ssrfBlockedReason}
                        </span>
                      </div>
                    )}
                  </div>
                </SurfaceTile>
              )}

              {/* Matched Cluster: Confirmed Facts vs. Unverified/Speculative Claims + Calm Framing */}
              {result.matchedCluster && (
                <div className="space-y-3" data-testid="verify-matched-cluster">
                  <h2 className="text-base font-semibold leading-snug text-[var(--text-primary)]">
                    {result.matchedCluster.headline}
                  </h2>

                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {/* Confirmed Facts */}
                    <SurfaceTile
                      tier="nested"
                      padding="sm"
                      border="subtle"
                      style={{
                        backgroundColor: 'var(--epistemic-confirmed-bg)',
                        borderColor: 'var(--epistemic-confirmed-border)',
                      }}
                    >
                      <div className="mb-2 flex items-center gap-1.5">
                        <ShieldCheck
                          className="h-4 w-4 shrink-0"
                          style={{ color: 'var(--epistemic-confirmed-fg)' }}
                          aria-hidden="true"
                        />
                        <h3
                          className="text-xs font-semibold uppercase tracking-wider"
                          style={{ color: 'var(--epistemic-confirmed-fg)' }}
                        >
                          Confirmed Facts
                        </h3>
                      </div>
                      {result.matchedCluster.confirmedFacts.length > 0 ? (
                        <ul className="space-y-1.5 text-xs leading-relaxed text-[var(--text-primary)]">
                          {result.matchedCluster.confirmedFacts.map(
                            (fact, idx) => (
                              <li
                                key={`fact-${idx}`}
                                className="flex items-start gap-2"
                              >
                                <CheckCircle2
                                  className="mt-0.5 h-3.5 w-3.5 shrink-0"
                                  style={{
                                    color: 'var(--epistemic-confirmed-fg)',
                                  }}
                                  aria-hidden="true"
                                />
                                <span>{fact.statement}</span>
                              </li>
                            ),
                          )}
                        </ul>
                      ) : (
                        <p className="text-xs text-[var(--text-secondary)]">
                          No independently confirmed facts recorded yet.
                        </p>
                      )}
                    </SurfaceTile>

                    {/* Unverified / Speculative Claims */}
                    <SurfaceTile
                      tier="nested"
                      padding="sm"
                      border="subtle"
                      style={{
                        backgroundColor: 'var(--epistemic-unverified-bg)',
                        borderColor: 'var(--epistemic-unverified-border)',
                      }}
                    >
                      <div className="mb-2 flex items-center gap-1.5">
                        <AlertTriangle
                          className="h-4 w-4 shrink-0"
                          style={{ color: 'var(--epistemic-unverified-fg)' }}
                          aria-hidden="true"
                        />
                        <h3
                          className="text-xs font-semibold uppercase tracking-wider"
                          style={{ color: 'var(--epistemic-unverified-fg)' }}
                        >
                          Unverified / Speculative Claims
                        </h3>
                      </div>
                      {result.matchedCluster.unverifiedOrSpeculativeClaims
                        .length > 0 ? (
                        <ul className="space-y-1.5 text-xs leading-relaxed text-[var(--text-primary)]">
                          {result.matchedCluster.unverifiedOrSpeculativeClaims.map(
                            (claim, idx) => (
                              <li
                                key={`claim-${idx}`}
                                className="space-y-0.5"
                              >
                                <p>{claim.statement}</p>
                                {claim.forceDemotedReason && (
                                  <p className="text-xs text-[var(--text-muted)]">
                                    Note: {claim.forceDemotedReason}
                                  </p>
                                )}
                              </li>
                            ),
                          )}
                        </ul>
                      ) : (
                        <p className="text-xs text-[var(--text-secondary)]">
                          No unverified or speculative claims flagged in this
                          cluster.
                        </p>
                      )}
                    </SurfaceTile>
                  </div>

                  {result.matchedCluster.calmActionFraming && (
                    <SurfaceTile tier="well" padding="sm" border="hairline">
                      <p className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                        Calm Context
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-[var(--text-primary)]">
                        {result.matchedCluster.calmActionFraming}
                      </p>
                    </SurfaceTile>
                  )}
                </div>
              )}
            </div>
          </FlatDataCard>

          {/* 1-10 Nutrition Label Audit Breakdown */}
          <FlatDataCard
            as="section"
            padding="md"
            data-testid="verify-audit-breakdown"
            header={
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                  Verification Nutrition Label (1–10 Audit)
                </h2>
                <span className="text-xs font-semibold tabular-nums text-[var(--text-primary)]">
                  Final Score: {result.audit.finalScore.toFixed(1)} / 10
                </span>
              </div>
            }
          >
            <div className="space-y-3">
              <dl className="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-3">
                <SurfaceTile tier="nested" padding="xs" border="hairline">
                  <dt className="text-[var(--text-muted)]">Base Points</dt>
                  <dd className="mt-0.5 font-semibold tabular-nums text-[var(--text-primary)]">
                    {formatSignedPoints(result.audit.basePoints)}
                  </dd>
                </SurfaceTile>
                <SurfaceTile tier="nested" padding="xs" border="hairline">
                  <dt className="text-[var(--text-muted)]">
                    Regulatory Filings
                  </dt>
                  <dd className="mt-0.5 font-semibold tabular-nums text-[var(--text-primary)]">
                    {formatSignedPoints(result.audit.regulatoryPoints)}
                  </dd>
                </SurfaceTile>
                <SurfaceTile tier="nested" padding="xs" border="hairline">
                  <dt className="text-[var(--text-muted)]">Issuer Wires</dt>
                  <dd className="mt-0.5 font-semibold tabular-nums text-[var(--text-primary)]">
                    {formatSignedPoints(result.audit.wirePoints)}
                  </dd>
                </SurfaceTile>
                <SurfaceTile tier="nested" padding="xs" border="hairline">
                  <dt className="text-[var(--text-muted)]">
                    Independent Editorial
                  </dt>
                  <dd className="mt-0.5 font-semibold tabular-nums text-[var(--text-primary)]">
                    {formatSignedPoints(result.audit.independentEditorialPoints)}
                  </dd>
                </SurfaceTile>
                <SurfaceTile tier="nested" padding="xs" border="hairline">
                  <dt className="text-[var(--text-muted)]">Secondary Trade</dt>
                  <dd className="mt-0.5 font-semibold tabular-nums text-[var(--text-primary)]">
                    {formatSignedPoints(result.audit.secondaryPoints)}
                  </dd>
                </SurfaceTile>
                <SurfaceTile tier="nested" padding="xs" border="hairline">
                  <dt className="text-[var(--text-muted)]">
                    Independent Sources
                  </dt>
                  <dd className="mt-0.5 font-semibold tabular-nums text-[var(--text-primary)]">
                    {result.audit.independentCount}
                    {result.audit.syndicationCollapsedCount > 0
                      ? ` (${result.audit.syndicationCollapsedCount} syndicated)`
                      : ''}
                  </dd>
                </SurfaceTile>
              </dl>

              {(result.audit.penalties.circularLoop !== 0 ||
                result.audit.penalties.anonymousOnly !== 0 ||
                result.audit.penalties.promoOrLawfirmWire !== 0 ||
                result.audit.appliedCaps.length > 0 ||
                result.audit.paywallLimited) && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {result.audit.penalties.circularLoop !== 0 && (
                    <AppStatusBadge size="xs" tone="warn" shape="capsule">
                      Circular loop:{' '}
                      {formatSignedPoints(-Math.abs(result.audit.penalties.circularLoop))}
                    </AppStatusBadge>
                  )}
                  {result.audit.penalties.anonymousOnly !== 0 && (
                    <AppStatusBadge size="xs" tone="warn" shape="capsule">
                      Anonymous only:{' '}
                      {formatSignedPoints(-Math.abs(result.audit.penalties.anonymousOnly))}
                    </AppStatusBadge>
                  )}
                  {result.audit.penalties.promoOrLawfirmWire !== 0 && (
                    <AppStatusBadge size="xs" tone="warn" shape="capsule">
                      Promo / law-firm wire:{' '}
                      {formatSignedPoints(
                        -Math.abs(result.audit.penalties.promoOrLawfirmWire),
                      )}
                    </AppStatusBadge>
                  )}
                  {result.audit.paywallLimited && (
                    <AppStatusBadge size="xs" tone="warn" shape="capsule">
                      Paywall Limited
                    </AppStatusBadge>
                  )}
                  {result.audit.appliedCaps.map((cap) => (
                    <AppStatusBadge
                      key={cap}
                      size="xs"
                      tone="neutral"
                      shape="capsule"
                    >
                      Cap: {cap}
                    </AppStatusBadge>
                  ))}
                </div>
              )}

              {/* Related Sources */}
              <div className="space-y-2 pt-1">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Sources ({result.relatedSources.length})
                </h3>
                {result.relatedSources.length > 0 ? (
                  <SourceChipsRow sources={result.relatedSources} />
                ) : (
                  <p className="text-xs text-[var(--text-muted)]">
                    Zero corroborating sources linked to this check.
                  </p>
                )}
              </div>
            </div>
          </FlatDataCard>

          {/* 2-Hop Market Exposure Impact Cards */}
          <FlatDataCard
            as="section"
            padding="md"
            data-testid="verify-impacts-section"
            header={
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                Market Exposure &amp; 2-Hop Impacts ({result.impacts.length})
              </h2>
            }
          >
            {result.impacts.length > 0 ? (
              <div className="space-y-2.5">
                {result.impacts.map((impact) => (
                  <ImpactRow
                    key={`${impact.symbol}-${impact.hopCount}`}
                    impact={impact}
                  />
                ))}
              </div>
            ) : (
              <p className="text-xs text-[var(--text-muted)]">
                No direct or 2-hop equity exposures mapped to this check.
              </p>
            )}
          </FlatDataCard>
        </div>
      )}
    </div>
  );
};

VerifyPage.displayName = 'VerifyPage';

import React from 'react';
import { usePrivacyMode } from '../../hooks/usePrivacyMode';

export interface PrivacyValueProps {
  /** Personal financial value shown when Privacy Mode is off. */
  children: React.ReactNode;
  /** Visual mask shown when Privacy Mode is active. Defaults to '••••••'. */
  mask?: string;
  /** Accessible screen-reader text announced when masked (via .sr-only, never aria-label on span). */
  srLabel?: string;
  className?: string;
}

/**
 * Accessible Privacy Mode wrapper (AC-14).
 * Masks personal dollar amounts, share counts, and cost basis across routes
 * using `aria-hidden="true"` + `.sr-only` so assistive technology announces
 * meaningful hidden status without invalid `aria-label` on generic `<span>`.
 */
export const PrivacyValue: React.FC<PrivacyValueProps> = ({
  children,
  mask = '••••••',
  srLabel = 'Personal amount hidden',
  className,
}) => {
  const { isPrivacyMode } = usePrivacyMode();

  if (!isPrivacyMode) {
    return <span className={className}>{children}</span>;
  }

  return (
    <span className={className} data-privacy-masked="true">
      <span aria-hidden="true">{mask}</span>
      <span className="sr-only">{srLabel}</span>
    </span>
  );
};

PrivacyValue.displayName = 'PrivacyValue';

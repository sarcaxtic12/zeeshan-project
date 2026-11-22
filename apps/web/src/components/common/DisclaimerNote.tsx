import React from 'react';
import { Info } from 'lucide-react';

export interface DisclaimerNoteProps {
  text?: string;
  secondary?: string;
  variant?: 'inline' | 'banner';
  className?: string;
}

export const DisclaimerNote: React.FC<DisclaimerNoteProps> = ({
  text = 'Verified market intelligence only — not financial advice.',
  secondary,
  variant = 'inline',
  className = '',
}) => {
  if (variant === 'banner') {
    return (
      <div
        role="note"
        className={`lg-surface lg-surface-subtle flex items-start gap-2 rounded-[18px] px-3.5 py-2.5 text-xs text-[var(--text-secondary)] ${className}`}
      >
        <Info
          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]"
          aria-hidden="true"
        />
        <div>
          <span className="font-medium text-[var(--text-primary)]">{text}</span>
          {secondary && (
            <span className="ml-1.5 text-[var(--text-secondary)]">
              {secondary}
            </span>
          )}
        </div>
      </div>
    );
  }

  return (
    <p
      role="note"
      className={`inline-flex items-center gap-1.5 text-[11px] leading-snug text-[var(--text-muted)] ${className}`}
    >
      <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>
        {text}
        {secondary ? ` ${secondary}` : ''}
      </span>
    </p>
  );
};

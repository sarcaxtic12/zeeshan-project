import React from 'react';
import { Info } from 'lucide-react';
import { SurfaceTile, cn } from '../../design-system';

export interface DisclaimerNoteProps {
  text?: string;
  secondary?: string;
  variant?: 'inline' | 'banner';
  className?: string;
}

export const DisclaimerNote: React.FC<DisclaimerNoteProps> = ({
  text = 'Market information only — not personal financial advice.',
  secondary,
  variant = 'inline',
  className = '',
}) => {
  if (variant === 'banner') {
    return (
      <SurfaceTile
        role="note"
        tier="nested"
        padding="none"
        className={cn(
          'flex items-start gap-2 px-3.5 py-2.5 text-xs text-[var(--text-secondary)]',
          className,
        )}
      >
        <Info
          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]"
          aria-hidden="true"
        />
        <div>
          <span className="font-medium text-[var(--text-primary)]">{text}</span>
          {secondary && (
            <span className="ms-1.5 text-[var(--text-secondary)]">
              {secondary}
            </span>
          )}
        </div>
      </SurfaceTile>
    );
  }

  return (
    <p
      role="note"
      className={`inline-flex items-center gap-1.5 text-xs leading-snug text-[var(--text-muted)] ${className}`}
    >
      <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>
        {text}
        {secondary ? ` ${secondary}` : ''}
      </span>
    </p>
  );
};

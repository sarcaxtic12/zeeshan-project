import React from 'react';
import { Info } from 'lucide-react';

export interface DisclaimerNoteProps {
  text?: string;
  secondary?: string;
  variant?: 'inline' | 'banner';
  className?: string;
}

export const DisclaimerNote: React.FC<DisclaimerNoteProps> = ({
  text = 'Projections are estimates, not financial advice.',
  secondary,
  variant = 'inline',
  className = '',
}) => {
  if (variant === 'banner') {
    return (
      <div
        role="note"
        className={`flex items-start gap-2 rounded-md border border-subtle bg-elevated/70 px-3 py-2 text-xs text-secondary ${className}`}
      >
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" aria-hidden="true" />
        <div>
          <span className="font-medium text-primary">{text}</span>
          {secondary && <span className="ml-1.5 text-secondary">{secondary}</span>}
        </div>
      </div>
    );
  }

  return (
    <p
      role="note"
      className={`inline-flex items-center gap-1.5 text-[11px] leading-snug text-muted ${className}`}
    >
      <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>
        {text}
        {secondary ? ` ${secondary}` : ''}
      </span>
    </p>
  );
};

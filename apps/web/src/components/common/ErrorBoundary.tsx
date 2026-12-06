import React from 'react';
import { AlertTriangle, Home, RotateCcw } from 'lucide-react';
import { cn, uxSurface } from '../../design-system';
import { GlassButton, GlassVessel } from '../glass';

export interface ErrorBoundaryProps {
  children: React.ReactNode;
  resetKey?: string;
  onNavigateHome?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage:
        error?.message?.trim() || 'An unexpected rendering error occurred.',
    };
  }

  override componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (
      this.state.hasError &&
      this.props.resetKey !== undefined &&
      prevProps.resetKey !== this.props.resetKey
    ) {
      this.setState({ hasError: false, errorMessage: null });
    }
  }

  private handleRetry = (): void => {
    this.setState({ hasError: false, errorMessage: null });
  };

  private handleBackToMarkets = (): void => {
    this.setState({ hasError: false, errorMessage: null });
    if (this.props.onNavigateHome) {
      this.props.onNavigateHome();
    } else if (typeof window !== 'undefined') {
      window.location.assign('/');
    }
  };

  override render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <GlassVessel
        role="alert"
        variant="elevated"
        padding="lg"
        className="mx-auto my-8 max-w-xl"
      >
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--loss-border)] bg-[var(--loss-soft)] text-[var(--loss-text)]">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              View Rendering Interrupted
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
              We isolated this view error so your session and live prices keep
              working normally.
            </p>
            {this.state.errorMessage && (
              <pre
                className={cn(
                  uxSurface({
                    tier: 'nested',
                    radius: 'nested',
                    tone: 'loss',
                    border: 'subtle',
                  }),
                  'mt-3 overflow-x-auto px-3.5 py-2.5 font-mono text-xs text-[var(--loss-text)]',
                )}
              >
                {this.state.errorMessage}
              </pre>
            )}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <GlassButton
                variant="primary"
                size="sm"
                onClick={this.handleRetry}
                leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
              >
                Retry View
              </GlassButton>
              <GlassButton
                variant="glass"
                size="sm"
                onClick={this.handleBackToMarkets}
                leftIcon={<Home className="h-3.5 w-3.5" />}
              >
                Back to Markets
              </GlassButton>
            </div>
          </div>
        </div>
      </GlassVessel>
    );
  }
}

import React from 'react';
import { AlertTriangle, Home, RotateCcw } from 'lucide-react';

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
      <div
        role="alert"
        className="mx-auto my-8 max-w-xl rounded border border-strong bg-surface p-6"
      >
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded border border-loss/40 bg-loss-soft text-loss-text">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold text-primary">
              View Rendering Interrupted
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-secondary">
              Meridian isolated an unexpected component failure so your session
              and market stream remain intact.
            </p>
            {this.state.errorMessage && (
              <pre className="mt-3 overflow-x-auto rounded border border-subtle bg-input px-3 py-2 font-mono text-[11px] text-loss-text">
                {this.state.errorMessage}
              </pre>
            )}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={this.handleRetry}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded bg-accent px-3.5 text-xs font-semibold text-accent-fg transition-colors hover:bg-accent-hover"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Retry View
              </button>
              <button
                type="button"
                onClick={this.handleBackToMarkets}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded border border-strong bg-elevated px-3.5 text-xs font-medium text-primary transition-colors hover:bg-hover"
              >
                <Home className="h-3.5 w-3.5" aria-hidden="true" />
                Back to Markets
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }
}

import React, { Suspense, lazy } from 'react';
import {
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { AppShell } from './components/layout/AppShell';
import { MotionProvider, RouteTransition } from './design-system';
import {
  AccessStatusPage,
  LoginPage,
  UnlockPage,
} from './features/auth';
import { useAuth } from './hooks/useAuth';

const HomePage = lazy(() =>
  import('./features/home').then((m) => ({ default: m.HomePage })),
);
const NewsPage = lazy(() =>
  import('./features/news').then((m) => ({ default: m.NewsPage })),
);
const PortfolioPage = lazy(() =>
  import('./features/portfolio').then((m) => ({ default: m.PortfolioPage })),
);
const SmartMoneyPage = lazy(() =>
  import('./features/smart-money').then((m) => ({ default: m.SmartMoneyPage })),
);
const FundProfilePage = lazy(() =>
  import('./features/smart-money').then((m) => ({
    default: m.FundProfilePage,
  })),
);
const WatchlistAlertsPage = lazy(() =>
  import('./features/watchlist').then((m) => ({
    default: m.WatchlistAlertsPage,
  })),
);
const StockDetailPage = lazy(() =>
  import('./features/stock-detail').then((m) => ({
    default: m.StockDetailPage,
  })),
);
const SettingsPage = lazy(() =>
  import('./features/settings').then((m) => ({ default: m.SettingsPage })),
);

const RouteLoadingFallback: React.FC = () => (
  <div className="flex min-h-[40vh] items-center justify-center px-4 text-[var(--text-primary)]">
    <div
      role="status"
      aria-live="polite"
      className="inline-flex items-center gap-3 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-2.5 text-sm font-medium text-[var(--text-secondary)]"
    >
      <span
        aria-hidden="true"
        className="lg-orbital-spin inline-block h-4 w-4 rounded-full border-2 border-[var(--border-subtle)] border-t-[var(--accent)]"
      />
      <span>Loading…</span>
    </div>
  </div>
);

export const App: React.FC = () => {
  const { user, isChecking, isLocked, isAdmin } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const routeKey = location.pathname;

  return (
    <MotionProvider>
      {isChecking ? (
        <div className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] px-4 text-[var(--text-primary)]">
          <div
            role="status"
            aria-live="polite"
            className="inline-flex items-center gap-3 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-2.5 text-sm font-medium text-[var(--text-secondary)]"
          >
            <span
              aria-hidden="true"
              className="lg-orbital-spin inline-block h-4 w-4 rounded-full border-2 border-[var(--border-subtle)] border-t-[var(--accent)]"
            />
            <span>Loading…</span>
          </div>
        </div>
      ) : isLocked ? (
        <UnlockPage />
      ) : !user ? (
        <LoginPage />
      ) : user.status !== 'approved' ? (
        <AccessStatusPage />
      ) : (
        <AppShell>
          <ErrorBoundary
            resetKey={routeKey}
            onNavigateHome={() => navigate('/')}
          >
            <Suspense fallback={<RouteLoadingFallback />}>
              <RouteTransition routeKey={routeKey}>
                <Routes location={location}>
                  <Route path="/" element={<HomePage />} />
                  <Route path="/stock/:symbol" element={<StockDetailPage />} />
                  <Route path="/news" element={<NewsPage />} />
                  <Route path="/portfolio" element={<PortfolioPage />} />
                  <Route path="/smart-money" element={<SmartMoneyPage />} />
                  <Route path="/funds/:fundId" element={<FundProfilePage />} />
                  <Route
                    path="/smart-money/funds/:fundId"
                    element={<FundProfilePage />}
                  />
                  <Route path="/watchlist" element={<WatchlistAlertsPage />} />
                  <Route path="/settings" element={<SettingsPage />} />
                  <Route
                    path="/admin"
                    element={
                      isAdmin ? (
                        <Navigate to="/settings?tab=admin" replace />
                      ) : (
                        <Navigate to="/" replace />
                      )
                    }
                  />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </RouteTransition>
            </Suspense>
          </ErrorBoundary>
        </AppShell>
      )}
    </MotionProvider>
  );
};

export default App;

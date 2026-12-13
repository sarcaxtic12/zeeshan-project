import React, { Suspense, lazy, useEffect } from 'react';
import {
  Navigate,
  Outlet,
  RouterProvider,
  ScrollRestoration,
  createBrowserRouter,
  createMemoryRouter,
  useLocation,
  useNavigate,
  useParams,
  type RouteObject,
} from 'react-router-dom';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { AppShell } from './components/layout/AppShell';
import { UpdatePromptModal } from './components/layout/UpdatePromptModal';
import {
  AppSnackbarHost,
  MotionProvider,
  RouteTransition,
  showSnackbar,
} from './design-system';
import { AccessStatusPage, LoginPage, UnlockPage } from './features/auth';
import { FeedPage } from './features/feed';
import { SettingsPage } from './features/settings';
import { StocksPage } from './features/stocks';
import { VerifyPage } from './features/verify';
import { useAuth } from './hooks/useAuth';
import { usePwaUpdate } from './hooks/usePwaUpdate';
import {
  LEGACY_REDIRECTS,
  ROUTES,
  consumeOneTimeRedirectToast,
  stockDetailPath,
} from './routes';

const StockDetailPage = lazy(() =>
  import('./features/stock-detail').then((m) => ({
    default: m.StockDetailPage,
  })),
);

const RouteLoadingFallback: React.FC = () => (
  <div className="flex min-h-[40vh] items-center justify-center px-4 text-[var(--text-primary)]">
    <div
      role="status"
      aria-live="polite"
      className="inline-flex items-center gap-3 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-default)] px-5 py-2.5 text-sm font-medium text-[var(--text-secondary)]"
    >
      <span
        aria-hidden="true"
        className="lg-orbital-spin inline-block h-4 w-4 rounded-full border-2 border-[var(--border-subtle)] border-t-[var(--accent)]"
      />
      <span>Loading…</span>
    </div>
  </div>
);

const LegacyRedirectRoute: React.FC<{
  id: string;
  to: string;
  toastMessage?: string;
}> = ({ id, to, toastMessage }) => {
  useEffect(() => {
    const msg = consumeOneTimeRedirectToast(id, toastMessage);
    if (msg) {
      showSnackbar({ message: msg, tone: 'neutral', durationMs: 6000 });
    }
  }, [id, toastMessage]);

  return <Navigate to={to} replace />;
};

const LegacyStockDetailRedirect: React.FC = () => {
  const { symbol = '' } = useParams();
  return <Navigate to={stockDetailPath(symbol)} replace />;
};

const AdminRedirectRoute: React.FC = () => {
  const { isAdmin } = useAuth();
  return isAdmin ? (
    <Navigate to="/settings?tab=admin" replace />
  ) : (
    <Navigate to={ROUTES.FEED} replace />
  );
};

const RootLayout: React.FC = () => {
  const { user, isChecking, isLocked } = useAuth();
  const pwaUpdate = usePwaUpdate();
  const navigate = useNavigate();
  const location = useLocation();
  const routeKey = location.pathname;

  if (pwaUpdate.isMandatory) {
    return (
      <div className="relative min-h-screen bg-[var(--surface-canvas)] text-[var(--text-primary)]">
        <UpdatePromptModal
          isOpen={pwaUpdate.isModalOpen}
          isMandatory={true}
          isUpdating={pwaUpdate.isUpdating}
          currentVersion={pwaUpdate.currentVersion}
          targetVersion={pwaUpdate.targetVersion}
          latestRelease={pwaUpdate.latestRelease}
          earlierReleases={pwaUpdate.earlierReleases}
          onApplyUpdate={pwaUpdate.applyUpdate}
          onSnooze={pwaUpdate.snoozeUpdate}
        />
        <AppSnackbarHost />
      </div>
    );
  }

  if (isChecking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--surface-canvas)] px-4 text-[var(--text-primary)]">
        <div
          role="status"
          aria-live="polite"
          className="inline-flex items-center gap-3 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-default)] px-5 py-2.5 text-sm font-medium text-[var(--text-secondary)]"
        >
          <span
            aria-hidden="true"
            className="lg-orbital-spin inline-block h-4 w-4 rounded-full border-2 border-[var(--border-subtle)] border-t-[var(--accent)]"
          />
          <span>Loading…</span>
        </div>
      </div>
    );
  }

  if (isLocked) {
    return <UnlockPage />;
  }

  if (!user) {
    return <LoginPage />;
  }

  if (user.status !== 'approved') {
    return <AccessStatusPage />;
  }

  return (
    <AppShell pwaUpdate={pwaUpdate}>
      <ErrorBoundary
        resetKey={routeKey}
        onNavigateHome={() => navigate(ROUTES.FEED)}
      >
        <RouteTransition routeKey={routeKey}>
          <Suspense fallback={<RouteLoadingFallback />}>
            <Outlet />
          </Suspense>
        </RouteTransition>
      </ErrorBoundary>
      <ScrollRestoration getKey={(loc) => loc.pathname} />
    </AppShell>
  );
};

const AppRootBoundary: React.FC = () => (
  <ErrorBoundary>
    <MotionProvider>
      <RootLayout />
    </MotionProvider>
  </ErrorBoundary>
);

export const appRoutes: RouteObject[] = [
  {
    path: '/',
    element: <AppRootBoundary />,
    children: [
      { index: true, element: <FeedPage /> },
      { path: 'stocks', element: <StocksPage /> },
      { path: 'stocks/:symbol', element: <StockDetailPage /> },
      { path: 'verify', element: <VerifyPage /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: 'admin', element: <AdminRedirectRoute /> },
      { path: 'login', element: <Navigate to={ROUTES.FEED} replace /> },
      { path: 'stock/:symbol', element: <LegacyStockDetailRedirect /> },
      ...LEGACY_REDIRECTS.map((spec) => ({
        path: spec.from.replace(/^\//, ''),
        element: (
          <LegacyRedirectRoute
            id={spec.id}
            to={spec.to}
            toastMessage={spec.toastMessage}
          />
        ),
      })),
      { path: '*', element: <Navigate to={ROUTES.FEED} replace /> },
    ],
  },
];

export function createAppRouter() {
  return createBrowserRouter(appRoutes);
}

export function createTestRouter(initialEntries: string[] = ['/']) {
  return createMemoryRouter(appRoutes, { initialEntries });
}

export const App: React.FC = () => {
  const router = React.useMemo(() => createAppRouter(), []);
  return <RouterProvider router={router} />;
};

export default App;

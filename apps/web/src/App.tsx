import React, { useEffect } from 'react';
import {
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { ChatWidget } from './components/chat/ChatWidget';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { AppShell } from './components/layout/AppShell';
import { useAuth } from './hooks/useAuth';
import { useScreenContext } from './lib/contextBus';
import { AccessStatusPage } from './pages/AccessStatusPage';
import { FundProfilePage } from './pages/FundProfilePage';
import { LoginPage } from './pages/LoginPage';
import { MarketOverviewPage } from './pages/MarketOverviewPage';
import { NewsPage } from './pages/NewsPage';
import { PortfolioPage } from './pages/PortfolioPage';
import { SettingsPage } from './pages/SettingsPage';
import { SmartMoneyPage } from './pages/SmartMoneyPage';
import { StockDetailPage } from './pages/StockDetailPage';
import { UnlockPage } from './pages/UnlockPage';
import { WatchlistAlertsPage } from './pages/WatchlistAlertsPage';

export const App: React.FC = () => {
  const { user, isChecking, isLocked, isAdmin } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const {
    screenContext,
    chatOpen,
    setChatOpen,
    navigateCitation,
    registerCitationHandler,
  } = useScreenContext();

  // Global citation deep-link routing from Gemini AI Research Assistant
  useEffect(() => {
    return registerCitationHandler((citation) => {
      if (citation.route) {
        navigate(citation.route);
        return;
      }
      if (citation.kind === 'news' || citation.kind === 'triage') {
        if (citation.symbol) {
          navigate(`/stock/${encodeURIComponent(citation.symbol)}?tab=news`);
        } else {
          navigate('/news');
        }
        return;
      }
      if (
        citation.kind === 'sec_8k' ||
        citation.kind === 'filing_13f' ||
        citation.kind === 'form4'
      ) {
        if (citation.symbol) {
          navigate(
            `/stock/${encodeURIComponent(citation.symbol)}?tab=smart-money`,
          );
        } else {
          const tab =
            citation.kind === 'sec_8k'
              ? 'SEC_8K'
              : citation.kind === 'form4'
                ? 'INSIDERS'
                : 'FUNDS';
          navigate(`/smart-money?tab=${tab}`);
        }
        return;
      }
      if (citation.kind === 'portfolio') {
        navigate('/portfolio');
        return;
      }
      if (citation.kind === 'calendar') {
        navigate('/watchlist');
        return;
      }
      if (citation.kind === 'chart' && citation.symbol) {
        navigate(`/stock/${encodeURIComponent(citation.symbol)}`);
        return;
      }
      if (citation.url) {
        window.open(citation.url, '_blank', 'noopener,noreferrer');
      }
    });
  }, [registerCitationHandler, navigate]);

  return (
    <>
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
            <span>Checking session…</span>
          </div>
        </div>
      ) : isLocked ? (
        <UnlockPage />
      ) : !user ? (
        <LoginPage />
      ) : user.status !== 'approved' ? (
        <AccessStatusPage />
      ) : (
        <>
          <AppShell>
            <ErrorBoundary
              resetKey={location.pathname}
              onNavigateHome={() => navigate('/')}
            >
              <Routes>
                <Route path="/" element={<MarketOverviewPage />} />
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
            </ErrorBoundary>
          </AppShell>

          <ChatWidget
            screenContext={screenContext}
            isOpen={chatOpen}
            onOpenChange={setChatOpen}
            onNavigateCitation={navigateCitation}
          />
        </>
      )}
    </>
  );
};

export default App;

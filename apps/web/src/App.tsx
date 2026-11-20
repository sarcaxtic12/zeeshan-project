import React, { useEffect } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { ChatWidget } from './components/chat/ChatWidget';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { AppShell } from './components/layout/AppShell';
import { useScreenContext } from './lib/contextBus';
import { initNativeBridge } from './lib/native';
import { FundProfilePage } from './pages/FundProfilePage';
import { MarketOverviewPage } from './pages/MarketOverviewPage';
import { NewsPage } from './pages/NewsPage';
import { SettingsPage } from './pages/SettingsPage';
import { SmartMoneyPage } from './pages/SmartMoneyPage';
import { StockDetailPage } from './pages/StockDetailPage';
import { WatchlistAlertsPage } from './pages/WatchlistAlertsPage';

export const App: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const {
    screenContext,
    chatOpen,
    setChatOpen,
    navigateCitation,
    registerCitationHandler,
  } = useScreenContext();

  // Android hardware back button + push action navigation bridge
  useEffect(() => {
    let cleanup: (() => void) | undefined;
    void initNativeBridge({
      onBackButton: () => {
        if (chatOpen) {
          setChatOpen(false);
          return true;
        }
        if (location.pathname !== '/') {
          navigate(-1);
          return true;
        }
        return false;
      },
      onNavigateRoute: (route) => {
        navigate(route);
      },
    }).then((fn) => {
      cleanup = fn;
    });
    return () => {
      cleanup?.();
    };
  }, [chatOpen, setChatOpen, location.pathname, navigate]);

  // Global citation deep-link routing from AI Research Assistant
  useEffect(() => {
    return registerCitationHandler((citation) => {
      if (citation.route) {
        navigate(citation.route);
        return;
      }
      if (citation.kind === 'news') {
        if (citation.symbol) {
          navigate(`/stock/${encodeURIComponent(citation.symbol)}?tab=news`);
        } else {
          navigate('/news');
        }
        return;
      }
      if (
        citation.kind === 'filing_13f' ||
        citation.kind === 'form4' ||
        citation.kind === 'congress'
      ) {
        if (citation.symbol) {
          navigate(
            `/stock/${encodeURIComponent(citation.symbol)}?tab=smart-money`,
          );
        } else {
          const tab =
            citation.kind === 'form4'
              ? 'INSIDERS'
              : citation.kind === 'congress'
                ? 'CONGRESS'
                : 'FUNDS';
          navigate(`/smart-money?tab=${tab}`);
        }
        return;
      }
      if (
        (citation.kind === 'chart' || citation.kind === 'projection') &&
        citation.symbol
      ) {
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
      <AppShell>
        <ErrorBoundary
          resetKey={location.pathname}
          onNavigateHome={() => navigate('/')}
        >
          <Routes>
            <Route path="/" element={<MarketOverviewPage />} />
            <Route path="/stock/:symbol" element={<StockDetailPage />} />
            <Route path="/news" element={<NewsPage />} />
            <Route path="/smart-money" element={<SmartMoneyPage />} />
            <Route
              path="/smart-money/funds/:fundId"
              element={<FundProfilePage />}
            />
            <Route path="/watchlist" element={<WatchlistAlertsPage />} />
            <Route path="/settings" element={<SettingsPage />} />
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
  );
};

export default App;

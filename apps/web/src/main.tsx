import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from 'react-router-dom';
import { createAppRouter } from './App';
import { queryClient } from './lib/queryClient';
import { migrateLocalStorage } from './lib/storageMigration';
import './styles/tokens.css';

// AC-21: Synchronous pre-render localStorage allowlist pruner
migrateLocalStorage();

// AC-20: Loop-guarded vite:preloadError single-reload recovery
const PRELOAD_RELOAD_KEY = 'meridian:preloadReloadedAt';
const PRELOAD_GUARD_WINDOW_MS = 30_000;

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    try {
      const lastRaw = window.sessionStorage.getItem(PRELOAD_RELOAD_KEY);
      const lastMs = lastRaw ? Number.parseInt(lastRaw, 10) : 0;
      if (Number.isFinite(lastMs) && Date.now() - lastMs < PRELOAD_GUARD_WINDOW_MS) {
        return;
      }
      window.sessionStorage.setItem(PRELOAD_RELOAD_KEY, String(Date.now()));
    } catch {
      // Proceed with reload even if sessionStorage is unavailable
    }
    window.location.reload();
  });
}

const router = createAppRouter();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </React.StrictMode>,
);

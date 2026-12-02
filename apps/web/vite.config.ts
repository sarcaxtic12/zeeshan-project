import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const apiOrigin = process.env.VITE_API_ORIGIN || 'http://127.0.0.1:4100';
const wsOrigin = apiOrigin.replace(/^http/i, 'ws');

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['favicon.svg', 'pwa-192.png', 'pwa-512.png'],
      manifest: {
        name: 'Meridian V2 — Personal Market Intelligence & News Sentinel',
        short_name: 'Meridian',
        description:
          'Single-owner live equities, dual USD/CAD pricing, real-time Gemini critical news triage, SEC EDGAR filings, and installable PWA.',
        // Explicitly set undefined so vite-plugin-pwa does not inject its default #42b883
        // and <meta name="theme-color"> controls Android Firefox & Samsung Internet dynamically.
        theme_color: undefined,
        background_color: '#F7F8FA',
        display: 'standalone',
        orientation: 'any',
        start_url: '/',
        scope: '/',
        icons: [
          {
            src: '/pwa-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any maskable',
          },
          {
            src: '/pwa-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
          {
            src: '/favicon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any',
          },
        ],
      },
      workbox: {
        cleanupOutdatedCaches: true,
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//, /^\/ws\b/],
        runtimeCaching: [
          {
            urlPattern: ({ url }) =>
              url.pathname.startsWith('/api/auth/') ||
              url.pathname === '/api/unlock' ||
              url.pathname.startsWith('/api/unlock/') ||
              url.pathname.startsWith('/api/admin/') ||
              url.pathname === '/api/health' ||
              url.pathname === '/api/release' ||
              url.pathname.startsWith('/api/server/') ||
              url.pathname.startsWith('/api/stream') ||
              url.pathname.startsWith('/api/settings') ||
              url.pathname.startsWith('/api/watchlist') ||
              url.pathname.startsWith('/api/portfolio') ||
              url.pathname.startsWith('/api/alerts') ||
              url.pathname.startsWith('/api/topics') ||
              url.pathname.startsWith('/api/noise-blocklist'),
            handler: 'NetworkOnly',
          },
          {
            urlPattern: ({ url }) =>
              url.pathname.startsWith('/api/market/') ||
              url.pathname === '/api/macro' ||
              url.pathname.startsWith('/api/calendar') ||
              url.pathname.startsWith('/api/news') ||
              url.pathname.startsWith('/api/sentiment/') ||
              url.pathname.startsWith('/api/triage/') ||
              url.pathname.startsWith('/api/smart-money/') ||
              url.pathname.startsWith('/api/search'),
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'meridian-v2-api-cache',
              expiration: {
                maxEntries: 160,
                maxAgeSeconds: 60 * 60 * 24,
              },
              cacheableResponse: {
                statuses: [200],
              },
            },
          },
        ],
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: apiOrigin,
        changeOrigin: true,
      },
      '/ws': {
        target: wsOrigin,
        ws: true,
        changeOrigin: true,
      },
    },
  },
  optimizeDeps: {
    esbuildOptions: {
      target: 'es2022',
    },
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': [
            'react',
            'react-dom',
            'react-router-dom',
            '@tanstack/react-query',
            '@tanstack/react-virtual',
          ],
          'vendor-dnd': [
            '@dnd-kit/core',
            '@dnd-kit/sortable',
            '@dnd-kit/utilities',
          ],
          'vendor-markdown': ['react-markdown', 'remark-gfm'],
          'vendor-icons': ['lucide-react'],
        },
      },
    },
  },
});

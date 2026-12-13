import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'stub-virtual-pwa-register',
      resolveId(id) {
        if (id === 'virtual:pwa-register') return '\0virtual:pwa-register';
      },
      load(id) {
        if (id === '\0virtual:pwa-register') {
          return 'export function registerSW() { return async () => {}; }';
        }
      },
    },
  ],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/__tests__/setup.ts'],
    pool: 'forks',
    poolOptions: {
      forks: {
        execArgv: ['--no-experimental-webstorage'],
      },
    },
    include: ['src/__tests__/**/*.test.{ts,tsx}'],
  },
});

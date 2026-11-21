import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: [
    'selector',
    ':is(.dark, [data-theme="dark"], [data-theme="twilight"])',
  ],
  theme: {
    extend: {
      colors: {
        canvas: 'var(--bg-canvas)',
        surface: 'var(--bg-surface)',
        elevated: 'var(--bg-elevated)',
        hover: 'var(--bg-hover)',
        input: 'var(--bg-input)',
        well: 'var(--bg-reading-well)',
        subtle: 'var(--border-subtle)',
        strong: 'var(--border-strong)',
        primary: 'var(--text-primary)',
        secondary: 'var(--text-secondary)',
        muted: 'var(--text-muted)',
        glass: {
          fill: 'var(--glass-fill)',
          elevated: 'var(--glass-fill-elevated)',
          subtle: 'var(--glass-fill-subtle)',
          droplet: 'var(--glass-fill-droplet)',
          border: 'var(--glass-border)',
          outer: 'var(--glass-border-outer)',
          scrim: 'var(--glass-scrim)',
        },
        accent: {
          DEFAULT: 'var(--accent)',
          hover: 'var(--accent-hover)',
          soft: 'var(--accent-soft)',
          fg: 'var(--accent-fg)',
        },
        gain: {
          DEFAULT: 'var(--gain)',
          text: 'var(--gain-text)',
          soft: 'var(--gain-soft)',
        },
        loss: {
          DEFAULT: 'var(--loss)',
          text: 'var(--loss-text)',
          soft: 'var(--loss-soft)',
        },
        warn: {
          DEFAULT: 'var(--warn)',
          text: 'var(--warn-text)',
          soft: 'var(--warn-soft)',
        },
      },
      fontFamily: {
        sans: [
          '"Plus Jakarta Sans"',
          'Inter',
          'system-ui',
          '-apple-system',
          'BlinkMacSystemFont',
          '"Segoe UI"',
          'Roboto',
          'sans-serif',
        ],
        mono: [
          '"JetBrains Mono"',
          '"SF Mono"',
          'ui-monospace',
          'SFMono-Regular',
          'Menlo',
          'Monaco',
          'Consolas',
          'monospace',
        ],
      },
      borderRadius: {
        sm: 'var(--radius-sm)',
        md: 'var(--radius-md)',
        well: 'var(--radius-well)',
        lg: 'var(--radius-lg)',
        vessel: 'var(--radius-vessel)',
        xl: 'var(--radius-xl)',
        sheet: 'var(--radius-sheet)',
        pill: 'var(--radius-pill)',
      },
      boxShadow: {
        card: 'var(--shadow-card)',
        vessel: 'var(--shadow-vessel)',
        orb: 'var(--shadow-orb)',
        dock: 'var(--shadow-dock)',
        overlay: 'var(--shadow-overlay)',
      },
      letterSpacing: {
        editorial: '-0.02em',
      },
    },
  },
  plugins: [],
};

export default config;

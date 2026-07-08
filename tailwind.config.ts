import type { Config } from 'tailwindcss';

// Stripe-inspired tokens (mirrors agentic_asset/DESIGN.md). Creative-studio uses
// the same palette so both apps feel like one product family.
const config: Config = {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        accent: {
          DEFAULT: '#533afd',
          hover: '#665efd',
          focus: '#4434d4',
          press: '#2e2b8c',
          soft: '#665efd',
          bg: 'rgba(83,58,253,0.08)',
        },
        teal: { DEFAULT: '#13b3a6', bg: 'rgba(19,179,166,0.1)' },
        canvas: '#ffffff',
        surface: { 1: '#f6f9fc', 2: '#ffffff', 3: '#eef3f9', 4: '#e3e8ee' },
        ink: { DEFAULT: '#0d253d', muted: '#273951', subtle: '#64748d', tertiary: '#94a3b8' },
        hairline: { DEFAULT: '#e3e8ee', strong: '#cbd5e1' },
        success: '#27a644',
        danger: '#ea2261',
        warning: '#f59e0b',
      },
      fontFamily: {
        sans: ['-apple-system', 'BlinkMacSystemFont', '"SF Pro Display"', '"SF Pro Text"', 'system-ui', 'Segoe UI', 'Roboto', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', '"SF Mono"', 'Menlo', 'Consolas', 'monospace'],
      },
      borderRadius: { xs: '4px', sm: '6px', md: '8px', lg: '12px', xl: '16px', '2xl': '20px' },
      boxShadow: {
        elev1: '0 1px 2px rgba(13,37,61,0.04), 0 2px 4px rgba(13,37,61,0.04)',
        elev2: '0 4px 12px rgba(13,37,61,0.06), 0 12px 32px rgba(13,37,61,0.06)',
        elev3: '0 8px 32px rgba(13,37,61,0.10), 0 24px 64px rgba(13,37,61,0.08)',
      },
    },
  },
  plugins: [],
};

export default config;

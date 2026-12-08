import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      screens: {
        // phones in landscape and small tablets get the tablet layout from 768 px (md)
        xs: '420px',
      },
      colors: {
        ink: '#000000',
        coal: { DEFAULT: '#0B0B0B', light: '#161616', line: '#262626' },
        // brand: one red on black and white (design 20, "Pure Mono"); the class name `pulse` is kept so every screen picks it up
        pulse: { DEFAULT: '#FF2D2D', soft: '#FF7A7A', deep: '#C81E1E' },
        gold: { DEFAULT: '#FF2D2D', soft: '#FF7A7A', deep: '#C81E1E' },
        rose: { DEFAULT: '#FF5A5A', soft: '#FF9A9A' },
        muted: '#8A8A8A',
        /** The colour of the song that is playing (falls back to the brand pulse). See globals.css. */
        dyn: 'rgb(var(--dyn-r) var(--dyn-g) var(--dyn-b) / <alpha-value>)',
      },
      fontFamily: {
        sans: ['var(--font-sans)', 'Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'Noto Sans', 'sans-serif'],
        display: ['var(--font-display)', 'var(--font-sans)', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        glow: '0 10px 40px -12px rgb(var(--dyn-r) var(--dyn-g) var(--dyn-b) / 0.55)',
        'glow-lg': '0 30px 90px -20px rgb(var(--dyn-r) var(--dyn-g) var(--dyn-b) / 0.65)',
        lift: '0 22px 50px -24px rgba(0,0,0,0.95)',
        dock: '0 -1px 0 0 rgba(255,255,255,0.06) inset, 0 24px 60px -20px rgba(0,0,0,0.9)',
      },
      borderRadius: {
        '4xl': '2rem',
      },
      keyframes: {
        'slide-up': { from: { transform: 'translateY(100%)' }, to: { transform: 'translateY(0)' } },
        'fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
        'fade-up': { from: { opacity: '0', transform: 'translateY(10px)' }, to: { opacity: '1', transform: 'translateY(0)' } },
        'pop-in': { '0%': { opacity: '0', transform: 'scale(0.94)' }, '100%': { opacity: '1', transform: 'scale(1)' } },
        eq: { '0%,100%': { transform: 'scaleY(0.3)' }, '50%': { transform: 'scaleY(1)' } },
        shimmer: { from: { backgroundPosition: '200% 0' }, to: { backgroundPosition: '-200% 0' } },
        // lub-dub: two quick beats, then a rest, like a real heart
        beat: { '0%,100%': { transform: 'scale(1)' }, '14%': { transform: 'scale(1.09)' }, '28%': { transform: 'scale(1)' }, '42%': { transform: 'scale(1.06)' }, '70%': { transform: 'scale(1)' } },
        ripple: { '0%': { opacity: '0.55', transform: 'scale(1)' }, '100%': { opacity: '0', transform: 'scale(1.35)' } },
        'pulse-ring': { '0%': { boxShadow: '0 0 0 0 rgb(var(--dyn-r) var(--dyn-g) var(--dyn-b) / 0.5)' }, '100%': { boxShadow: '0 0 0 16px rgb(var(--dyn-r) var(--dyn-g) var(--dyn-b) / 0)' } },
        breathe: { '0%,100%': { transform: 'scale(1)' }, '50%': { transform: 'scale(1.02)' } },
        spin: { to: { transform: 'rotate(360deg)' } },
        float: { '0%,100%': { transform: 'translate3d(0,0,0)' }, '50%': { transform: 'translate3d(0,-12px,0)' } },
      },
      animation: {
        'slide-up': 'slide-up 0.34s cubic-bezier(0.2,0.8,0.2,1)',
        'fade-in': 'fade-in 0.2s ease-out',
        // backwards, not both: a transform left on the page after the animation would pin `position: fixed` boxes (the DJ page's floating YouTube video) to the page instead of the screen
        'fade-up': 'fade-up 0.32s cubic-bezier(0.2,0.8,0.2,1) backwards',
        'pop-in': 'pop-in 0.22s cubic-bezier(0.2,0.8,0.2,1) both',
        eq: 'eq 0.9s ease-in-out infinite',
        shimmer: 'shimmer 1.6s linear infinite',
        beat: 'beat 1.1s ease-in-out infinite',
        ripple: 'ripple 2.2s cubic-bezier(0.2,0.6,0.3,1) infinite',
        'pulse-ring': 'pulse-ring 1.8s cubic-bezier(0.2,0.8,0.2,1) infinite',
        breathe: 'breathe 5s ease-in-out infinite',
        'spin-slow': 'spin 14s linear infinite',
        float: 'float 7s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};

export default config;

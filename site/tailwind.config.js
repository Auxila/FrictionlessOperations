/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/**/*.html', './src/js/**/*.js'], // JS toggles classes (hidden, flex, open, visible…)
  theme: {
    extend: {
      fontFamily: { sans: ['"DM Sans"', 'sans-serif'], serif: ['"Playfair Display"', 'serif'] },
      colors: { brand: { navy: '#0f172a', gold: '#d4af37', goldText: '#8a6d1c', light: '#f8fafc', gray: '#475569' } },
      opacity: { 6: '0.06', 8: '0.08' }, // border-white/6 and /8 compiled to nothing under the Play CDN config
    },
  },
  plugins: [],
};

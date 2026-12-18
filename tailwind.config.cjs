/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/renderer/**/*.{ts,tsx,html}'],
  theme: {
    extend: {
      colors: {
        navy: { DEFAULT: '#142B45', dark: '#1D3855' },
        cream: '#F7F5EF',
        line: '#E5E7EB',
        accent: '#6686A6',
        charcoal: '#2B2F36',
        danger: '#9B2C2C',
      },
      fontFamily: {
        sans: ['system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
      },
    },
  },
  plugins: [],
};

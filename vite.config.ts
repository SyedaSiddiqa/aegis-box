import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import path from 'path';

// Builds the renderer to dist/renderer (index.html + assets/). Electron serves that folder
// through the app:// scheme, so the CSP can forbid inline scripts and styles.
export default defineConfig({
  root: 'src/renderer',
  base: './',
  plugins: [react()],
  css: {
    postcss: {
      plugins: [
        tailwindcss({ config: path.resolve(__dirname, 'tailwind.config.cjs') }),
        autoprefixer(),
      ],
    },
  },
  build: {
    outDir: '../../dist/renderer',
    emptyOutDir: true,
  },
});

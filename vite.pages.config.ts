import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/postcss';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const fromRoot = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// Static, browser-only build for GitHub Pages.
export default defineConfig({
  root: fromRoot('./static-site'),
  base: process.env.PAGES_BASE ?? '/sketchspace/',
  publicDir: fromRoot('./public'),
  resolve: {
    alias: [
      { find: 'next/dynamic', replacement: fromRoot('./static-site/next-dynamic.tsx') },
      { find: /^@\//, replacement: fromRoot('./') },
    ],
  },
  css: { postcss: { plugins: [tailwindcss()] } },
  plugins: [react()],
  build: { outDir: fromRoot('./dist-pages'), emptyOutDir: true },
});

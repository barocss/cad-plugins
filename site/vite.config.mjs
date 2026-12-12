import { defineConfig } from 'vite';

export default defineConfig({
  base: process.env.SITE_BASE || './',
  publicDir: 'public',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});

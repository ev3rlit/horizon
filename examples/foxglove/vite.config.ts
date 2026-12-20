import { defineConfig } from 'vite'
export default defineConfig({
  base: './',
  server: { fs: { allow: ['../..'] } },
  build: { assetsInlineLimit: 100000, target: 'es2022', chunkSizeWarningLimit: 1200 },
})

import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'
import viewer from '../rendering/viewer/vite.config.ts'

// Use the same source entries as the engine viewer on both backends.
export default defineConfig({
  base: './',
  resolve: viewer.resolve,
  server: { fs: { allow: [fileURLToPath(new URL('../../', import.meta.url))] } },
  build: {
    target: 'es2023',
    outDir: '../../artifacts/passage',
    emptyOutDir: true,
    chunkSizeWarningLimit: 2000,
  },
})

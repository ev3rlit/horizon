import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'
import viewer from '../viewer/vite.config.ts'
const path = (file: string) => fileURLToPath(new URL(file, import.meta.url))
export default defineConfig({
  root: path('.'),
  base: './',
  resolve: viewer.resolve,
  server: { host: '127.0.0.1', port: 5191, strictPort: true, fs: { allow: [path('../../../')] } },
  build: { target: 'esnext', outDir: path('../../../artifacts/spatial-scan'), emptyOutDir: true },
})

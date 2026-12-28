import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const fromHere = (path: string) => fileURLToPath(new URL(path, import.meta.url))
export default defineConfig({
  root: fromHere('.'),
  base: './',
  plugins: [react()],
  cacheDir: fromHere('../../../node_modules/.vite-red-mesa'),
  resolve: { tsconfigPaths: true, alias: [{ find: /^three$/, replacement: 'three/webgpu' }] },
  server: { host: '127.0.0.1', port: 4185, strictPort: true, fs: { allow: [fromHere('../../../')] } },
  build: {
    target: 'esnext',
    chunkSizeWarningLimit: 2500,
    outDir: fromHere('../../../artifacts/red-mesa/example'),
    emptyOutDir: true,
  },
})

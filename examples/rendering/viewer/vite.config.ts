import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const source = (path: string) =>
  fileURLToPath(new URL(`../../../packages/rendering/src/${path}`, import.meta.url))
const entries = {
  '': 'index.ts',
  '/features': 'features/index.ts',
  '/lighting': 'lighting/index.ts',
  '/material': 'features/material/index.ts',
  '/host': 'host/index.ts',
  '/webgpu': 'device/webgpu/index.ts',
  '/webgl2': 'device/webgl2/index.ts',
}
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: './',
  resolve: {
    // Exact names, because the first one is the start of all others.
    alias: Object.entries(entries).map(([name, path]) => ({
      find: new RegExp(`^@everlight/rendering${name}$`),
      replacement: source(path),
    })),
  },
  server: {
    port: 5192,
    fs: { allow: ['../../..'] },
    // An isolated page gets GPU times in finer steps.
    headers: {
      'cross-origin-opener-policy': 'same-origin',
      'cross-origin-embedder-policy': 'require-corp',
    },
  },
  build: {
    target: 'es2023',
    outDir: '../../../artifacts/rendering/viewer',
    emptyOutDir: true,
    chunkSizeWarningLimit: 2000,
  },
})

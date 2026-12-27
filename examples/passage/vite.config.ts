import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'
import joint from '../rendering/tsconfig.joint.json' with { type: 'json' }

// Use the same source entries as the engine viewer on both backends.
export default defineConfig({
  base: './',
  resolve: {
    alias: Object.entries(joint.compilerOptions.paths).map(([id, [entry]]) => ({
      find: new RegExp('^' + id + '$'),
      replacement: fileURLToPath(new URL(entry, import.meta.url)),
    })),
  },
  server: { fs: { allow: [fileURLToPath(new URL('../../', import.meta.url))] } },
  build: {
    target: 'es2023',
    outDir: '../../artifacts/passage',
    emptyOutDir: true,
    chunkSizeWarningLimit: 2000,
  },
})

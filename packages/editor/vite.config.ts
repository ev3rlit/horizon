import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url))
export default defineConfig({
  root: path('.'),
  base: './',
  cacheDir: path('node_modules/.vite-editor'),
  plugins: [
    react(),
    {
      name: 'editor-dev-policy',
      apply: 'serve',
      transformIndexHtml(html) {
        return html
          .replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")
          .replace("connect-src 'self'", "connect-src 'self' ws://127.0.0.1:* ws://localhost:*")
      },
    },
  ],
  resolve: { alias: [{ find: /^three$/, replacement: 'three/webgpu' }] },
  worker: { format: 'es' },
  assetsInclude: ['**/*.r16.gz'],
  server: {
    host: '127.0.0.1',
    port: 5743,
    strictPort: true,
    open: false,
    fs: { allow: [path('../..')] },
  },
  build: {
    target: 'esnext',
    outDir: path('dist'),
    chunkSizeWarningLimit: 2500,
    // The renderer imports this static archive as a data URL. Cache it
    // separately from the engine code, keeping their import contract intact.
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [{ name: 'alpine-archive', test: /[\\/]assets[\\/]alpine[\\/]crags\.bin\?/ }],
        },
      },
    },
  },
})

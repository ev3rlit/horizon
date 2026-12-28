import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'
import viewer from '../viewer/vite.config'
const url = (s: string) => fileURLToPath(new URL(s, import.meta.url))
export default defineConfig({
  root: url('../../'),
  plugins: [
    {
      name: 'demo-index',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.url === '/') {
            res.writeHead(302, { Location: '/rendering/demos/' })
            res.end()
            return
          }
          next()
        })
      },
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'index.html',
          source:
            '<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=./rendering/demos/"><a href="./rendering/demos/">Graphics v1</a>',
        })
      },
    },
  ],
  base: './',
  resolve: {
    alias: [
      ...(viewer.resolve!.alias as { find: RegExp; replacement: string }[]),
      {
        find: /^@everlight\/rendering\/integration$/,
        replacement: url('../../../packages/rendering/src/integration/index.ts'),
      },
      {
        find: /^@everlight\/rendering\/device$/,
        replacement: url('../../../packages/rendering/src/backend.ts'),
      },
    ],
  },
  server: {
    ...viewer.server,
    fs: { allow: [url('../../../')] },
    host: '127.0.0.1',
    strictPort: true,
    port: 5198,
  },
  build: {
    target: 'es2023',
    outDir: url('../../../artifacts/demos'),
    emptyOutDir: true,
    chunkSizeWarningLimit: 3000,
    rollupOptions: {
      input: [
        url('./index.html'),
        url('../../passage/index.html'),
        url('../valley/index.html'),
        url('../meadow/index.html'),
      ],
    },
  },
})

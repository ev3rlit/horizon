import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'
import viewer from '../viewer/vite.config.ts'
import passage from '../../passage/vite.config.ts'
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
  // D13 and the gallery share the joint source entries, including the
  // traveller's rig, skinning and spatial dependencies in a fresh worktree.
  resolve: passage.resolve,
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
        url('../basalt/index.html'),
        url('../seoul-night/index.html'),
        url('../radiance-band/index.html'),
        url('../copperbend/index.html'),
      ],
    },
  },
})

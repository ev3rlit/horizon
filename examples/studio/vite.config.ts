import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

const page = (name: string) => fileURLToPath(new URL(name, import.meta.url))
// The development server runs from the repository root, so engine sources and
// the demo share one origin. Builds use this folder as their root.
export default defineConfig({
  base: './',
  resolve: { alias: [{ find: /^three$/, replacement: 'three/webgpu' }] },
  worker: { format: 'es' },
  assetsInclude: ['**/*.r16.gz'],
  plugins: [
    react(),
    {
      name: 'everlight-dev-policy',
      apply: 'serve',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const url = req.url ?? ''
          if (!/^\/(\?|$)/.test(url)) return next()
          res.writeHead(302, { Location: '/examples/studio/index.html' + url.slice(1) }).end()
        })
      },
      transformIndexHtml(html) {
        return html
          .replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")
          .replace("connect-src 'self'", "connect-src 'self' ws://127.0.0.1:* ws://localhost:*")
      },
    },
  ],
  build: {
    rolldownOptions: {
      input: {
        studio: page('index.html'),
        player: page('player.html'),
        meridian: page('meridian.html'),
      },
    },
    target: 'esnext',
    chunkSizeWarningLimit: 2300,
  },
  server: { strictPort: true },
})

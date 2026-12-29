import { defineConfig, normalizePath, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tsconfig from '../../tsconfig.json' with { type: 'json' }
import { fileURLToPath } from 'node:url'
import { relative, resolve } from 'node:path'
import { readLive } from '../../scripts/live/client.mjs'
import { liveModelId } from './src/live/models'

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url))
// Inspect the resolved graph, including worker builds and Vite's browser
// stubs. A transitive host import must fail the build before distribution.
const browserOnly = (): Plugin => ({
  name: 'editor-browser-only',
  apply: 'build',
  generateBundle() {
    for (const name of this.getModuleIds()) {
      const id = name.replaceAll('\\', '/')
      if (
        /^(node:|electron($|\/))|__vite-browser-external|\/node_modules\/electron\/|\/desktop\/[^/]+\.cjs$/.test(
          id,
        )
      )
        this.error('데스크톱 의존성이 웹 모듈에 포함되었습니다. ' + name)
    }
  },
})
// Spellimals uses the WebGL renderer and its PMREM generator. Keep the
// editor's WebGPU entry point for the rest of the application and workers.
const gameViewport = normalizePath(path('../../examples/spellimals/viewport.ts'))
const threeBackend = (): Plugin => ({
  name: 'editor-three-backend',
  enforce: 'pre',
  resolveId(source, importer, options) {
    if (source !== 'three' || normalizePath(importer ?? '') === gameViewport) return null
    return this.resolve('three/webgpu', importer, { ...options, skipSelf: true })
  },
})

export default defineConfig({
  root: path('.'),
  base: './',
  cacheDir: path('node_modules/.vite-editor'),
  plugins: [
    react(),
    {
      name: 'editor-live-ticket',
      apply: 'serve',
      transformIndexHtml() {
        if (!process.env.LIVE_SESSION) return []
        // Only advertise the profile. The capability and its location stay in the launcher.
        return [
          {
            tag: 'meta',
            attrs: {
              name: 'everlight-live',
              content: process.env.LIVE_PROFILE === 'canvas' ? 'canvas' : 'editor-game',
              'data-model': liveModelId(process.env.LIVE_MODEL),
            },
          },
        ]
      },
      configureServer(server) {
        const descriptor = process.env.LIVE_SESSION
        if (!descriptor) return
        const project = path('../..')
        const file = relative(project, resolve(project, descriptor))
        server.middlewares.use('/api/live-ticket', async (req, res) => {
          const { origin, host } = req.headers
          const address = server.httpServer?.address()
          res.setHeader('Cache-Control', 'no-store')
          if (
            !address ||
            typeof address === 'string' ||
            req.method !== 'POST' ||
            req.url !== '/' ||
            host !== '127.0.0.1:' + address.port ||
            origin !== 'http://' + host ||
            req.socket.remoteAddress !== '127.0.0.1' ||
            req.headers['sec-fetch-site'] !== 'same-origin'
          ) {
            res.writeHead(403).end()
            return
          }
          try {
            const config = await readLive(file, project)
            if (!config.endpoints.http || !config.endpoints.ws) throw Error('live.transportUnavailable')
            const response = await fetch('http://127.0.0.1:' + config.endpoints.http + '/api/live', {
              method: 'POST',
              redirect: 'error',
              signal: AbortSignal.timeout(5000),
              headers: { authorization: 'Bearer ' + config.token, 'content-type': 'application/json' },
              body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'live.ticket', params: { origin } }),
            })
            const { result } = (await response.json()) as { result?: { ticket: string; port: number } }
            if (!result?.ticket || result.port !== config.endpoints.ws) throw Error('live.unavailable')
            res
              .writeHead(200, { 'Content-Type': 'application/json' })
              .end(JSON.stringify({ ticket: result.ticket, port: result.port }))
          } catch {
            res.writeHead(503).end()
          }
        })
      },
    },
    threeBackend(),
    browserOnly(),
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
  resolve: {
    // Workers can import examples outside the editor tsconfig. Resolve exact
    // workspace exports there too, leaving wildcard paths to Vite.
    tsconfigPaths: true,
    alias: Object.entries(tsconfig.compilerOptions.paths)
      .filter(([name]) => !name.includes('*'))
      .map(([name, [file]]) => ({
        find: new RegExp('^' + name + '$'),
        replacement: path('../../' + file),
      })),
  },
  worker: { format: 'es', plugins: () => [threeBackend(), browserOnly()] },
  assetsInclude: ['**/*.r16.gz'],
  server: {
    host: '127.0.0.1',
    port: 5743,
    strictPort: true,
    open: false,
    fs: {
      allow: [path('../..')],
      deny: [
        '.env',
        '.env.*',
        '*.{crt,pem}',
        '**/.git/**',
        '**/.everlight-live-*/**',
        '**/.everlight-exports/**',
      ],
    },
  },
  build: {
    target: 'esnext',
    outDir: path('dist'),
    chunkSizeWarningLimit: 2500,
    // GLTFLoader fetches its input. Keep these local meshes readable in a file:// ASAR.
    assetsInlineLimit(file) {
      if (/[\\/]spellimals[\\/]art[\\/](animals|nature)\.glb$/.test(file)) return true
    },
    // The renderer imports this static archive as a data URL. Cache it
    // separately from the engine code, keeping their import contract intact.
    rolldownOptions: {
      input: { index: path('index.html'), continuous: path('continuous.html') },
      output: {
        codeSplitting: {
          groups: [
            { name: 'spellimals-nature', test: /[\\/]spellimals[\\/]art[\\/]nature\.glb/ },
            { name: 'spellimals-animals', test: /[\\/]spellimals[\\/]art[\\/]animals\.glb/ },
            { name: 'alpine-archive', test: /[\\/]assets[\\/]alpine[\\/]crags\.bin\?/ },
          ],
        },
      },
    },
  },
})

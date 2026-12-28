import { defineConfig, normalizePath, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tsconfig from '../../tsconfig.json' with { type: 'json' }
import { fileURLToPath } from 'node:url'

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
    fs: { allow: [path('../..')] },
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

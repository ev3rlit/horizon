import { defineConfig, type Plugin } from 'vite'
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
export default defineConfig({
  root: path('.'),
  base: './',
  cacheDir: path('node_modules/.vite-editor'),
  plugins: [
    react(),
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
    alias: [
      { find: /^three$/, replacement: 'three/webgpu' },
      ...Object.entries(tsconfig.compilerOptions.paths).map(([name, [file]]) => ({
        find: new RegExp('^' + name + '$'),
        replacement: path('../../' + file),
      })),
    ],
  },
  worker: { format: 'es', plugins: () => [browserOnly()] },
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

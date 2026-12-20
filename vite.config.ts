import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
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
      transformIndexHtml(html) {
        return html
          .replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")
          .replace("connect-src 'self'", "connect-src 'self' ws://127.0.0.1:* ws://localhost:*")
      },
    },
  ],
  build: {
    rolldownOptions: {
      input: { studio: 'index.html', player: 'player.html', meridian: 'meridian.html' },
    },
    target: 'esnext',
    chunkSizeWarningLimit: 2300,
  },
  server: { strictPort: true },
})

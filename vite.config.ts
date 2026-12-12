import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({
  base: './',
  plugins: [
    react(),
    {
      name: 'astra-dev-policy',
      apply: 'serve',
      transformIndexHtml(html) {
        return html.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")
      },
    },
  ],
  build: {
    rolldownOptions: { input: { studio: 'index.html', player: 'player.html' } },
    target: 'esnext',
    chunkSizeWarningLimit: 2300,
  },
  server: { strictPort: true },
})

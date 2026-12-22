import { fileURLToPath } from 'node:url'
import { buildStandalone } from '../../scripts/standalone-game.mjs'

await buildStandalone({
  game: fileURLToPath(new URL('./', import.meta.url)),
  title: 'Foxglove',
  assets: ['@fontsource-variable/inter'],
  configFile: fileURLToPath(new URL('./vite.config.ts', import.meta.url)),
})

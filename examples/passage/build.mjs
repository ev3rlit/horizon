import { fileURLToPath } from 'node:url'
import { buildStandalone } from '../../scripts/standalone-game.mjs'

await buildStandalone({
  game: fileURLToPath(new URL('.', import.meta.url)),
  title: 'Passage',
  // Only the single-file edition needs the full score embedded in the script.
  assetsInlineLimit: (file) => file.endsWith('.wav') || undefined,
  configFile: fileURLToPath(new URL('./vite.config.ts', import.meta.url)),
})

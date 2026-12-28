import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { buildStandalone } from '../../../scripts/standalone-game.mjs'

const local = (relative) => fileURLToPath(new URL(relative, import.meta.url))
const studio = await readFile(local('../rally/lighting/studio.rgba16f.gz'))
process.env.GAME_OUT ??= local('../../../artifacts/pickup/standalone')
await buildStandalone({
  game: local('./'),
  title: 'Pickup',
  assets: ['@fontsource-variable/inter', '@fontsource/ibm-plex-mono'],
  localNotices: ['NOTICE.txt'],
  configFile: local('./vite.config.mts'),
  assetsInlineLimit: studio.length + 1,
})
const html = await readFile(join(process.env.GAME_OUT, 'Pickup.html'), 'utf8')
assert.ok(html.includes(studio.toString('base64')), 'Missing pinned studio archive')
assert.ok(html.includes('studio_small_09') && html.includes('id="licenses"'))
assert.doesNotMatch(html, /<script\b[^>]*\bsrc=|(?:src|href)="\.\/assets\//i)

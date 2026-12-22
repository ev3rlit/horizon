// Build independent examples through the same exports as a package consumer.
// Keep the compiler cache local to this game; no sibling game or root dist is read.
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import './prepare-engine.mjs'
import { buildStandalone } from './standalone-game.mjs'

const repo = fileURLToPath(new URL('../', import.meta.url))
const game = process.cwd()
const id = basename(game)
const entry = await readFile(join(game, 'package.json'), 'utf8').then(JSON.parse)
const title = entry.standalone
if (!/^[A-Z][A-Za-z]*$/.test(title) || title.toLowerCase() !== id)
  throw Error('Run this script from an example with a matching standalone title')

if (process.argv[2] === 'build') {
  execFileSync(
    process.execPath,
    [join(repo, 'node_modules/typescript/bin/tsc'), '-p', join(game, 'tsconfig.json'), '--noEmit'],
    { stdio: 'inherit' },
  )
  await buildStandalone({ game, title, localNotices: entry.localNotices })
}

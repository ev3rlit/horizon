// Build independent examples through the same exports as a package consumer.
// Keep the compiler cache local to this game; no sibling game or root dist is read.
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync } from 'node:fs'
import { copyFile, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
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

// Install only the distribution. The game and the kit must resolve the
// same peer engine (a source symlink would resolve the kit's test engine).
if (entry.dependencies?.['@everlight/compose'] === 'file:../../packages/compose') {
  const source = join(repo, 'packages/compose')
  const target = join(game, 'node_modules/@everlight/compose')
  const marker = join(target, '.everlight-example')
  if (!existsSync(target) || (!lstatSync(target).isSymbolicLink() && existsSync(marker))) {
    execFileSync('npm', ['run', 'build'], { cwd: source, stdio: 'inherit' })
    await mkdir(target, { recursive: true })
    await writeFile(marker, 'Generated from the local composition package.\n')
    // Drop removed exports from the generated distribution on upgrades.
    await rm(join(target, 'dist'), { recursive: true, force: true })
    await cp(join(source, 'dist'), join(target, 'dist'), { recursive: true })
    await copyFile(join(source, 'package.json'), join(target, 'package.json'))
  }
}

if (process.argv[2] === 'build') {
  execFileSync(
    process.execPath,
    [join(repo, 'node_modules/typescript/bin/tsc'), '-p', join(game, 'tsconfig.json'), '--noEmit'],
    { stdio: 'inherit' },
  )
  await buildStandalone({ game, title, localNotices: entry.localNotices })
}

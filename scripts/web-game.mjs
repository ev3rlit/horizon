// Build independent examples through the same exports as a package consumer.
// Keep the compiler cache local to this game; no sibling game or root dist is read.
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildStandalone } from './standalone-game.mjs'

const repo = fileURLToPath(new URL('../', import.meta.url))
const game = process.cwd()
const id = basename(game)
const entry = await readFile(join(game, 'package.json'), 'utf8').then(JSON.parse)
const title = entry.standalone
if (!/^[A-Z][A-Za-z]*$/.test(title) || title.toLowerCase() !== id)
  throw Error('Run this script from an example with a matching standalone title')
const text = (file) => readFile(file, 'utf8')
const compile = (...args) =>
  execFileSync(process.execPath, [join(repo, 'node_modules/typescript/bin/tsc'), ...args], {
    stdio: 'inherit',
  })
async function prepare() {
  const { name, version, type, exports } = JSON.parse(await text(join(repo, 'package.json')))
  const folder = join(game, 'node_modules', name)
  const managed = join(folder, '.everlight-example')
  // Respect an existing external installation or workspace link.
  if (existsSync(folder) && (lstatSync(folder).isSymbolicLink() || !existsSync(managed))) return
  await mkdir(folder, { recursive: true })
  await writeFile(managed, 'Generated from the local core with the public package exports.\n')
  compile(
    '-p',
    join(repo, 'tsconfig.core.json'),
    '--outDir',
    join(folder, 'dist/core'),
    '--incremental',
    '--tsBuildInfoFile',
    join(folder, 'cache.tsbuildinfo'),
  )
  await writeFile(
    join(folder, 'package.json'),
    JSON.stringify({ name, version, type, exports, private: true }, null, 2) + '\n',
  )
}
await prepare()
if (process.argv[2] === 'build') {
  compile('-p', join(game, 'tsconfig.json'), '--noEmit')
  await buildStandalone({ game, title, localNotices: entry.localNotices })
}

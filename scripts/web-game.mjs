// Build independent examples through the same exports as a package consumer.
// Keep the compiler cache local to this game; no sibling game or root dist is read.
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync } from 'node:fs'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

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
async function notices(modules) {
  const licenses = [await text(join(repo, 'src/engine/gameplay/abilities/UNICODE-LICENSE.txt'))]
  const packages = new Set()
  for (const path of modules) {
    const name = path.replaceAll('\\', '/').split('/node_modules/').at(-1)
    if (name === path || !path.includes('node_modules') || name.startsWith('everlight-engine/')) continue
    packages.add(
      name
        .split('/')
        .slice(0, name.startsWith('@') ? 2 : 1)
        .join('/'),
    )
  }
  for (const name of [...packages].sort()) {
    const folder = join(repo, 'node_modules', name)
    const license = (await readdir(folder)).find((f) => /^licen[cs]e(\.md|\.txt)?$/i.test(f))
    if (!license) throw Error('Missing license for ' + name)
    licenses.push(name + '\n' + (await text(join(folder, license))))
    if (name === 'temporal-polyfill') licenses.push('IANA time zone data · Public domain')
  }
  return licenses.join('\n\n')
}
async function bundle() {
  compile('-p', join(game, 'tsconfig.json'), '--noEmit')
  const outDir = resolve(process.env.GAME_OUT || join(repo, 'artifacts', id))
  const result = await build({
    root: game,
    configFile: false,
    base: './',
    build: {
      target: 'es2022',
      outDir,
      emptyOutDir: false,
      assetsInlineLimit: 2000000,
      chunkSizeWarningLimit: 1200,
    },
  })
  const chunks = [result]
    .flat()
    .flatMap((r) => r.output)
    .filter((f) => f.type === 'chunk')
  if (chunks.length !== 1) throw Error('The offline game requires a single script')
  const notice = await notices(Object.keys(chunks[0].modules))
  const page = await text(join(outDir, 'index.html'))
  const tag = page.match(/<script[^>]*src="([^"]+)"[^>]*><\/script>/)
  const sheet = page.match(/<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/)
  if (!tag || !sheet) throw Error('Missing game bundle or stylesheet')
  const js = await text(join(outDir, tag[1]))
  const css = await text(join(outDir, sheet[1]))
  const html = page
    .replace(
      tag[0],
      () => '<script type="module">' + js.replace(/<\/script/gi, '<\\/script') + '</script>',
    )
    .replace(sheet[0], () => '<style>' + css + '</style>')
    .replace(
      '</body>',
      () =>
        '<template id="licenses">' +
        notice.replaceAll('&', '&amp;').replaceAll('<', '&lt;') +
        '</template></body>',
    )
  if (/(?:href|src)="\.\/assets\/|url\(\.?\.?\//.test(html))
    throw Error('External assets in standalone game')
  await writeFile(join(outDir, 'THIRD-PARTY-NOTICES.txt'), notice)
  await writeFile(join(outDir, title + '.html'), html)
}
await prepare()
if (process.argv[2] === 'build') await bundle()

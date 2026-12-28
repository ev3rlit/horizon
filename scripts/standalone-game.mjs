// Package a regular Vite site and a single offline file with identical code.
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const repo = fileURLToPath(new URL('../', import.meta.url))
const text = (file) => readFile(file, 'utf8')

async function notices(modules, assets) {
  const licenses = [await text(join(repo, 'packages/engine/src/gameplay/abilities/UNICODE-LICENSE.txt'))]
  // CSS resources (e.g. inline fonts) are not necessarily chunk modules.
  const packages = new Map(assets.map((name) => [join(repo, 'node_modules', name), name]))
  for (const id of modules) {
    const path = id.replaceAll('\\', '/')
    const marker = '/node_modules/'
    const cut = path.lastIndexOf(marker)
    if (cut < 0) continue
    const start = cut + marker.length
    const rest = path.slice(start)
    const name = rest
      .split('/')
      .slice(0, rest.startsWith('@') ? 2 : 1)
      .join('/')
    if (name === 'everlight-engine' || name === '@everlight/compose') continue
    packages.set(path.slice(0, start) + name, name)
  }
  for (const [folder, name] of [...packages].sort()) {
    const license = (await readdir(folder)).find((f) => /^licen[cs]e(\.md|\.txt)?$/i.test(f))
    if (!license) throw Error('Missing license for ' + name)
    licenses.push(name + '\n' + (await text(join(folder, license))))
    if (name === 'temporal-polyfill') licenses.push('IANA time zone data · Public domain')
  }
  return licenses.join('\n\n')
}

export async function buildStandalone({
  game,
  title,
  assets = [],
  localNotices = [],
  configFile = false,
  assetsInlineLimit = 2000000,
}) {
  const id = basename(game)
  if (!/^[A-Z][A-Za-z]*$/.test(title) || title.toLowerCase() !== id)
    throw Error('Run this script from an example with a matching standalone title')
  const outDir = resolve(process.env.GAME_OUT || join(repo, 'artifacts', id))
  const result = await build({
    root: game,
    configFile,
    base: './',
    build: {
      target: 'es2022',
      outDir,
      emptyOutDir: false,
      assetsInlineLimit,
      chunkSizeWarningLimit: 1200,
    },
  })
  const chunks = [result]
    .flat()
    .flatMap((r) => r.output)
    .filter((f) => f.type === 'chunk')
  if (chunks.length !== 1) throw Error('The offline game requires a single script')
  const notice = [
    await notices(Object.keys(chunks[0].modules), assets),
    ...(await Promise.all(localNotices.map((file) => text(join(game, file))))),
  ].join('\n\n')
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

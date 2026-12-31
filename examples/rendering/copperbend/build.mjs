import { build } from 'esbuild'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const here = fileURLToPath(new URL('.', import.meta.url))
export const output = fileURLToPath(new URL('../../../artifacts/copperbend/', import.meta.url))
const inline = {
  name: 'copperbend-source',
  setup(api) {
    // Vite understands ?inline. The single-file build must also work offline under file://.
    api.onResolve({ filter: /\?inline$/ }, (args) => ({
      path: resolve(args.resolveDir, args.path.slice(0, -7)),
      namespace: 'plant',
    }))
    api.onLoad({ filter: /.*/, namespace: 'plant' }, async (args) => ({
      contents: await readFile(args.path),
      loader: 'dataurl',
    }))
    api.onResolve({ filter: /\?raw$/ }, (args) => ({
      path: resolve(args.resolveDir, args.path.slice(0, -4)),
      namespace: 'source',
    }))
    api.onLoad({ filter: /.*/, namespace: 'source' }, async (args) => ({
      contents: await readFile(args.path, 'utf8'),
      loader: 'text',
    }))
  },
}
export async function bundle() {
  await mkdir(output, { recursive: true })
  const source = await readFile(join(here, 'index.html'), 'utf8')
  const res = await build({
    entryPoints: [join(here, 'main.ts')],
    tsconfig: join(here, '../tsconfig.json'),
    bundle: true,
    minify: true,
    plugins: [inline],
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    write: false,
    logOverride: { 'duplicate-object-key': 'silent' },
  })
  const js = res.outputFiles[0].text.replaceAll(/<\/script/gi, '<\\/script')
  const html = source.replace(
    '<script type="module" src="./main.ts"></script>',
    () => '<script>' + js + '</script>',
  )
  const file = join(output, 'index.html')
  await writeFile(file, html)
  for (const [name, view] of [
    ['grassland', 8],
    ['woodland', 5],
    ['watershed', 9],
    ['forest', 10],
  ])
    await writeFile(
      join(output, name + '.html'),
      html.replace('<div id="viewer">', '<div id="viewer" data-view="' + view + '" data-play="1">'),
    )
  return pathToFileURL(file).href
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(await bundle())

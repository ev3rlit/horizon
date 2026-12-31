import { build } from 'esbuild'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { bake } from './bake.ts'
import { bakeAbilities, giraffeAbilities, servingsPerAdult } from './abilities.ts'
import { fullWind, windSource } from './wind.ts'

const file = (name) => new URL(name, import.meta.url)

// Preparing both files in memory also lets a verification build run without
// overwriting the last published game or relying on stale generated wind.
export async function assemble(servings = servingsPerAdult, mode = 'selected') {
  const start = performance.now()
  const abilities = bakeAbilities(servings, mode === 'full' ? giraffeAbilities(servings) : undefined)
  const table = performance.now()
  const generated = windSource(mode === 'full' ? fullWind() : undefined)
  const wind = performance.now()
  const animal = await bake(servings, abilities)
  const generationMs = { table: table - start, wind: wind - table, model: performance.now() - wind }
  const { outputFiles, metafile } = await build({
    metafile: true,
    absWorkingDir: fileURLToPath(file('../../')),
    entryPoints: [fileURLToPath(file('main.js'))],
    bundle: true,
    minify: true,
    write: false,
    define: { MODEL: JSON.stringify(animal) },
    tsconfigRaw: {},
    alias: {
      '@everlight/trajectory/predict': fileURLToPath(
        import.meta.resolve('@everlight/trajectory/predict'),
      ),
    },
    plugins: [
      {
        name: 'wind',
        setup(ctx) {
          ctx.onResolve({ filter: /^\.\/wind\.generated\.js$/ }, () => ({
            path: fileURLToPath(file('wind.generated.js')),
          }))
          ctx.onLoad({ filter: /wind\.generated\.js$/ }, () => ({ contents: generated, loader: 'js' }))
        },
      },
    ],
    target: 'es2021',
  })
  const html = (await readFile(file('shell.html'), 'utf8')).replace(
    '/*GAME*/',
    () => outputFiles[0].text,
  )
  return { html, generated, animal, metafile, generationMs }
}

if (import.meta.main) {
  const { html, generated, metafile } = await assemble()
  const runtime = Object.keys(metafile.inputs).filter((path) => !path.startsWith('<'))
  console.log(
    'Browser modules',
    runtime.length,
    'Engine sources',
    runtime.filter((p) => p.startsWith('packages/')),
  )
  await writeFile(file('wind.generated.js'), generated)
  await writeFile(file('index.html'), html)
  console.log('index.html', Buffer.byteLength(html), 'bytes')
}

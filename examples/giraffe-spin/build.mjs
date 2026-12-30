import { build } from 'esbuild'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { bake } from './bake.ts'
import { windSource } from './wind.ts'

const file = (name) => new URL(name, import.meta.url)
const animal = await bake()
await writeFile(file('wind.generated.js'), windSource())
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
    '@everlight/trajectory/predict': fileURLToPath(import.meta.resolve('@everlight/trajectory/predict')),
  },
  target: 'es2021',
})
const runtime = Object.keys(metafile.inputs).filter((path) => !path.startsWith('<'))
console.log(
  'Browser modules',
  runtime.length,
  'Engine sources',
  runtime.filter((p) => p.startsWith('packages/')),
)
const html = (await readFile(file('shell.html'), 'utf8')).replace('/*GAME*/', () => outputFiles[0].text)
await writeFile(file('index.html'), html)
console.log('index.html', Buffer.byteLength(html), 'bytes')

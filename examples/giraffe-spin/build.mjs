import { build } from 'esbuild'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { bake } from './bake.ts'

const file = (name) => new URL(name, import.meta.url)
const animal = await bake()
const { outputFiles } = await build({
  entryPoints: [fileURLToPath(file('main.js'))],
  bundle: true,
  minify: true,
  write: false,
  define: { MODEL: JSON.stringify(animal) },
  tsconfigRaw: {},
  target: 'es2021',
})
const html = (await readFile(file('shell.html'), 'utf8')).replace('/*GAME*/', () => outputFiles[0].text)
await writeFile(file('index.html'), html)
console.log('index.html', Buffer.byteLength(html), 'bytes')

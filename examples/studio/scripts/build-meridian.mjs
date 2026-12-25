// Portable version of the WebGPU entry. No runtime CDN, server, or asset folder.
import { build } from 'vite'
import { dirname } from 'node:path'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const output = process.argv[2] ?? 'dist/meridian-offline.html'
const result = await build({
  configFile: false,
  build: {
    target: 'esnext',
    write: false,
    minify: true,
    lib: { entry: 'examples/studio/meridian/main.ts', formats: ['es'] },
  },
})
const chunks = (Array.isArray(result) ? result : [result]).flatMap((bundle) => bundle.output)
assert.equal(chunks.length, 1)
const chunk = chunks[0]
assert.equal(chunk.type, 'chunk')
assert.deepEqual(chunk.imports, [])
assert.deepEqual(chunk.dynamicImports, [])
assert(!Object.keys(chunk.modules).some((path) => path.includes('/three/')))
const source = await readFile('examples/studio/meridian.html', 'utf8')
const tag = '<script type="module" src="./meridian/main.ts"></script>'
assert(source.includes(tag))
await mkdir(dirname(output), { recursive: true })
await writeFile(
  output,
  source.replace(
    tag,
    () => '<script type="module">' + chunk.code.replace(/<\/script/gi, '<\\/script') + '</script>',
  ),
)
console.log(output)

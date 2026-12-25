// Bundle the comparison bench for local file:// use, including both CC0 scans.
import { build } from 'esbuild'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const entry = 'examples/studio/deformation/main.ts'
const { outputFiles, metafile } = await build({
  entryPoints: [entry],
  bundle: true,
  write: false,
  metafile: true,
  format: 'esm',
  loader: { '.jpg': 'dataurl', '.wgsl': 'text' },
  minify: true,
  target: 'es2022',
})
assert.equal(outputFiles.length, 1)
assert.deepEqual(Object.values(metafile.outputs)[0].imports, [])
assert(!Object.keys(metafile.inputs).some((p) => p.includes('node_modules/three/')))
const page = await readFile('examples/studio/deformation.html', 'utf8')
const notice = await readFile('examples/studio/assets/desert/NOTICE.txt', 'utf8')
const script = '<script type="module" src="./deformation/main.ts"></script>'
assert(page.includes(script))
const output = 'artifacts/terrain-deformation.html'
await mkdir('artifacts', { recursive: true })
await writeFile(
  output,
  page.replace(
    script,
    () =>
      '<!--\n' +
      notice +
      '\n-->\n<script type="module">' +
      outputFiles[0].text.replace(/<\/script/gi, '<\\/script') +
      '</script>',
  ),
)
console.log(output)

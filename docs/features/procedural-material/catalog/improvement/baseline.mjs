// Restore the execution sources used by 04A. This is a pure reverse delta against
// the selected candidate, with byte checks on both sides. No live source is patched.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync, existsSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { previousSource } from '../microstructure/versions.mjs'
import { hash, lines } from './reference.mjs'
import { planeExtent } from './extent.mjs'

const [root, action = 'restore', ...args] = process.argv.slice(2)
assert.ok(root && ['restore', 'verify', 'capture'].includes(action))
const base = resolve(root, 'baseline/work')
const here = fileURLToPath(new URL('./', import.meta.url))
const [info, ...delta] = lines('baseline.recipe.jsonl')
assert.equal(info.version, 'everlight-material-03-restore/1')
const table = 'examples/rendering/materials/catalog/data.ts'
const paths = ['tsconfig.json']
const later = new Set([
  'examples/rendering/materials/catalog/art-detail.ts',
  'packages/rendering/src/features/material/adaptive.ts',
  'packages/rendering/src/features/material/optical-mesh.ts',
  'packages/rendering/src/features/material/optical-spectrum.ts',
  'examples/rendering/materials/catalog/installed.ts',
  'examples/rendering/materials/catalog/spectra.ts',
  'examples/rendering/materials/subsurface.ts',
])
// Keep the paths in the frozen 04A recipe, even for sources now owned by the library.
const locations = new Map()
for (const root of ['packages/rendering/src', 'examples/rendering/materials', 'libraries/materials']) {
  for (const rel of readdirSync(root, { recursive: true })) {
    const path = join(root === 'libraries/materials' ? 'examples/rendering/materials' : root, rel)
    locations.set(path, join(root, rel))
    if (rel.endsWith('.ts') && !rel.includes('test.') && !later.has(path)) paths.push(path)
  }
}
assert.equal(paths.length, info.count)
function invert(file, patch) {
  const src = previousSource(locations.get(file) ?? file)
  if (!patch) return src
  assert.equal(patch.file, file)
  assert.equal(hash(src), patch.from, file + ' has drifted')
  const parts = src.toString().match(/[^\n]*\n|[^\n]+$/g)
  for (const [line, n, literal] of patch.replacements.toReversed()) parts.splice(line, n, literal)
  const result = Buffer.from(parts.join(''))
  assert.equal(hash(result), patch.to, file)
  return result
}
function save(path, data) {
  const pathout = join(base, path)
  mkdirSync(dirname(pathout), { recursive: true })
  writeFileSync(pathout, data, { flag: 'wx' })
}
if (action === 'restore') {
  assert.ok(!existsSync(base), 'choose a fresh evidence directory, or use verify')
  mkdirSync(dirname(base), { recursive: true })
  mkdirSync(base)
  for (const path of paths) {
    if (path !== table)
      save(
        path,
        invert(
          path,
          delta.find((d) => d.file === path),
        ),
      )
  }
  symlinkSync(resolve('packages/engine'), join(base, 'packages/engine'), 'dir')
  const gen = 'make-catalog.mjs',
    doc = 'docs/features/procedural-material/catalog'
  for (const path of ['audit.mjs', 'design.mjs', 'channels.json', 'measurements.jsonl']) {
    symlinkSync(resolve(doc, path), join(base, path), 'file')
  }
  save(gen, invert(join(doc, gen), info.generator))
  const data = execFileSync(process.execPath, [join(base, gen)], { maxBuffer: 8 * 1024 * 1024 })
  assert.equal(hash(data), info.data)
  save(table, data)
}
const signature = paths
  .sort()
  .map((path) => path + ' ' + hash(readFileSync(join(base, path))) + '\n')
  .join('')
assert.equal(hash(signature), info.sources)
console.log({ base, files: paths.length, signature: info.sources })
if (action === 'capture') {
  const out = resolve(root, 'A')
  const [part = '0', count = '1', ...subset] = args
  assert.ok(Number.isInteger(+part) && Number.isInteger(+count) && +part >= 0 && +count > +part)
  const dimensions = planeExtent(JSON.parse(readFileSync(join(here, 'stone-plane.json'))))
  const contents = readFileSync(join(here, 'capture.mts'), 'utf8').replace(
    '../../../../../libraries/materials/catalog/index',
    './examples/rendering/materials/catalog/index',
  )
  const outfile = resolve(root, 'baseline', 'capture-' + part + '.cjs')
  await build({
    stdin: { contents, loader: 'ts', resolveDir: base },
    tsconfig: join(base, 'tsconfig.json'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    mainFields: ['module', 'main'],
    outfile,
    plugins: [
      {
        name: 'p0-plane',
        setup(api) {
          api.onLoad({ filter: /materials\/catalog\/data\.ts$/ }, ({ path }) => {
            const body = readFileSync(path, 'utf8')
            assert.equal(body.split('"extentM":null').length, 2)
            assert.ok(
              body
                .split('\n')
                .find((s) => s.startsWith('{"id":"byzantine_stone_wall"'))
                ?.includes('"extentM":null'),
            )
            return {
              loader: 'ts',
              contents: body.replace('"extentM":null', '"extentM":' + JSON.stringify(dimensions)),
            }
          })
        },
      },
    ],
  })
  execFileSync(process.execPath, [outfile, out, part, count, ...subset], { stdio: 'inherit' })
}

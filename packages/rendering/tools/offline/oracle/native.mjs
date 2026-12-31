// Produce a seal only from the current sensor inputs. Independent f64 estimates
// can finish in another process. Never backfill a missing half from a prior grid.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { digest, names, read, reference, zones } from '../metrics.mjs'

const [raw, out, mode = 'check'] = process.argv.slice(2)
assert(
  raw && out && ['check', 'wait', 'produce'].includes(mode),
  'native.mjs RAW DEST [check|wait|produce]',
)
const here = dirname(fileURLToPath(import.meta.url))
const base = 'docs/features/rendering/offline-path-tracing/fixtures/02/'
const tool = 'packages/rendering/tools/offline/'
const sources = [
  ...['coats.hpp', 'estimate.cpp', 'geometry.hpp', 'seal.mjs', 'triangles.mjs', 'native.mjs'].map(
    (n) => tool + 'oracle/' + n,
  ),
  tool + 'metrics.mjs',
  ...['native', 'shots', 'criteria', 'd06'].map((n) => base + n + '.json'),
]
const manifest = () => sources.map((path) => digest(readFileSync(path)) + '  ' + path + '\n').join('')
const initial = manifest()
assert(!existsSync(out), 'Choose an empty destination for the new reference')
const run = (program, args) => execFileSync(program, args, { stdio: 'inherit' })
const node = (file, args) => run(process.execPath, ['--import', 'tsx', join(here, file), ...args])
const estimate = resolve(raw, 'estimate')
if (mode === 'produce') {
  mkdirSync(raw, { recursive: true })
  assert(
    names.every((name) => !existsSync(join(raw, name + '.input'))),
    'Use check or wait with an existing run',
  )
  run('c++', ['-std=c++20', '-O3', '-ffp-contract=off', join(here, 'estimate.cpp'), '-o', estimate])
  run(estimate, [])
  node('triangles.mjs', [raw, ...names])
}
const files = new Map(),
  inputs = new Map()
const started = Date.now()
for (const [i, name] of names.entries()) {
  const input = join(raw, name + '.input')
  const bytes = readFileSync(input + '.json')
  const meta = JSON.parse(bytes)
  assert.equal(meta.name, name)
  if (name !== 'room') assert.deepEqual(meta.frame.size, read('shots').views[i].size)
  const pixels = Object.values(zones(name)).flat()
  assert.equal(meta.pixels, pixels.length)
  const scene = readFileSync(input)
  assert.equal(meta.sha256, digest(scene))
  // triangles.mjs stores the sensor dimensions and ROI indices after its 16 f64 header.
  assert.deepEqual([scene.readDoubleLE(16), scene.readDoubleLE(24)], meta.frame.size)
  assert.equal(scene.readDoubleLE(13 * 8), pixels.length)
  assert.deepEqual(
    pixels.map((_, index) => scene.readUInt32LE(16 * 8 + 4 * index)),
    pixels,
  )
  inputs.set(name + '.input.json', bytes)
  for (const seed of [0, ...reference.seeds]) {
    const path = name + (seed ? '.' + seed + '.f64' : '.center')
    const file = join(raw, path)
    if (mode === 'produce')
      run(estimate, [input, String(seed ? reference.sppEach : 0), String(seed), file])
    const size = seed ? pixels.length * 9 * 8 : meta.frame.size[0] * meta.frame.size[1] * 16
    while (!existsSync(file) || statSync(file).size !== size) {
      if (mode !== 'wait' || Date.now() - started > 12 * 3600000)
        throw Error('Missing or incomplete ' + file)
      await wait(10000)
    }
    if (seed) files.set(path, readFileSync(file))
  }
}
assert.equal(initial, manifest(), 'Oracle sources changed')
mkdirSync(dirname(out), { recursive: true })
const work = mkdtempSync(out + '.partial-')
for (const [name, data] of [...inputs, ...files]) writeFileSync(join(work, name), data)
writeFileSync(join(work, 'sources.sha256'), initial)
node('seal.mjs', [work, raw])
const { results } = JSON.parse(readFileSync(join(work, 'sealed.json')))
assert(
  Object.values(results).every((shot) => Object.values(shot.zones).every((x) => x.stable)),
  'Unstable split, only a partial report was saved',
)
renameSync(work, out)

// Score frozen graphs without staging hundreds of gigabytes or mixing the
// original pixels into the GPU's bundle. The browser sends only four Float32
// render targets per observation to a one-use loopback receiver.
import assert from 'node:assert/strict'
import { gridClient as contents, runGrids } from './grid-transport.mts'
import { observerProgram } from './observer-program.mjs'
import { writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'
import { catalogRevision } from '../../../../../examples/rendering/materials/catalog/index'
import { hash, lines, read } from './reference.mjs'

const [arg, kind, ...ids] = process.argv.slice(2)
assert.ok(arg && ['controls', 'compare', 'bands'].includes(kind))
const root = resolve(arg)
const controls = kind === 'controls'
const bands = kind === 'bands'
const dir = join(root, 'native', 'jobs', kind)
const output = join(root, 'inspection', bands ? 'bands' : controls ? 'controls' : 'gpu')
mkdirSync(dir, { recursive: true })
mkdirSync(output, { recursive: true })
const here = fileURLToPath(new URL('./', import.meta.url))

const worker = join(dir, 'assess.cjs')
const { proc, bytes, observer } = await observerProgram(bands)
writeFileSync(worker, bytes)
const inputs = new Map(lines('source.jsonl').map((r) => [r.id, r]))
const bases = new Map(lines('native-source.jsonl').map((r) => [r.id, r]))
const originals = new Map(read(join(here, 'native-cards.json')).map((r: any) => [r.id, r]))
const graded = bands ? new Map(lines('grid-observations.jsonl').map((r) => [r.id, r])) : null
const selected = lines('after.jsonl').filter(
  (r) =>
    inputs.has(r.id) &&
    (!controls || originals.has(r.id) || ids.length > 0) &&
    (!ids.length || ids.includes(r.id)),
)
assert.equal(selected.length, ids.length || (controls ? 4 : 878))
const jobs = []
for (const { id, stage, metric, family } of selected) {
  const basis = bases.get(id)
  const { width, height, extentM } = basis
  const plates = []
  for (const backend of controls ? ['cpu'] : bands ? ['webgpu'] : ['webgpu', 'webgl2'])
    for (const side of ['before', 'after']) {
      const { digest, key } = read(join(root, side === 'before' ? 'A' : stage, id + '.json'))
      plates.push({ backend, side, key, digest })
    }
  const record = {
    id,
    family,
    metric,
    width,
    height,
    extentM,
    revision: catalogRevision,
    observer,
    sourceHash: hash(JSON.stringify(inputs.get(id))),
    basisHash: hash(JSON.stringify(basis)),
    plates,
  }
  const file = join(output, id + '.json')
  if (existsSync(file)) {
    const saved = read(file)
    const { plates, ...metadata } = record
    const { source, samples, script, browser, transfer, ...received } = saved
    assert.equal(transfer, 'checked', id + ' has an unfinished transfer')
    assert.deepEqual(received, metadata, id)
    assert.deepEqual(
      samples.map(({ backend, side, key, digest }: any) => ({ backend, side, key, digest })),
      plates,
    )
    if (!controls) assert.equal(script, hash(contents))
    continue
  }
  jobs.push({ root, output, record, basis, input: inputs.get(id), graded: graded?.get(id) })
}
// Start with the physical control cases and the partially transparent weave.
const priority = [
  'hessian_230',
  'hessian_380',
  'rough_linen',
  'metal_grate_rusty',
  'rusty_metal_grid',
  ...originals.keys(),
  'byzantine_stone_wall',
  'denim_fabric_04',
  'faux_fur_geometric',
]
const order = (id: string) => (priority.includes(id) ? priority.indexOf(id) : priority.length)
jobs.sort((a, b) => order(a.record.id) - order(b.record.id))
console.log(kind, jobs.length, 'remaining', observer)
await runGrids({ root, dir, proc, jobs, controls, originals })

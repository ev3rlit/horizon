// The original observer, three lights and the entire source grid, with
// the old 04B release bound as "before" on each backend.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { catalogRevision } from '../../../../../examples/rendering/materials/catalog/index'
import { hash, read } from '../improvement/reference.mjs'
import { observerProgram, compileObserver } from '../improvement/observer-program.mjs'
import { fileURLToPath } from 'node:url'
import { runGrids, gridClient } from '../improvement/grid-transport.mts'
import { index, original, spectra, reference, geometry, ids, apis } from './prior.mjs'
import { event } from './ledger.mjs'
const [folder, kind, ...subset] = process.argv.slice(2)
assert.ok(folder && ['compare', 'bands', 'geometry'].includes(kind))
assert.ok(subset.every((s) => reference.has(s)) && subset.length === new Set(subset).size)
const paired = kind !== 'compare',
  root = resolve(folder)
const dir = join(root, 'native', 'jobs', kind)
const output = join(root, 'inspection', paired ? kind : 'gpu')
mkdirSync(dir, { recursive: true })
mkdirSync(output, { recursive: true })
function manifest(side: string) {
  const m = read(join(root, 'native', side + '.json'))
  assert.equal(m.phase, side)
  assert.equal(m.revision, side === 'before' ? original.get(ids[0]).revision : catalogRevision)
  assert.deepEqual(
    m.signatures.map((g: any) => g.id),
    ids,
  )
  return index(m.signatures)
}
const before = manifest('before'),
  after = manifest('after')
const { proc, bytes, observer } =
  kind === 'geometry'
    ? await compileObserver(fileURLToPath(new URL('geometry-worker.mts', import.meta.url)))
    : await observerProgram(paired)
writeFileSync(join(dir, 'assess.cjs'), bytes)
const jobs = []
const script = hash(gridClient)
const priority = [
  'concrete_wall_009',
  'brick_wall_11',
  'bark_willow_02',
  'brown_planks_05',
  'hessian_230',
  'rough_linen',
  'byzantine_stone_wall',
  'rusty_metal_grid',
]
for (const id of new Set([...priority, ...ids])) {
  if (subset.length && !subset.includes(id)) continue
  const old = original.get(id),
    input = reference.get(id),
    basis = geometry.get(id)
  assert.equal(old.script, script)
  if (kind !== 'geometry') assert.equal(observer, (paired ? spectra : original).get(id).observer)
  const { width, height, extentM, family, metric, sourceHash, basisHash } = old
  assert.equal(sourceHash, hash(JSON.stringify(input)))
  assert.equal(basisHash, hash(JSON.stringify(basis)))
  const plates = []
  for (const backend of paired ? ['webgpu'] : apis) {
    for (const [side, source] of [
      ['before', before],
      ['after', after],
    ] as const) {
      const { key, digest } = source.get(id)
      assert.equal(hash(readFileSync(join(root, 'native', side + '-graphs', id + '.json'))), key)
      plates.push({ backend, side, key, digest })
    }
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
    sourceHash,
    basisHash,
  }
  const filename = join(output, id + '.json')
  const graded = paired ? read(join(root, 'inspection', 'gpu', id + '.json')) : null
  if (paired) assert.equal(graded.transfer, 'checked')
  if (existsSync(filename)) {
    const { source, samples, transfer, ...meta } = read(filename)
    assert.deepEqual(meta, { ...record, browser: old.browser, script })
    assert.equal(transfer, 'checked')
    assert.deepEqual(
      samples.map(({ backend, side, key, digest }: any) => ({ backend, side, key, digest })),
      plates,
    )
    for (let i = 0; i < plates.length; i++) {
      if (i % 2 === 0) assert.equal(samples[i].raw, old.samples[i + 1].raw)
      if (paired) assert.equal(samples[i].raw, graded.samples[i].raw)
    }
    continue
  }
  jobs.push({ record: { ...record, plates }, root, output, basis, input, graded })
}
const subjects = jobs.map((job) => job.record.id)
const stage = 'final/' + kind
console.log(stage, subjects.length, 'remaining', catalogRevision, observer)
if (jobs.length) {
  event(root, { stage, subjects, status: 'start' })
  try {
    await runGrids({ root, dir, proc, jobs })
    event(root, { stage, subjects, status: 'checked' })
  } catch (error) {
    event(root, { stage, subjects, status: 'failed', error: String(error).slice(0, 300) })
    throw error
  }
}

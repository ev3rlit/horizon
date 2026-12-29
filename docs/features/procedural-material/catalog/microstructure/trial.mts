import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { catalogRevision } from '../../../../../examples/rendering/materials/catalog/index'
import { runGrids, gridClient } from '../improvement/grid-transport.mts'
import { compileObserver } from '../improvement/observer-program.mjs'
import { read, hash } from '../improvement/reference.mjs'
import { original, geometry, reference, scope, keyOf } from './prior.mjs'
import { records, checkLedger, event } from './ledger.mjs'
const [prev, base, name, ...ids] = process.argv.slice(2)
const root = resolve(prev)
const work = resolve(base, name)
const impact = scope(join(root, 'native/after-graphs'))
const output = join(work, 'large')
const dir = join(work, 'jobs')
mkdirSync(output, { recursive: true })
mkdirSync(dir, { recursive: true })
const { proc, bytes, observer } = await compileObserver(
  fileURLToPath(new URL('trial-worker.mts', import.meta.url)),
)
writeFileSync(join(dir, 'assess.cjs'), bytes)
const queue = records(join(base, 'submissions.jsonl'))
checkLedger(queue)
const jobs = []
const recipes = ['paired', 'pigment', 'contour', 'neutral']
assert.ok(ids.every((id) => impact.has(id)))
for (const id of ids.length ? ids : impact.keys()) {
  const previous = original.get(id),
    basis = geometry.get(id),
    input = reference.get(id)
  const { width, height, extentM, family, metric, basisHash, sourceHash, script, browser } = previous
  assert.equal(keyOf(input), sourceHash)
  assert.equal(keyOf(basis), basisHash)
  assert.equal(hash(gridClient), script)
  const plates = recipes.map((side) => {
    const file = join(work, side, id)
    const { key, serial, digest, version } = read(file + '.json')
    const charge = queue[serial - 1]
    assert.deepEqual([charge.id, charge.key, charge.version], [id, key, version])
    assert.equal(hash(readFileSync(file + '.graph')), key)
    return { backend: 'webgpu', side, key, digest, serial, path: file + '.graph' }
  })
  const header = {
    id,
    width,
    height,
    extentM,
    family,
    metric,
    basisHash,
    sourceHash,
    revision: catalogRevision,
    observer,
  }
  const file = join(output, id + '.json')
  if (existsSync(file)) {
    const { samples, transfer, differences, ...meta } = read(file)
    assert.equal(transfer, 'checked')
    assert.deepEqual(meta, { ...header, script, browser }, id)
    assert.deepEqual(
      samples.map(({ backend, side, key, digest, serial }: any) => ({
        backend,
        side,
        key,
        digest,
        serial,
      })),
      plates.map(({ path, ...p }) => p),
    )
    continue
  }
  jobs.push({ root, output, basis, input, record: { ...header, plates }, previous })
}
const stage = name + '/1k'
const subjects = jobs.map((j) => j.record.id)
console.log(stage, jobs.length, observer)
if (jobs.length) {
  event(base, { stage, status: 'start', subjects })
  try {
    await runGrids({ root, dir, proc, jobs })
    event(base, { stage, status: 'checked', subjects })
  } catch (error) {
    event(base, { stage, status: 'failed', subjects, error: String(error).slice(0, 300) })
    throw error
  }
}

import assert from 'node:assert/strict'
import { resolve, join } from 'node:path'
import { mkdirSync, readFileSync, writeFileSync, existsSync, renameSync } from 'node:fs'
import { createMaterialGraph, bakeMaterial } from '@everlight/rendering/material'
import { catalogHost } from '../../../../../examples/rendering/materials/catalog/index'
import { original, geometry, reference, readGraph } from './prior.mjs'
import { observerProgram } from '../improvement/observer-program.mjs'
import { runGrids } from '../improvement/grid-transport.mts'
import { hash, read } from '../improvement/reference.mjs'
import { event } from './ledger.mjs'
const [prev, base, name, variant, ...ids] = process.argv.slice(2)
assert.ok(ids.length)
const root = resolve(prev),
  dir = resolve(base, name, 'cpu', variant)
const output = join(dir, 'inspection')
mkdirSync(output, { recursive: true })
const { observer, bytes, proc } = await observerProgram()
writeFileSync(join(dir, 'assess.cjs'), bytes)
for (const id of ids) {
  const meta = read(join(base, name, variant, id + '.json'))
  const { key, digest, serial, version } = meta
  const source = readGraph(join(base, name, variant, id + '.graph'), key)
  const snapshot = createMaterialGraph({ ...catalogHost, source }).read()
  assert.ok(snapshot.valid && snapshot.plan)
  assert.equal(snapshot.digest, digest)
  const { width, height, extentM, family, metric, basisHash, sourceHash } = original.get(id)
  const path = join(dir, id + '.bin')
  const file = join(output, id + '.json')
  if (existsSync(file)) {
    const current = read(file)
    assert.deepEqual(
      [current.transfer, current.observer, current.samples[0].key, current.samples[0].raw],
      ['checked', observer, key, hash(readFileSync(path))],
    )
    continue
  }
  event(base, { stage: name + '/cpu', variant, id, serial, status: 'start' })
  const tile = bakeMaterial(snapshot.plan.surface, { width, height, extentM })
  const frame = Buffer.concat(tile.planes.map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength)))
  writeFileSync(path + '.part', frame)
  renameSync(path + '.part', path)
  const record = {
    id,
    width,
    height,
    extentM,
    family,
    metric,
    basisHash,
    sourceHash,
    observer,
    version,
    plates: [{ backend: 'cpu', side: variant, key, digest, serial, path }],
  }
  const jobs = [{ root, output, record, basis: geometry.get(id), input: reference.get(id) }]
  await runGrids({ root, dir, proc, jobs, controls: true })
  assert.equal(read(file).samples[0].raw, hash(frame))
  event(base, { stage: name + '/cpu', variant, id, serial, status: 'checked' })
}

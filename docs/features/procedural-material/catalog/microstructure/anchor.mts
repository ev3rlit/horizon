// Observe the submitted course or elongated substrate before solving for
// the remaining two independent channels. These are charged structural trials.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { bakeMaterial, createMaterialGraph } from '@everlight/rendering/material'
import { catalogRevision, catalogHost } from '../../../../../examples/rendering/materials/catalog/index'
import { runGrids, gridClient } from '../improvement/grid-transport.mts'
import { compileObserver } from '../improvement/observer-program.mjs'
import { tileValues, describe } from '../improvement/observations.mts'
import { read, hash, readCandidate } from '../improvement/reference.mjs'
import { original, ids, readGraph } from './prior.mjs'
import { checkLedger, event, records } from './ledger.mjs'

const [folder, kind, ...subset] = process.argv.slice(2)
assert.ok(['coarse', 'native'].includes(kind))
const root = resolve(folder),
  dir = join(root, 's7/jobs'),
  output = join(root, 's7', kind)
const registry = join(root, 's7/registered')
mkdirSync(output, { recursive: true })
mkdirSync(dir, { recursive: true })
const queue = records(join(root, 'submissions.jsonl'))
checkLedger(queue)
const assigned = new Set(
  queue.filter((entry) => entry.change === 7 && entry.recipe === 'registered').map((entry) => entry.id),
)
const jobs = []
const { proc, bytes, observer } = await compileObserver(
  fileURLToPath(new URL('anchor-worker.mts', import.meta.url)),
)
if (kind === 'native') writeFileSync(join(dir, 'assess.cjs'), bytes)
let done = 0
for (const id of ids) {
  const source = join(registry, id)
  if (!assigned.has(id) || (subset.length && !subset.includes(id))) continue
  assert.ok(existsSync(source + '.json'), id + ' incomplete submission')
  const { serial, key, digest } = read(source + '.json')
  assert.deepEqual([queue[serial - 1].id, queue[serial - 1].key], [id, key])
  const previous = original.get(id)
  const { basisHash, sourceHash, width, height, extentM, script, browser } = previous
  const name = join(output, id)
  const path = source + '.graph'
  const graph = readGraph(path, key)
  if (kind === 'coarse') {
    if (existsSync(name + '.json')) {
      const { meta } = readCandidate(root, 's7/coarse', id)
      assert.deepEqual([meta.key, meta.digest], [key, digest])
      continue
    }
    event(root, { stage: 's7/128', status: 'start', serial, id })
    const state = createMaterialGraph({ ...catalogHost, source: graph }).read()
    assert.ok(state.plan && state.valid && state.digest === digest, id)
    const bake = (size: number) =>
      bakeMaterial(state.plan!.surface, { width: size, height: size, extentM })
    const tile = bake(128),
      fine = bake(24)
    const bytes = Buffer.concat(
      [tile, fine].flatMap((t) =>
        t.planes.map((v) => Buffer.from(v.buffer, v.byteOffset, v.byteLength)),
      ),
    )
    const { set, alpha } = tileValues(tile, extentM)
    const meta = {
      id,
      serial,
      key,
      digest,
      extentM,
      generated: describe(set, alpha),
      sha256: hash(bytes),
    }
    writeFileSync(name + '.bin', bytes)
    writeFileSync(name + '.json', JSON.stringify(meta) + '\n')
    event(root, { stage: 's7/128', status: 'checked', serial, id })
    if (++done % 25 === 0) console.log(done, id)
  } else {
    assert.equal(script, hash(gridClient))
    const plate = { side: 'registered', backend: 'webgpu', serial, key, digest }
    const header = {
      id,
      basisHash,
      sourceHash,
      width,
      height,
      extentM,
      observer,
      revision: catalogRevision,
    }
    if (existsSync(name + '.json')) {
      const { samples, transfer, ...saved } = read(name + '.json')
      assert.equal(transfer, 'checked')
      assert.deepEqual(saved, { ...header, script, browser })
      const { raw, windows, statistics, frequencies, ...record } = samples[0]
      assert.deepEqual(record, plate)
      assert.equal(hash(readFileSync(name + '.bin')), windows)
      continue
    }
    jobs.push({
      record: { ...header, plates: [{ ...plate, path }] },
      output,
      usable: !previous.source.negativeZ,
    })
  }
}
const subjects = jobs.map((j) => j.record.id)
console.log('registered', kind, done, subjects.length, 'pending')
if (jobs.length) {
  const stage = 's7/1k'
  event(root, { stage, subjects, status: 'start' })
  try {
    await runGrids({ root, dir, proc, jobs })
    event(root, { stage, subjects, status: 'checked' })
  } catch (error) {
    event(root, { stage, subjects, status: 'failed', error: String(error).slice(0, 300) })
    throw error
  }
}

// Independent diagnostic. Include solver, publication and one root aggregate.
// Read every emitted page back in global X-fast order outside the timer.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { cpus } from 'node:os'
import * as field from 'everlight-engine/field'

const folder = 'docs/features/virtualized-field/'
const reference = JSON.parse(readFileSync(folder + 'replay-03-final.json', 'utf8')).cpu.stateSha256
const { profile } = JSON.parse(readFileSync(folder + 'acceptance.cases.json', 'utf8'))
const take = (r) => {
  assert.ok(r.ok, r.error?.code)
  return r.value
}
const scope = { id: 'east', generation: 1 },
  origin = [0, 0, 0],
  size = [32, 32, 32]
const spec = {
  scope,
  origin,
  counts: profile.tiles,
  side: profile.cellsPerTileSide,
  at: 0,
  revision: 0,
  originRevision: 0,
  cellM: 1,
  unit: 'kg/m^3',
  missing: 'unknown',
}
const source = (values) => ({ start: origin, size, values })
const rank = (values, p) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1]
const count = size[0] * size[1] * size[2]
const path = 'packages/engine/src/field/'
const inputs = Object.fromEntries(
  ['tiles', 'periodic', 'transport'].map((f) => [
    path + f + '.ts',
    createHash('sha256')
      .update(readFileSync(path + f + '.ts'))
      .digest('hex'),
  ]),
)
function trial(kind, direct, n) {
  let seed = profile.seed
  let data = Float64Array.from({ length: count }, (_, i) =>
    kind === 'replay'
      ? (1 + (((i % 32) + 3 * (Math.floor(i / 32) % 32) + 5 * Math.floor(i / 1024)) % 8)) / 100
      : 0.01 + 0.07 * ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32),
  )
  const mass0 = data.reduce((a, b) => a + b, 0)
  let scratch = direct ? undefined : new Float64Array(count)
  let grid = take(field.tiles(spec, source(data)))
  const state = createHash('sha256'),
    flat = new Float64Array(count)
  const samples = []
  let maxResidual = 0,
    allocated = 0,
    retained = 0,
    inspected = 0,
    changes = 0
  for (let tick = 1; tick <= n; tick++) {
    const t0 = performance.now()
    if (!direct) {
      const prior = data
      data = take(field.periodicX(data, 32, 0.05, scratch))
      scratch = prior
    }
    grid = take(
      grid.edit({
        scope,
        at: 3 * tick,
        baseRevision: grid.spec.revision,
        unit: spec.unit,
        pages: direct ? { start: origin, size, periodicX: 0.05 } : source(data),
      }),
    )
    const edited = performance.now()
    const root = take(grid.summary(2, origin))
    const done = performance.now()
    samples.push({ step: edited - t0, firstSummary: done - edited, total: done - t0 })
    allocated += grid.work.allocated
    inspected += grid.work.inspected
    retained += grid.work.retained
    changes += grid.work.cells
    assert.equal(root.count, count)
    assert.ok(root.min >= 0)
    maxResidual = Math.max(maxResidual, Math.abs(root.sum - mass0))
    assert.ok(maxResidual <= 1e-9)
    for (const {
      index: [x, y, z],
      values,
    } of grid.pages)
      for (let k = 0; k < 8; k++)
        for (let j = 0; j < 8; j++) {
          const dst = 8 * x + 32 * (8 * y + j + 32 * (8 * z + k))
          for (let i = 0; i < 8; i++) flat[dst + i] = values[i + 8 * (j + 8 * k)]
        }
    if (!direct) assert.ok(Buffer.from(data.buffer).equals(Buffer.from(flat.buffer)))
    state.update(flat)
    if (tick === 100) grid = take(field.tiles({ ...spec, at: 3 * tick, revision: tick }, source(flat)))
  }
  const p95 = Object.fromEntries(
    Object.keys(samples[0]).map((k) => [
      k,
      rank(
        samples.map((s) => s[k]),
        0.95,
      ),
    ]),
  )
  const result = {
    p95,
    samples,
    state: state.digest('hex'),
    final: grid.reference.digest,
    changes,
    allocated,
    inspected,
    retained,
    maxResidual,
  }
  if (n === 200 && kind === 'replay') assert.equal(result.state, reference)
  return result
}
const runs = []
for (let i = 0; i < 5; i++) {
  const record = {}
  for (const kind of ['replay', 'unique']) {
    const r = {}
    for (const path of i % 2 === 0 ? ['array', 'direct'] : ['direct', 'array']) {
      trial(kind, path === 'direct', 40)
      r[path] = trial(kind, path === 'direct', 200)
    }
    for (const k of ['state', 'final', 'changes', 'retained', 'maxResidual'])
      assert.equal(r.array[k], r.direct[k], k)
    assert.equal(r.array.inspected, count * 200)
    assert.ok(r.direct.allocated <= r.array.allocated)
    assert.equal(r.direct.inspected, (kind === 'replay' ? 512 : count) * 200)
    record[kind] = r
  }
  runs.push(record)
}
const medians = {}
for (const kind of ['replay', 'unique']) {
  medians[kind] = {}
  for (const path of ['array', 'direct']) {
    medians[kind][path] = Object.fromEntries(
      ['step', 'firstSummary', 'total'].map((k) => [
        k,
        rank(
          runs.map((r) => r[kind][path].p95[k]),
          0.5,
        ),
      ]),
    )
  }
}
console.log(medians)
writeFileSync(
  process.argv[2],
  JSON.stringify({
    at: new Date().toISOString(),
    cpu: cpus()[0].model,
    node: process.version,
    inputs,
    medians,
    runs,
  }) + '\n',
)

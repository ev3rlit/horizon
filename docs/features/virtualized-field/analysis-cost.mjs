import assert from 'node:assert/strict'
import os from 'node:os'
import { performance } from 'node:perf_hooks'
import { vfx } from 'everlight-engine'
import { field } from 'everlight-engine/field'

function take(r) {
  if (!r.ok) throw Error(JSON.stringify(r.error))
  return r.value
}
const warmup = 5,
  samples = 21
let sink = 0
function measure(batch, work) {
  const run = () => {
    const start = performance.now()
    for (let i = 0; i < batch; i++) sink += work()
    return (performance.now() - start) / batch
  }
  for (let w = 0; w < warmup; w++) run()
  const ms = Array.from({ length: samples }, run)
  const sorted = ms.slice().sort((a, b) => a - b)
  const rank = (q) => sorted[Math.ceil(q * samples) - 1]
  return { batch, median: rank(0.5), p95: rank(0.95), ms }
}
function sparks(count) {
  const plan = vfx.compileVfx(vfx.vfx('Dust', vfx.sparks('spray', count)))
  const shot = take(plan.spawn(vfx.emission(vfx.space('Cliff', 'm'), [1, 2, 3], [0, 1, 2], 42)))
  const out = plan.createBuffer()
  const bytes = out.positions.buffer.byteLength
  assert.equal(bytes, 48 * count + 24)
  assert.equal(take(plan.sample(0.15)).layers[0].count, count)
  const readInto = measure(Math.ceil(65536 / count), () => {
    take(shot.readInto(out, 0.15))
    return out.positions[3 * count - 1]
  })
  return { count, bytes, readInto }
}
function volume(n) {
  const base = { space: 'Room', size: [n, n, n], origin: [0, 0, 0], step: [1, 1, 1] }
  const density = field.scalar({
    ...base,
    unit: 'kg/m^3',
    values: Array.from({ length: n ** 3 }, (_, i) => (i % n) / (n - 1)),
  })
  const vx = field.scalar({ ...base, unit: 'm/s', values: Array(n ** 3).fill(0.25) })
  const zero = field.constant(vx, 0)
  const wind = field.vector(vx, zero, zero)
  const integrate = () => field.integrate(density)
  const advect = () => field.advect(wind, density, 1, 'clamp')
  const sample = integrate()
  assert.equal(sample.cells, (n - 1) ** 3)
  assert.equal(advect().outside, n * n)
  return {
    n,
    cells: sample.cells,
    integrate: measure(Math.ceil(4096 / n ** 3), () => integrate().value),
    advect: measure(1, () => advect().integralChange),
  }
}
function budget(n) {
  const state = n * 32
  return {
    n,
    state,
    double: state * 2,
    bytesPerSecond: state * 2 * 60,
    chunks128MiB: Math.ceil(state / (128 * 2 ** 20)),
    active1pct: state / 100,
  }
}
const result = {
  host: {
    cpu: os.cpus()[0].model,
    os: os.platform(),
    arch: os.arch(),
    release: os.release(),
    node: process.version,
  },
  warmup,
  samples,
  vfx: [256, 2048, 16384].map(sparks),
  volume: [8, 16, 32].map(volume),
  hypothetical: [1e5, 1e6, 1e7, 1e8, 1e9].map(budget),
}
assert.ok(Number.isFinite(sink))
console.log(JSON.stringify(result, null, 2))

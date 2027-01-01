// CPU costs of executed paths. Run at repo root with node --import tsx.
import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import os from 'node:os'
import { Worker } from 'node:worker_threads'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import * as features from '@everlight/rendering/features'
import * as material from '@everlight/rendering/material'
import * as representation from '@everlight/rendering/representation'
import * as operation from 'everlight-engine/operation'

const warmup = 4,
  reps = 21
let sink = 0
function summarize(values, batch = 1) {
  const sorted = values.toSorted((a, b) => a - b)
  const at = (q) => sorted[Math.ceil(q * values.length) - 1]
  return { batch, median: at(0.5), p95: at(0.95), ms: values }
}
function bench(fn, batch = 1) {
  const times = []
  for (let r = -warmup; r < reps; r++) {
    const start = performance.now()
    for (let k = 0; k < batch; k++) sink += fn()
    if (r >= 0) times.push((performance.now() - start) / batch)
  }
  return summarize(times)
}
function read(result) {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}

const schema = { rows: z.array(z.strictObject({ h: z.number() })) }
const xs = operation.inputs(schema).rows
const profile = operation.fields({
  mean: operation.collection.avg(xs, operation.field('h')),
  high: operation.collection.count(
    operation.collection.filter(xs, operation.compare.above(operation.field('h'), 0.5)),
  ),
})
const plan = read(operation.compile(profile, { inputs: schema }))
function cpu(side) {
  const size = side ** 2
  const values = Float32Array.from({ length: size }, (_, i) => (i % 128) / 128)
  const rows = () => Array.from(values, (h) => ({ h }))
  const prepared = { inputs: { rows: rows() } }
  const run = () => read(operation.execute(plan, prepared))
  const expected = run()
  assert.deepEqual(expected, { mean: 63.5 / 128, high: (63 * size) / 128 })
  const typed = () => {
    let sum = 0,
      high = 0
    for (let i = 0; i < size; i++) {
      sum += values[i]
      if (values[i] > 0.5) high++
    }
    return { mean: sum / size, high }
  }
  assert.deepEqual(typed(), expected)
  const observe = () => run().mean
  const grid = { columns: side, rows: side, spacing: 1 / side, origin: [0, 0] }
  const base = features.createRaster(grid, values)
  const steps = [
    { kind: 'blur', radius: 2 },
    { kind: 'gradient', axis: 'x' },
  ]
  assert.equal(material.rasterHalo(steps), 3)
  const processor = material.createRasterProcessor(steps)
  const full = (r) => material.processRaster(r, steps)
  let raster = base
  const pos = { x: side / 2, y: side / 2, width: 1, height: 1 }
  const edit = (r) => features.editRaster(r, pos, (v) => 1 - v)
  const cell = side * (side / 2) + side / 2 + 1
  const before = processor(raster)
  const cost = {
    typed: bench(() => typed().mean, Math.ceil(262144 / size)),
    rows: bench(() => rows().length),
    execute: bench(observe),
    stringify: bench(() => JSON.stringify(prepared.inputs.rows).length),
    copy: bench(() => values.slice()[cell], Math.ceil(131072 / size)),
    digest: bench(() => createHash('sha256').update(values).digest()[0], Math.ceil(131072 / size)),
    full: bench(() => full(base).data[cell]),
    hit: bench(() => processor(base).data[cell], 100),
    incrementalWithEdit: bench(() => {
      raster = edit(raster)
      return processor(raster).data[cell]
    }),
  }
  const after = processor(raster)
  assert.equal(after.lineage, before.lineage)
  assert.deepEqual(after.data, full(raster).data)
  assert.notEqual(after.data[cell], before.data[cell])
  assert.equal(processor(raster), after)
  const sibling = edit(base)
  assert.notEqual(processor(sibling).lineage, after.lineage)
  const global = material.createRasterProcessor([{ kind: 'components', threshold: 0.5 }])
  const first = global(base),
    changed = global(sibling)
  assert.notEqual(changed.lineage, first.lineage)
  assert.deepEqual(
    changed.data,
    material.processRaster(sibling, [{ kind: 'components', threshold: 0.5 }]).data,
  )
  return {
    side,
    typedBytes: values.byteLength,
    jsonRowBytes: Buffer.byteLength(JSON.stringify(prepared.inputs.rows)),
    cost,
  }
}
function windowCost() {
  const values = Float32Array.from({ length: 4096 }, (_, i) => (i % 64) / 64)
  const patch = { id: 'panel', x: 0, y: 0, width: 64, height: 64, values }
  const domain = {
    id: patch.id,
    basis: 'xZ',
    measure: 'projected',
    direction: [0, -1, 0],
    band: 'pixel',
  }
  const run = () => representation.statistics.spatial([patch])
  const tile = representation.statistics.estimate(domain, [{ coverage: 1, weight: 1 }], [patch])
  const bytes = representation.statistics.encode(tile)
  const decode = () => representation.statistics.decode(bytes)
  assert.deepEqual(tile, decode())
  const result = run()
  const both = (x) => x.bands[0] + x.pairs[0].coefficient
  assert.equal(both(result), both(tile.spatial))
  return {
    tileBytes: bytes.byteLength,
    full: bench(() => both(run())),
    twice: bench(() => run().bands[0] + run().pairs[0].coefficient),
    encode: bench(() => representation.statistics.encode(tile).byteLength),
    decode: bench(() => both(decode().spatial)),
  }
}

async function transport() {
  // Separate control for one Node worker message round trip. No engine batch speed claim.
  const worker = new Worker(
    `const p=require('node:worker_threads').parentPort
 p.on('message', ({values,move})=>p.postMessage(values,move?[values.buffer]:[]))`,
    { eval: true },
  )
  try {
    await once(worker, 'online')
    const out = []
    for (const move of [false, true]) {
      let values = new Float32Array(1024 ** 2)
      values[111] = 42
      const ms = []
      for (let r = -warmup; r < reps; r++) {
        const start = performance.now()
        const reply = once(worker, 'message')
        worker.postMessage({ values, move }, move ? [values.buffer] : [])
        const [received] = await reply
        const took = performance.now() - start
        assert.equal(values.byteLength, move ? 0 : received.byteLength)
        assert.equal(received[111], 42)
        values = received
        if (r >= 0) ms.push(took)
      }
      out.push({ move, bytes: values.byteLength, ...summarize(ms) })
    }
    return out
  } finally {
    await worker.terminate()
  }
}
const output = {
  node: process.version,
  processor: os.cpus()[0].model,
  arch: os.arch(),
  os: os.release(),
  warmup,
  reps,
  irBytes: Buffer.byteLength(JSON.stringify(plan.document)),
  cpu: [64, 256].map(cpu),
  window: windowCost(),
  transport: await transport(),
}
assert.ok(Number.isFinite(sink))
console.log(JSON.stringify(output, null, 2))

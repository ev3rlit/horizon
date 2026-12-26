// node --import tsx tests/operation-backends.mjs [--rows 20000] [--gpu]
// Candidate kernels only. Public operations remain synchronous and validate inputs.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, unlinkSync, rmdirSync, existsSync } from 'node:fs'
import { cpus, tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import {
  collection as c,
  compare,
  compile,
  execute,
  field,
  inputs,
} from '../packages/engine/src/operation/index.js'
import { value } from './support/operation.js'

const { values } = parseArgs({
  options: {
    rows: { type: 'string', default: '20000' },
    warmup: { type: 'string', default: '10' },
    samples: { type: 'string', default: '30' },
    gpu: { type: 'boolean' },
    'js-only': { type: 'boolean' },
  },
})
const size = Number(values.rows),
  warmup = Number(values.warmup),
  samples = Number(values.samples)
for (const n of [size, warmup, samples]) assert.ok(Number.isSafeInteger(n) && n >= 0)
assert.ok(size <= 100000 && samples > 0)
const info = { cpu: cpus()[0].model, node: process.version, size, warmup, samples }
const generate = (n) => Array.from({ length: n }, (_, id) => ({ id, hp: ((id * 17) % 201) - 100 }))
const data = generate(size)
const expected = data.reduce((a, b) => a + Math.max(0, b.hp), 0)
const round = (x) => Number(x.toPrecision(4))
const timings = {}
const once = (name, run) => {
  const start = performance.now()
  const result = run()
  timings[name] = round(performance.now() - start)
  return result
}
function measure(name, run) {
  const times = []
  for (let i = 0; i < warmup + samples; i++) {
    const start = performance.now()
    const answer = run()
    const ms = performance.now() - start
    assert.equal(answer, expected, name)
    if (i >= warmup) times.push(ms)
  }
  times.sort((a, b) => a - b)
  const q = (p) => round(times[Math.ceil(p * times.length) - 1])
  timings[name] = { median: q(0.5), p95: q(0.95) }
}

// This domain is fixed by the generator, not inferred for arbitrary operations.
const schemas = { fleet: z.array(z.object({ id: z.number(), hp: z.number() })) }
const { fleet } = inputs(schemas)
const hp = field('hp')
const expression = c.sum(c.filter(fleet, compare.above(hp, 0)), hp)
const plan = once('planCompile', () => value(compile(expression, { inputs: schemas })))
const session = once('planOpen', () => value(plan.open({ inputs: { fleet: data } })))
assert.equal(session.read(), expected)
measure('validatedRefresh', () => value(session.refresh()))
once('planDispose', session.dispose)
function pack(rows, target) {
  for (let i = 0; i < rows.length; i++) target[i] = rows[i].hp
  return target
}
function sum(values) {
  let total = 0
  for (let i = 0; i < values.length; i++) if (values[i] > 0) total += values[i]
  return total
}
const packed = once('allocateAndPack', () => pack(data, new Int32Array(size)))
measure('jsRows', () => {
  let total = 0
  for (const row of data) if (row.hp > 0) total += row.hp
  return total
})
measure('jsColumn', () => sum(packed))
measure('jsPackAndSum', () => sum(pack(data, new Int32Array(size))))

function build() {
  const dir = mkdtempSync(join(tmpdir(), 'everlight-simd-'))
  const file = join(dir, 'sum.wasm')
  try {
    execFileSync('rustc', [
      '--edition=2021',
      '--target',
      'wasm32-unknown-unknown',
      '-O',
      '-C',
      'target-feature=+simd128',
      '--crate-type=cdylib',
      'tests/support/operation-simd.rs',
      '-o',
      file,
    ])
    return readFileSync(file)
  } finally {
    if (existsSync(file)) unlinkSync(file)
    rmdirSync(dir)
  }
}

if (!values['js-only']) {
  info.rust = execFileSync('rustc', ['--version'], { encoding: 'utf8' }).trim()
  const binary = once('rustBuild', build)
  const module = once('wasmCompile', () => new WebAssembly.Module(binary))
  let kernel = once('wasmInstantiate', () => new WebAssembly.Instance(module).exports)
  info.wasmBytes = kernel.memory.buffer.byteLength
  let buffer = new Int32Array(kernel.memory.buffer, kernel.input(), 100000)
  for (const n of [0, 1, 3, 4, 5, 127, 201, 100000]) {
    const rows = generate(n)
    pack(rows, buffer)
    assert.equal(kernel.positive_sum(n), value(execute(plan, { inputs: { fleet: rows } })))
  }
  assert.throws(() => kernel.positive_sum(100001), WebAssembly.RuntimeError)
  buffer.set(packed)
  measure('wasmResident', () => kernel.positive_sum(size))
  measure('wasmCopyAndSum', () => {
    buffer.set(packed)
    return kernel.positive_sum(size)
  })
  measure('wasmPackAndSum', () => {
    pack(data, buffer)
    return kernel.positive_sum(size)
  })
  // Release JS references only. Reclamation is controlled by the runtime.
  once('wasmReleaseReferences', () => {
    buffer = null
    kernel = null
  })
}
let gpu
if (values.gpu) {
  const { measureGpu } = await import('./support/operation-webgpu.mjs')
  gpu = await measureGpu({ size, warmup, samples })
  if (gpu.available) assert.equal(gpu.sum, expected)
}
console.log(
  JSON.stringify(
    {
      info,
      expected,
      packedBytes: packed.byteLength,
      peakNodeRssKiB: process.resourceUsage().maxRSS,
      milliseconds: timings,
      gpu,
    },
    null,
    2,
  ),
)

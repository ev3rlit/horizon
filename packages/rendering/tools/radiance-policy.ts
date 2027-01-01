/** Same immutable input, separately timed planner and prepared directional reduction. */
import assert from 'node:assert/strict'
import { cpus } from 'node:os'
import * as vf from 'everlight-engine/field'
import * as observation from 'everlight-engine/observation'
import * as r from '@everlight/rendering/radiance'

const band = 'visible.500-600nm.v1',
  basis = 'panel.normal.v1',
  unit = 'W/(m^2*sr)' as const
const count = 64
const panels: r.BandLayout['panels'] = Array.from({ length: count }, (_, i) => ({
  id: 'w' + i,
  group: 'g' + Math.floor(i / 8),
  position: [i + 0.5, 0, 32],
  width: 0.8,
  height: 2,
  right: [1, 0, 0],
  direction: [0, 0, -1],
}))
const light = vf.define('windows', {
  owner: 'room',
  domain: { space: 'room', clock: 'game', boundary: 'reject', axes: 'xyz', unit: 'm' },
  value: { unit, basis, band, quantity: 'radiance', shape: 'scalar', support: 'point' },
})
const profile = cpus()[0].model
const query: r.BandObservation = {
  kind: 'pixel',
  position: [0, 0, 0],
  samples: panels.map((p, i) => ({ direction: p.position, weight: 1 + Math.floor(i / 8) })),
}
const program = r.compileFieldScene({
  layout: { panels, band },
  basis,
  fields: [light],
  emission: Object.fromEntries(panels.map((p) => [p.id, 'windows'])),
})
const grant = observation.authorize({
  id: 'reader',
  scope: 'room',
  generation: 1,
  span: [0, 10],
  fields: ['windows'],
})
const input = panels.map((_, i) => (i === 49 ? 2048 : i % 5))
const pin = observation.pin(
  {
    scope: 'room',
    generation: 1,
    source: 'live',
    at: 1,
    revision: 1,
    committedThrough: 1,
    values: { windows: input },
  },
  grant,
)
assert(pin.ok)
const start = performance.now()
const frame = program.open({
  observation: pin.value,
  providers: { windows: { owner: 'room', unit, sample: (v, [x]) => (v as number[])[Math.floor(x)] } },
})
const prepared = r.bandExecution(frame, query)
const prepareMs = performance.now() - start
const reference = input.reduce((a, x, i) => a + x * (1 + Math.floor(i / 8)), 0) / 288
const budget = { deviceBytes: 0 }
const strict = { unit, max: 0 }
function trial(method: r.BandMethod) {
  let seed = 703
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32
  prepared.clear()
  const stochastic = method === 'importance' || method === 'reuse'
  if (method === 'cache')
    assert.equal(
      prepared.run({ budget, accuracy: strict, routes: [{ method: 'full' }] }).status,
      'ready',
    )
  const before = performance.now()
  let err = 0,
    terms = 0,
    sum = 0
  const n = 512
  for (let i = 0; i < n; i++) {
    const answer = prepared.run({
      budget,
      accuracy: stochastic ? { unit, preview: true } : strict,
      random: [random(), random()],
      routes: [{ method }],
    })
    assert.equal(answer.status, 'ready')
    if (!stochastic) assert(Math.abs(answer.answer.value - reference) < 1e-10)
    assert.equal(answer.answer.method, method)
    terms += answer.answer.terms
    sum += answer.answer.value
    err += (answer.answer.value - reference) ** 2
  }
  return { method, n, ms: performance.now() - before, rmse: Math.sqrt(err / n), mean: sum / n, terms }
}
const methods: r.BandMethod[] = ['full', 'group', 'tree', 'cache', 'importance', 'reuse']
methods.forEach(trial)
const runs = Array.from({ length: 3 }, (_, i) =>
  [...methods.slice(i), ...methods.slice(0, i)].map(trial),
)
const routes = methods.map((method) => {
  const times = runs.map((rows) => rows.find((x) => x.method === method)!.ms).sort((a, b) => a - b)
  return { method, measurement: { profile, cpuMs: times[1] / 512, gpuMs: 0, setupMs: 0 } }
})
prepared.clear()
const auto = () =>
  prepared.run({
    routes,
    accuracy: strict,
    budget: { profile, automatic: true, deviceBytes: 0, bottleneck: 'cpuMs' },
  })
const cold = auto(),
  warm = auto()
assert(cold.status === 'ready' && warm.status === 'ready')
assert(
  Math.abs(cold.answer.value - reference) < 1e-10 && Math.abs(warm.answer.value - reference) < 1e-10,
)
assert.equal(
  prepared.run({ budget: { ...budget, hostBytes: 0, cpuMs: 0 }, accuracy: strict, routes }).status,
  'unresolved',
)
grant.revoke()
assert.throws(auto)
console.log(
  JSON.stringify(
    {
      node: process.version,
      profile,
      seed: 703,
      count,
      reference,
      prepareMs,
      runs,
      routes,
      cold: cold.selected,
      warm: warm.selected,
      cache: prepared.inspect(),
    },
    null,
    2,
  ),
)

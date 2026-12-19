import assert from 'node:assert/strict'
import { cpus } from 'node:os'
import { entity, component, game, ok, ref } from 'everlight-engine/composition'
import { sphere, sweep, sweepSphere } from 'everlight-engine/domains'
import { grid, meters, asset, chunk, streaming, compileStreaming } from 'everlight-engine/streaming'
import { memoryStore } from 'everlight-engine/persistence'

// Both paths use the same narrow phase. The full scan is intentionally
// independent of the compiled hierarchy and the set of resident games.
function value(result) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
let state = 407
const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296
const bodies = []
for (let x = -32; x < 32; x++)
  for (let z = -32; z < 32; z++)
    bodies.push({
      id: 'post' + bodies.length,
      x,
      z,
      point: [x * 8 + 4, 1, z * 8 + 4],
      radius: 1.5,
    })
for (let i = bodies.length - 1; i > 0; i--) {
  const j = Math.floor(random() * (i + 1))
  ;[bodies[i], bodies[j]] = [bodies[j], bodies[i]]
}
const point = () => [random() * 24 - 8, 1, random() * 24 - 8]
const requests = Array.from({ length: 512 }, () =>
  sweep('look', 'visit', { from: point(), to: point(), radius: 0.25 }),
)
const source = game(entity('Tower', component('height', 1)))
const start = performance.now()
const plan = compileStreaming(
  streaming(
    'Slope',
    grid(meters(8), 2),
    bodies.map((body) =>
      chunk(
        body.id,
        body.x,
        body.z,
        asset('tower'),
        sphere('Tower', [4, ref('Tower', 'height'), 4], body.radius),
      ),
    ),
  ),
)
const prepareMs = performance.now() - start
const world = plan.open(memoryStore(), { load: () => ok(source) })
value(await world.focus(0, 0))
const scan = (request) => {
  let best = null
  for (const body of bodies) {
    const hit = sweepSphere(request.from, request.to, request.radius, body.point, body.radius)
    if (
      hit &&
      (!best || hit.fraction < best.fraction || (hit.fraction === best.fraction && body.id < best.chunk))
    )
      best = { ...hit, chunk: body.id, entity: 'Tower' }
  }
  return best
}
const indexed = (request) => value(world.probe(request))
const expected = requests.map(scan)
assert.ok(expected.some(Boolean) && expected.some((result) => !result))
function measure(query) {
  const start = performance.now()
  const actual = requests.map(query)
  const ms = performance.now() - start
  assert.deepEqual(actual, expected)
  return ms
}
measure(indexed)
const rows = { scan: [], indexed: [] }
for (const name of ['scan', 'indexed', 'indexed', 'scan', 'indexed', 'scan', 'scan', 'indexed']) {
  rows[name].push(measure(name === 'scan' ? scan : indexed))
}
const median = (ms) => {
  const sorted = ms.slice().sort((a, b) => a - b)
  return (sorted[1] + sorted[2]) / 2
}
console.log(
  JSON.stringify(
    {
      node: process.version,
      device: cpus()[0].model,
      bodies: bodies.length,
      active: world.active.length,
      queries: requests.length,
      hits: expected.filter(Boolean).length,
      prepareMs,
      rows,
      scanMs: median(rows.scan),
      indexedMs: median(rows.indexed),
    },
    null,
    2,
  ),
)
value(world.discard())

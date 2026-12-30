// Reproduce the business workload without any engine or worker modules.
// This deliberately shares only the demo's pure village rules and constants.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { initial, decide } from '../../../../examples/multi-world-runtime/lab/settlement.ts'

const base = resolve(process.env.STEADY_OUT ?? import.meta.dirname)
const read = (name) => readFileSync(join(base, name))
const domain = 'examples/multi-world-runtime/lab/settlement.ts'
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const file = new URL('../../../../' + domain, import.meta.url)
assert.equal(hash(readFileSync(file)), JSON.parse(read('build.json')).sources[domain])
const { log, frames } = JSON.parse(gunzipSync(read('outputs/E2.json.gz')))
const earlier = JSON.parse(readFileSync(new URL('../05/villages.json', import.meta.url)))
const canonical = (value) =>
  hash(
    JSON.stringify(value, (_, v) => {
      if (Object.is(v, -0)) return { $minusZero: true }
      if (!v || typeof v !== 'object' || Array.isArray(v)) return v
      return Object.fromEntries(
        Object.keys(v)
          .sort()
          .map((k) => [k, v[k]]),
      )
    }),
  )
const { protocol } = JSON.parse(read('manifest.json'))
const { prelude, warm, ticks, window } = protocol
const n = protocol.experiments.E2.inputs.villages
assert.equal(log.length, warm + ticks)
const original = initial()
for (let k = 1; k <= prelude; k++) decide(original, k, [])
const lanes = Array.from({ length: n }, (_, j) => {
  const state = structuredClone(original)
  state.store.key = j + 1
  return { id: 'Village' + (j + 1), generation: j + 2, tick: prelude, state, log: [] }
})
const periods = []
let decisions = 0,
  emitted = 0
for (let i = 0; i < log.length; i++) {
  const expected = []
  for (const lane of lanes) {
    const changes = []
    decide(lane.state, ++lane.tick, changes)
    if (lane.log.length < 512) lane.log.push(...changes)
    for (const decision of changes) expected.push({ id: lane.id, decision })
  }
  assert.deepEqual(log[i], expected, 'records at step ' + (i + 1))
  decisions += expected.length
  emitted += expected.length
  if (i === 119) {
    assert.equal(decisions, earlier.decisions)
    assert.equal(canonical({ frames: lanes, log: log.slice(0, 120) }), earlier.result)
  }
  if (i + 1 === warm || (i + 1 > warm && (i + 1 - warm) % window === 0)) {
    periods.push({ end: i + 1 - warm, emitted, retained: lanes.reduce((n, r) => n + r.log.length, 0) })
    emitted = 0
  }
}
assert.deepEqual(frames, lanes)
console.log(
  JSON.stringify(
    {
      villages: n,
      worldRows: (warm + ticks) * n,
      tick: frames[0].tick,
      decisions,
      first120: earlier.result,
      periods,
      retained: frames.map((f) => f.log.length),
    },
    null,
    2,
  ),
)

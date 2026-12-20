import assert from 'node:assert/strict'
import { cpus } from 'node:os'
import {
  blendAt,
  blendTree,
  clip,
  channel,
  track,
  keyframe,
  compileClip,
  compileBlendTree,
  pingPong,
} from 'everlight-engine/animation'
import {
  ref,
  seconds,
  frequency,
  gameTime,
  entity,
  component,
  derive,
  sine,
  add,
  multiply,
  game,
} from 'everlight-engine/composition'
import { quantity, range, normalized } from 'everlight-engine/units'
import {
  bind,
  cadence,
  clamp,
  blend,
  remap,
  signal,
  signals,
  inlet,
  compileSignals,
} from 'everlight-engine/signals'

const rate = 60,
  beats = 3600
const pose = cadence('pose', frequency(rate))
const names = ['toe', 'heel', 'knee', 'hip']
const parts = Array.from({ length: 8 }, (_, n) =>
  clip(
    names.map((id, j) => {
      const keys = Array.from({ length: 17 }, (_, k) =>
        keyframe(seconds(k / 16), quantity('m', ((n + 1) * (k + j)) / 16)),
      )
      return channel(id, pingPong(track('m', keys)))
    }),
  ),
)
const tree = compileBlendTree(
  blendTree('m/s', ...parts.map((part, n) => blendAt(quantity('m/s', n), part))),
)
const actor = game(
  entity(
    'Actor',
    derive('time', gameTime()),
    derive('speed', add(3.5, multiply(3.5, sine(seconds(7))))),
  ),
  entity(
    'Rig',
    names.map((name) => component(name, 0)),
  ),
)
const time = signal(ref('Actor', 'time'), range('s', 0, 100), pose)
const driver = signal(ref('Actor', 'speed'), range('m/s', 0, 7), pose)
const ports = names.map((id) => inlet(ref('Rig', id), range('m', 0, 10), pose))
function make(values) {
  const source = signals(
    'Motion',
    actor,
    ports.map((port, i) => bind(port, values[names[i]])),
  )
  const plan = compileSignals(source)
  return {
    plan,
    sourceBytes: Buffer.byteLength(JSON.stringify(source)),
    operations: plan.game.graph.operations.length,
    effects: plan.game.ir.entities[0].rules[0].effects.length,
    times: [],
  }
}
// Independent expansion preserves the earlier per-stop cost and each source check.
function expand() {
  const frames = parts.map((part) => compileClip(part).signals(time))
  const result = { ...frames[0] }
  for (let i = 1; i < frames.length; i++) {
    const bounds = range('m/s', i - 1, i)
    const weight = remap(clamp(driver, bounds), bounds, normalized())
    for (const name of names) result[name] = blend(result[name], frames[i][name], weight)
  }
  return result
}
const explicit = make(expand()),
  planned = make(tree.signals(time, driver))
// Validate all channels on every tick outside the measured region.
const a = explicit.plan.game.create(),
  b = planned.plan.game.create()
for (let tick = 1; tick <= beats; tick++) {
  const t = Math.round((tick * 1e6) / rate) / 1e6
  a.advanceTo(t)
  b.advanceTo(t)
  const expected = tree.read(t, quantity('m/s', a.read(driver.source.ref)))
  if (!expected.ok) assert.fail(JSON.stringify(expected.error))
  for (let i = 0; i < ports.length; i++) {
    const address = ports[i].ref
    assert.equal(a.read(address), expected.value[names[i]].value)
    assert.equal(b.read(address), a.read(address))
  }
}
const last = ports.map((p) => a.read(p.ref))
a.dispose()
b.dispose()
function measure(item, record) {
  const sim = item.plan.game.create()
  const start = performance.now()
  sim.advanceTo(beats / rate)
  const elapsed = performance.now() - start
  assert.deepEqual(
    ports.map((p) => sim.read(p.ref)),
    last,
  )
  sim.dispose()
  if (record) item.times.push(elapsed)
}
for (let round = 0; round < 5; round++) {
  for (const plan of [explicit, planned, planned, explicit]) measure(plan, round > 0)
}
function report({ operations, effects, sourceBytes, times }) {
  const sorted = times.toSorted((a, b) => a - b)
  return { operations, effects, sourceBytes, times, medianMs: (sorted[3] + sorted[4]) / 2 }
}
console.log(
  JSON.stringify(
    {
      node: process.version,
      cpu: cpus()[0].model,
      channels: names.length,
      stops: parts.length,
      beats,
      rate,
      explicit: report(explicit),
      planned: report(planned),
    },
    null,
    2,
  ),
)

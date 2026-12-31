// The same suite runs against workspace sources and against only installed ESM and declaration files.
import assert from 'node:assert/strict'
import test from 'node:test'
import * as result from 'everlight-engine/result'
import { time as rootTime } from 'everlight-engine/time'
import * as time from 'everlight-engine/time/interval'
import { trajectory as rootTrajectory } from '@everlight/trajectory'
import * as trajectory from '@everlight/trajectory/predict'
import { gait as rootGait } from '@everlight/locomotion'
import * as gait from '@everlight/locomotion/gait'
import { clip as rootClip } from '@everlight/motion'
import * as clip from '@everlight/motion/markers'
import { inspect as rootInspect } from '@everlight/motion-inspect'
import * as inspect from '@everlight/motion-inspect/trace'
import { policy as rootPolicy } from '@everlight/motion-policy'
import * as policy from '@everlight/motion-policy/numeric'

function same<T extends object>(leaf: T, root: T) {
  for (const key of Object.keys(leaf) as (keyof T)[]) assert.equal(leaf[key], root[key], String(key))
}

test('T03 | The installed prediction function keeps acceleration and horizon semantics', () => {
  same(trajectory, rootTrajectory)
  const predict: typeof rootTrajectory.predict = trajectory.predict
  assert.deepEqual(predict([0, 0, 0], [0, 4, 0], 1, [0, -6, 0]), [0, 1, 0])
  assert.throws(() => trajectory.predict([0, 0, 0], [0, 0, 0], -1), /trajectory.horizon/)
})

test('T04 | Negative time and exact endpoints preserve support and engine error identity', () => {
  same(time, rootTime)
  same(gait, rootGait)
  const foot: gait.Limb = gait.limb('foot', 0)
  const step: gait.Gait = gait.define(1, [foot])
  const samples = [0, 0.5, 1, -0.25, -1]
  assert.deepEqual(
    samples.map((t) => gait.stance(step, t).length),
    [1, 0, 1, 0, 1],
  )
  assert.deepEqual(
    samples.map((t) => gait.swing(step, t).length),
    [0, 1, 0, 1, 0],
  )
  assert.equal(gait.phase(step, foot, -0.25), 0.75)
  assert.throws(() => gait.limb('foot', 1), /gait.limb/)
  assert.throws(() => gait.stance(step, NaN), /gait.phase/)
  assert.throws(() => gait.define(1, [foot, foot]), /gait.invalid/)
  assert.equal(time.loop(-0, 1), +0)
  assert.equal(time.window(0, 0, 0), false)
  const fault = (code: string) => (error: unknown) =>
    error instanceof result.EngineFault &&
    result.asIssue(error) === error.data &&
    error.data.phase === 'runtime' &&
    error.data.code === code
  assert.throws(() => time.loop(0, 0), fault('time.period'))
  assert.throws(() => time.window(0, 1, Infinity), fault('time.range'))
  assert.throws(() => gait.stance({ ...step, hz: 2 }, Number.MAX_VALUE), fault('time.range'))
})

test('T04 | Traversal includes only the arriving marker and copies its declared payload', () => {
  same(clip, rootClip)
  const a: clip.MotionMarker = clip.marker('a', 0),
    b = clip.marker('b', 1)
  const one: clip.MotionClip = { duration: 1, channels: {}, markers: [a, b] }
  assert.deepEqual(clip.event(one, 0, 1), [b])
  assert.deepEqual(clip.event(one, 1, 0), [a])
  assert.deepEqual(clip.event(one, 1, 1), [])
  const payload = { amount: 3 }
  const rule = clip.event(b, payload)
  payload.amount = 9
  assert.deepEqual(clip.event(one, 0, 1, [rule]), [{ ...b, payload: { amount: 3 } }])
  assert.throws(() => clip.event(one, 0, 1, [rule, rule]), /motion.rule/)
  assert.throws(() => clip.marker('a', -1), /motion.marker/)
})

test('T04 | Detached dependencies skip an unrelated node and retain provenance', () => {
  same(inspect, rootInspect)
  const port = { kind: 'point' },
    outputs = { tip: port }
  const node = { use: 'joint@1', revision: 'r1', path: [], inputs: {}, outputs }
  const trace: inspect.Trace = {
    source: {
      kind: 'animation.source',
      version: 1,
      id: 'arm',
      library: 'parts@1',
      inputs: {},
      program: { version: 1, compose: [{ use: node.use, options: {} }] },
      outputs: { tip: { from: 'end', output: 'tip' } },
    },
    outputs,
    order: ['start', 'unused', 'end'],
    nodes: [
      { ...node, id: 'start' },
      { ...node, id: 'unused' },
      {
        ...node,
        id: 'end',
        inputs: { origin: { path: [], ref: { from: 'start', output: 'tip' }, expect: port } },
      },
    ],
  }
  assert.deepEqual(inspect.dependencies(trace, 'tip'), ['start', 'end'])
  const origins = inspect.provenance(trace, 'tip')
  assert.deepEqual(
    origins.map((x) => [x.source, x.id, x.revision]),
    [
      ['arm', 'start', 'r1'],
      ['arm', 'end', 'r1'],
    ],
  )
  origins[0].id = 'changed'
  assert.equal(trace.nodes[0].id, 'start')
  assert.throws(() => inspect.dependencies(trace, 'missing'), /inspect.output/)
})

test('T04 | Projected controls, hidden state and deadlines survive the numeric import', () => {
  same(policy, rootPolicy)
  const p: policy.Policy = policy.define({
    revision: 'v1',
    inputs: 1,
    hidden: 1,
    limits: [[0, 1]],
    deadline: 3,
  })
  const o: policy.Observation = policy.observe(
    { world: 'w', generation: 1, entity: 'e', tick: 1, values: [2] },
    [0],
  )
  const provider: policy.Provider = policy.recurrent([[1]], [[0]], [[1]])
  const expected = { controls: [1], loss: [1] }
  assert.deepEqual(policy.project([2], p.limits), expected)
  const action = policy.infer(p, provider, o)
  const memory: policy.Memory = action.next
  assert.deepEqual(memory.hidden, [2])
  assert.deepEqual(policy.accept(p, o, action, 3), { ...expected, next: memory })
  assert.throws(() => policy.accept(p, o, action, 4), /policy.stale/)
  assert.throws(() => policy.infer(p, provider, o, memory), /policy.stale/)
})

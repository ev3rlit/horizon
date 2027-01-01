import test from 'node:test'
import assert from 'node:assert/strict'
import { assemble, discover } from '../../../scripts/composable-learning/material.mjs'
import {
  observeStructure,
  checkStructure,
  repetition,
} from '../../../scripts/composable-learning/structure.mjs'
import { bake, initial, pilot } from '../dev04/surface.mjs'

const s = 128
const sample = (f) => ({
  commit: 'synthetic',
  datum: 'neutral',
  boundary: 'valid',
  samples: {
    width: s,
    height: s,
    extentM: [1, 1],
    heightM: Float32Array.from({ length: s * s }, (_, i) => f(i % s, Math.floor(i / s))),
  },
})
const strips = (x) => Number(x % 16 >= 2)
const profile = (f) => observeStructure(sample(f))

test('One strong autocorrelation or a monotone ramp cannot establish repetition', () => {
  assert.equal(repetition([1, 0.95, 0.92, 0.81, 0.26], 1).pitch, null)
  assert.equal(repetition([1, 0.3, 0.9, 0.3, 0.1], 1).pitch, null)
  const p = repetition([1, 0, 0.2, 0, 0.14, 0], 0.1)
  assert.equal(p.pitch.m, 0.2)
  assert.equal(p.pitch.cells, 2)
})
test('Support alone cannot excuse wrong pitch, an inverted groove or a transverse joint', async () => {
  const t = await profile(strips)
  assert.equal(t.axes[0].pitch.cells, 16)
  assert.equal(t.axes[1].pitch, null)
  assert.equal(checkStructure(t, await profile((x) => strips(x + 3) * 1.25 - 0.8)).status, 'pass')
  const cases = [
    [(x) => 1 - strips(x), 'polarity'],
    [(x) => strips(2 * x), 'pitch0'],
    [(_, y) => strips(y), 'lines0'],
    [(x, y) => strips(x) - 0.65 * Number(y === 65), 'extraEdge1'],
  ]
  for (const [f, key] of cases) {
    const checked = checkStructure(t, await profile(f))
    assert.equal(checked.status, 'fail')
    assert.equal(checked.checks.find((x) => x.id === key).status, 'fail')
  }
  const flat = await profile(() => 1)
  assert.equal(checkStructure(t, flat).status, 'need')
  const small = sample(strips)
  small.samples.width = 64
  small.samples.heightM = small.samples.heightM.subarray(0, 64 * s)
  assert.deepEqual(await observeStructure(small), { state: 'need', reason: 'window' })
  assert.deepEqual(await observeStructure({ ...small, datum: undefined }), {
    state: 'need',
    reason: 'heightDatum',
  })
})
test('Same pitch and height histogram with aligned and staggered rows', async () => {
  const course = (shift) => (x, y) => strips(x + shift * Math.floor(y / 8)) * Number(y % 8 >= 2)
  const ref = await profile(course(8)),
    aligned = await profile(course(0))
  assert.deepEqual(
    ref.axes.map((x) => x.pitch?.cells),
    [16, 8],
  )
  assert.deepEqual(
    aligned.axes.map((x) => x.pitch?.cells),
    [16, 8],
  )
  const checked = checkStructure(ref, aligned)
  assert.ok(ref.shift.rows > 0.05)
  assert.ok(aligned.shift.rows < 0)
  assert.equal(checked.checks.find((x) => x.id === 'rows').status, 'fail')
  assert.equal(checked.status, 'fail')
})
const shape = {
  compose: [{ use: 'stripes@1', options: { as: 's', angle: 0, sizeM: 0.125, share: 0.125 } }],
  relief: { ref: 's', port: 'mask' },
}
test('Native, connected, typed authoring exposes arbitrary field combinations without image inputs', () => {
  for (const key of Object.keys(discover())) assert.equal(discover(key).use, key)
  assert.throws(() => discover('imageMask@1'))
  const [noise, smooth, surface] = structuredClone(
    pilot.initial.source.program.compose[1].options.body.compose,
  )
  delete noise.options.seed
  assert.equal(
    assemble({ compose: [noise, smooth], relief: surface.options.relief }, null, 7).digest,
    initial,
  )
  const coat = {
    compose: [
      {
        use: 'pigment@1',
        options: { as: 'tint', dark: [0.1, 0.2, 0.3], light: [0.4, 0.4, 0.4], mask: shape.relief },
      },
    ],
    color: { ref: 'tint', port: 'value' },
    roughness: 0.5,
    depthM: 0.02,
  }
  const p = assemble(shape, null, 401),
    q = assemble(shape, coat, 401)
  const nodes = (b) => b.graph.source.program.compose[1].options.body.compose
  assert.deepEqual(nodes(p)[0], nodes(q)[0])
  assert.deepEqual(nodes(p).at(-1).options.relief, nodes(q).at(-1).options.relief)
  for (const patch of [
    { relief: { ref: 's', port: 'absent' } },
    { compose: [noise, ...shape.compose] },
    { compose: [{ use: 'imageMask@1', options: { as: 's' } }] },
    { compose: [{ use: 'noise@1', options: { ...noise.options, seed: 10 } }] },
  ])
    assert.throws(() => assemble({ ...shape, ...patch }, null, 401))
  assert.throws(() => assemble(shape, { ...coat, relief: { ref: 'other' } }, 401))
  assert.throws(() => assemble(shape, { ...coat, color: shape.relief }, 401))
  const render = { width: 128, height: 128, extentM: [1, 1] }
  assert.ok(bake({ bundle: p, render }).bytes.length > 0)
})

import { feedback, transition, wire } from './protocol.mjs'
import { measure, span } from './score.mjs'
const hypothesis = {
  op: 'hypothesis',
  hypothesis: '가로축을 따라 변화한다',
  alternative: '불규칙하게 변화한다',
  falsifier: '명확한 반복이 없다면 기각',
}
const sketch = { op: 'sketch', shape, reason: '간격이 일정하다', prediction: '가로 반복이 생긴다' }
const coat = {
  op: 'finish',
  coat: { compose: [], color: [0.1, 0.1, 0.1], roughness: 0.4, depthM: 0.02 },
  reason: '밝기가 더 낮다',
  prediction: '밝기를 더 내린다',
}
const close = { op: 'close', decision: 'keep', note: '구조 변화가 없다' }
test('An isolated producer cannot bypass hypothesis, replace relief during finish or spend a fifth trial', () => {
  const hist = [{ event: 'start' }]
  function act(action, status) {
    const e = transition(hist, action)
    if (e.reply) hist.push({ event: action.op, action })
    else
      hist.push(
        { event: 'reserve', action, seq: e.seq },
        { event: 'deliver', stage: action.op, status, seq: e.seq },
      )
    return e
  }
  assert.throws(() => act(hypothesis))
  act({ op: 'open' }, 'pass')
  for (const x of [sketch, coat, close, { op: 'inspect', uses: ['cells@1'] }])
    assert.throws(() => act(x))
  act(hypothesis)
  assert.ok(act({ op: 'inspect', uses: ['cells@1'] }).reply[0].outputs.edge)
  assert.throws(() => act(coat))
  act(sketch, 'fail')
  assert.throws(() => act(coat))
  const rejected = structuredClone(hist)
  act(sketch, 'pass')
  assert.throws(() => act({ ...coat, shape }))
  assert.throws(() => act(sketch))
  assert.deepEqual(act(coat, 'pass').shape, shape)
  assert.throws(() => act(coat))
  act(close)
  assert.throws(() => act(close))
  rejected.push(
    { event: 'reserve', action: sketch, seq: 3 },
    { event: 'deliver', stage: 'sketch', seq: 3, status: 'need' },
  )
  for (const action of [sketch, coat, close]) assert.throws(() => transition(rejected, action))
  assert.equal(transition(rejected, { ...close, decision: 'reject' }).reply.decision, 'reject')
})
test('Producer wire excludes all reference IDs, hidden scores, spatial maps and early appearance', async () => {
  const ref = await measure({
    ...sample(strips),
    samples: {
      ...sample(strips).samples,
      color: new Float32Array(3 * s * s).fill(0.25),
      roughness: new Float32Array(s * s).fill(0.5),
    },
    colorEncoding: 'linear',
  })
  const got = { ...ref, id: 'SECRET', signals: { unseen: 'SECRET' }, appearance: { color: 'HIDDEN' } }
  const opened = feedback('open', 1, ref, got)
  assert.doesNotMatch(wire(opened), /SECRET|HIDDEN|heightM|\.png|\.jpg|"span"|"signals"|"commit"/)
  assert.deepEqual(span(sample(strips).samples), [1, null])
  const blocked = feedback('sketch', 2, ref, {
    ...got,
    structure: { state: 'need', reason: 'constant' },
  })
  assert.doesNotMatch(wire(blocked), /SECRET|HIDDEN/)
  assert.equal(blocked.next, 'sketch')
  const accepted = feedback('sketch', 2, ref, got)
  assert.match(wire(accepted), /HIDDEN/)
  assert.doesNotMatch(wire(accepted), /SECRET/)
  assert.equal(accepted.next, 'finish')
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { transition, present } from './session.mjs'
import { distance, gate, observe, rows, rules } from './observe.mjs'
import { order } from './plan.mjs'
import { pilot, controls, document, bake } from './surface.mjs'
import { board } from './rig.mjs'

test('proposal exposure and lock, no other arm data, no fifth sample', () => {
  const data = { board: 'picture', rows: 'aggregate', independent: 'hidden' }
  const hist = [{ event: 'start' }]
  const tries = (n) => hist.push({ event: 'reserve', seq: n }, { event: 'deliver', seq: n })
  for (const arm of ['A', 'B', 'C']) {
    assert.equal(transition(arm, hist, { op: 'open' }).seq, 1)
    assert.deepEqual(
      present(arm, 'sample', data),
      arm === 'A' ? { board: 'picture' } : { rows: 'aggregate' },
    )
  }
  assert.throws(() => present('B', 'freeze', data))
  tries(1)
  const edit = { op: 'edit', params: { gain: 0.65 } }
  assert.throws(() => transition('B', hist, { op: 'choose', pick: 1 }))
  assert.equal(transition('A', hist, edit).seq, 2)
  tries(2)
  assert.throws(() => transition('B', hist, { op: 'freeze', pick: 1 }))
  assert.throws(() => transition('C', hist, { op: 'choose', pick: 2 }))
  assert.throws(() => transition('A', hist, { op: 'choose', pick: 3 }))
  assert.equal(transition('C', hist, { op: 'freeze', pick: 2 }).seq, 2)
  const frozen = [...hist, { event: 'freeze', seq: 2 }]
  for (const forbidden of [edit, { op: 'open' }, { op: 'freeze', pick: 1 }, { op: 'choose', pick: 2 }])
    assert.throws(() => transition('C', frozen, forbidden))
  assert.equal(transition('C', frozen, { op: 'reject' }).decision, 'reject')
  assert.deepEqual(present('C', 'freeze', data), { board: 'picture' })
  tries(3)
  tries(4)
  assert.throws(() => transition('B', hist, edit))
  assert.throws(() => transition('A', [...hist, { event: 'close' }], edit))
  assert.throws(() => controls.parse({ file: 'unsolicited' }))
  assert.throws(() => controls.parse({ dark: Array(16384).fill(0) }))
  assert.equal(new Set(order(pilot.assets).map((r) => r.group + r.arm)).size, 18)
})
test('fixed 5% and strict epsilon, absent evidence cannot pass', () => {
  assert.ok(gate(0.2, 0.19).improved)
  for (const [x, y] of [
    [0.2, 0.191],
    [0, 0],
    [1e-7, 0],
    [null, 0],
    [1, null],
  ])
    assert.ok(!gate(x, y).improved)
  assert.equal(distance('axis', [1, 0], [0, 1]).error, 1)
  assert.equal(distance('size', [1, 2, 3], [3, 2, 4]).error, 1)
  assert.equal(distance('pitch', null, [0]), null)
})
test('synthetic material only: change of depth scales range, independent keys stay sealed', async () => {
  const p = {
    stretch: 2,
    angle: 30,
    light: [0.6, 0.5, 0.2],
    sizeM: 0.1,
    brick: { widthM: 0.2, heightM: 0.15, shift: 0.5, mortarM: 0.012, mix: 0.45 },
  }
  const make = (d) => bake(document({ ...p, depthM: d }, 19, [0.6, 0.6])).surface
  const a = make(0.02),
    b = make(0.04)
  const full = await observe(a, Object.keys(rules)),
    second = await observe(b, ['step'])
  const r = rows('step', full, second)
  assert.equal(r.candidate[0], 2 * r.reference[0])
  assert.equal(r.error, r.reference[0])
  assert.equal(r.independent, undefined)
  assert.ok(full.signals.size[2] > 0 && full.signals.pitch.every(Number.isFinite))
  assert.ok(Math.abs(full.signals.axis.reduce((n, x) => n + x, 0) - 1) < 1e-12)
  assert.ok(full.signals.area[0] > 0 && full.signals.area[0] < 1)
  assert.notEqual(board(a.samples, b.samples).sha256, board(b.samples, a.samples).sha256)
})
test('registered ramp, central-difference axis, tied percentile, diameter and lag controls', async () => {
  const side = 128,
    n = side ** 2
  const h = Float32Array.from({ length: n }, (_, i) => (i % side) - 64)
  const s = {
    samples: {
      width: side,
      height: side,
      extentM: [1, 1],
      heightM: h,
      color: new Float32Array(3 * n),
      roughness: new Float32Array(n),
    },
    commit: 'synthetic',
    datum: 'neutral',
    normalY: 'up',
    colorEncoding: 'linear',
    boundary: 'valid',
  }
  const d = await observe(s, Object.keys(rules))
  assert.equal(d.signals.step[0], 115)
  assert.ok(d.signals.pitch.every((x) => Math.abs(1 - x) < 1e-11))
  assert.equal(d.signals.axis[0], 1)
  assert.equal(d.signals.area[0], 0.5)
  assert.ok(Math.abs(d.signals.size[2] - 2 * Math.sqrt(26 / 128 / Math.PI)) < 1e-12)
  assert.equal(d.summary.slope, 128)
})

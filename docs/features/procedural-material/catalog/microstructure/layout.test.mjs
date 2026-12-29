import assert from 'node:assert/strict'
import { test } from 'node:test'
import { layout, periodicProfile } from './layout.mjs'
import { registration } from './register.mjs'
import { curve } from './residual.mjs'
import { changes, judge } from './decision.mjs'

const target = { mean: [0.3, 0.25, 0.24], heightM: [0, 0.002, 0.003, 0.004] }
function wall(turn, stagger = 0.5) {
  const w = 480,
    h = 384
  const width = turn ? h : w,
    height = turn ? w : h
  const extentM = turn ? [1.92, 2.4] : [2.4, 1.92]
  const color = new Float32Array(width * height * 3)
  const heightM = new Float32Array(width * height)
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const k = turn ? i * width + j : j * width + i
      const x = (i + 13 + Math.floor((j + 5) / 32) * 60 * stagger) % 60,
        y = (j + 5) % 32
      const face = x > 3 && y > 3
      heightM[k] = face ? 0.004 : 0
      for (let a = 0; a < 3; a++) color[3 * k + a] = face ? 0.3 : 0.08
    }
  return { color, heightM, width, height, extentM, metric: 'size' }
}
test('condition cross-seams on each course to recover an 8 by 12 staggered bond in metres', () => {
  for (const turn of [false, true]) {
    const surface = wall(turn)
    const scan = layout(surface, false)
    assert.equal(scan.axis, turn ? 'x' : 'y')
    assert.equal(scan.heightM, 0.16)
    assert.equal(scan.widthM, 0.3)
    assert.ok(Math.abs(scan.cross.stagger - 0.5) < 0.01)
    const material = registration({ ...scan, roles: ['joint', 'grain'] }, target, surface)
    assert.equal(material.courses.shift, 0.5)
    assert.equal(material.courses.widthM, 0.3)
    assert.equal(material.courses.heightM, 0.16)
    assert.ok(material.courses.reliefM > 0)
    assert.ok(material.courses.seam[0] < 0.3)
    assert.ok(Math.abs(material.direction - (turn ? Math.PI / 2 : 0)) < 0.00001)
    assert.equal(Object.hasOwn(material, 'offset'), false)
    assert.equal(
      registration({ ...scan, roles: ['joint', 'grain'] }, target, { ...surface, metric: 'opening' }),
      undefined,
    )
  }
})
test('a constant patch cannot manufacture a grid or an orientation', () => {
  const surface = wall(false)
  surface.color.fill(0.22)
  surface.heightM.fill(0.001)
  const scan = layout(surface, false)
  assert.equal(scan.coherence, 0)
  assert.equal(scan.heightM, null)
  assert.equal(registration({ ...scan, roles: ['patch', 'grain'] }, target, surface), undefined)
  const ramp = curve([0, 0.1, 0.1, 0.3, 1], [0, 0.2, 0.22, 0.29, 1], 0.8)
  assert.deepEqual(ramp, [
    [0, 0],
    [0.1, 0.18],
    [0.3, 0.292],
    [1, 1],
  ])
})
test('phase is a measurement, never an input to the material', () => {
  for (const phase of [0, 0.71, 2.2]) {
    const scan = periodicProfile(
      Float64Array.from({ length: 1024 }, (_, i) => 1 + Math.sin((i * Math.PI * 18) / 1024 + phase)),
    )
    assert.equal(scan.cycles, 9)
  }
})
test('a native gain cannot remove an earlier coarse, sphere, or individual pass', () => {
  const grade = {
    status: 'pass',
    scores: [91, 92, 89, 95, 95, 96, 95],
    emss: 93,
    sphere: 91,
    sphereLight: [90, 96],
  }
  const after = { ...grade, status: 'fail', emss: 94, sphere: 89, scores: [97, 97, 79, 95, 98, 99, 99] }
  assert.deepEqual(changes(grade, after).lost, ['color', 'sphere', 'pass'])
  const base = { source: [0.1, 0.2], small: grade, large: { ...grade, tv: [0.1, 0.1], rms: [0.1, 0.2] } }
  const enhanced = {
    ...base,
    small: after,
    large: { ...base.large, tv: [0.05, 0.07] },
    steps: 100,
    serial: 1,
  }
  assert.ok(judge(base, enhanced).reasons.includes('128.color'))
  assert.ok(judge(base, enhanced).reasons.includes('128.sphere'))
  assert.throws(() => changes(grade, { ...grade, emss: null }))
})

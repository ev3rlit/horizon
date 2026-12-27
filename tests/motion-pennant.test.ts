import assert from 'node:assert/strict'
import test from 'node:test'
import { pennant, breeze } from '../examples/motion/pennant.js'
import { cloth, type Cloth } from '@everlight/cloth'
import { type Vec3 } from 'everlight-engine/spatial'
const near = (v: number, w: number) => assert.ok(Math.abs(v - w) < 1e-9, JSON.stringify([v, w]))
test('Wind integrates face area and moment once per triangle, independent of the ribbon tessellation', () => {
  for (const n of [1, 2, 8]) {
    const { fabric } = pennant(n)
    const forces = cloth.windLoads(fabric, breeze(2), { clock: 'sim', time: 0 }, 1)
    // One square metre at 2 m/s, rho=1. Centre of pressure at (1, .25, 0).
    near(
      forces.reduce((sum, f) => sum + f.value[2], 0),
      2,
    )
    near(
      forces.reduce((sum, f, i) => sum + fabric.geometry.positions[i][1] * f.value[2], 0),
      0.5,
    )
    near(
      forces.reduce((sum, f, i) => sum - fabric.geometry.positions[i][0] * f.value[2], 0),
      -2,
    )
    const moving = {
      ...fabric,
      particles: fabric.particles.map((p) => ({ ...p, velocity: [0, 0, 2] as Vec3 })),
    }
    for (const load of cloth.windLoads(moving, breeze(2), { clock: 'sim', time: 0 }))
      near(Math.hypot(...load.value), 0)
  }
})
test('A socket drives the pinned seam and the field deforms the free edge. Restored state repeats the next tick.', () => {
  const { fabric, step } = pennant(4)
  const flow = breeze(2)
  function run(c: Cloth, i: number) {
    return step(c, flow, i, [0, 0.001 * i, 0])
  }
  let state = run(fabric, 0)
  for (let i = 1; i <= 24; i++) state = run(state.cloth, i)
  const saved = JSON.stringify(state.cloth)
  const a = run(state.cloth, 25),
    b = run(JSON.parse(saved), 25)
  assert.deepEqual(a, b)
  assert.deepEqual(a.surface.positions.slice(0, 2), [
    [0, 0.025, 0],
    [0, 0.525, 0],
  ])
  assert.ok(a.surface.positions.at(-1)![2] > 0)
  assert.deepEqual(a.surface.uv, fabric.geometry.uv)
  assert.deepEqual(a.surface.cornerKeys, fabric.geometry.cornerKeys)
  assert.notDeepEqual(a.surface.normals, fabric.geometry.normals)
  assert.throws(() => step(state.cloth, flow, 121, [0, 0, 0]), /expired/)
  assert.throws(() => step(state.cloth, breeze(2, 'world'), 25, [0, 0, 0]), /cloth.wind/)
  assert.throws(() => cloth.windLoads(fabric, flow, { time: 0, clock: 'display' }), /cloth.wind/)
  assert.equal(JSON.stringify(state.cloth), saved)
})

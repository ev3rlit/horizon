import assert from 'node:assert/strict'
import test from 'node:test'
import { modelWorld, type RenderWorld, type Vec3 } from '@everlight/rendering/host'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { compileModelProject } from 'everlight-engine/modeling'
import type { Result } from 'everlight-engine/result'
import { transform } from 'everlight-engine/spatial'
import { castellaProject } from '../examples/procedural-modeling/castella/design.ts'
import { groom } from '../examples/procedural-modeling/castella/groom.ts'
import { adult, growPose, growth } from '../examples/procedural-modeling/castella/growth.ts'
import { throatCuts } from '../examples/procedural-modeling/castella/throat.ts'
import { animateCastella } from '../examples/procedural-modeling/castella/walk.ts'

function read<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const source = read(readModelProjectSync(castellaProject()))
const plan = read(compileModelProject(source))
const mesh = (world: RenderWorld, id: string) => world.meshes.find((m) => m.id === id)!
const row = (world: RenderWorld, id: string) => world.instances.find((r) => r.mesh === id)!

// Follow the same authored ring throughout the stride. A world-height slice
// would drift down the neck as the shoulders rise and the skull pitches.
function section(rest: RenderWorld, world: RenderWorld, id: string, level: number) {
  const base = mesh(rest, id).positions
  const p = mesh(world, id).positions
  const { position, rotation, scale = 1 } = row(world, id)
  const size: Vec3 = typeof scale === 'number' ? [scale, scale, scale] : scale
  const frame = transform.trs(position, rotation!, size)
  const band = id === 'barrel_coat' ? 0.0001 : 0.018
  const x: number[] = [],
    z: number[] = []
  for (let i = 0; i < p.length; i += 3) {
    if (Math.abs(base[i + 1] - level) > band) continue
    const point = transform.applyPoint(frame, [p[i], p[i + 1], p[i + 2]])
    x.push(point[0])
    z.push(point[2])
  }
  assert.ok(x.length > 0, id)
  return {
    width: Math.max(...x) - Math.min(...x),
    depth: Math.max(...z) - Math.min(...z),
    back: Math.max(...z),
  }
}

test('Giraffe | neck taper grows smoothly, independently of stature and neck length', () => {
  assert.equal(growth(0).neckWidth, 1)
  assert.ok(adult.neckWidth > 0 && adult.neckWidth < 1)
  assert.equal(growth(1).neckWidth, adult.neckWidth)
  for (let i = 1; i <= 80; i++) {
    const change = growth((i - 1) / 80).neckWidth - growth(i / 80).neckWidth
    assert.ok(change >= 0 && change < 0.02)
  }
  const { neckWidth, ...body } = growth(0.5)
  assert.ok(adult.neckWidth < neckWidth && neckWidth < 1)
  assert.deepEqual(growth(0.5, { ...adult, neckWidth: 1 }), { ...body, neckWidth: 1 })
})

test('Giraffe | narrowing the moving neck carries its down and mane, leaving the skull and trunk fixed', () => {
  for (const neckLength of [345, 565, 765]) {
    const model = read(plan.evaluate({ ...source.root.values, neckLength }, false))
    const rest = groom(modelWorld(model.artifact), neckLength)
    // Hair above the last complete ring now lives on the moving throat.
    const last = throatCuts(rest, neckLength)!.base[0]
    const upper = mesh(rest, 'barrel_coat').positions[3 * last + 1]
    const walk = animateCastella(rest, model)!
    const level = 1.512 + (0.845 * (neckLength - 565)) / 1000
    for (const t of [0.35, 0.65]) {
      const pose = walk(t, t)
      const at = (neckWidth: number) =>
        growPose(pose, growth(1, { ...adult, neckWidth }), neckLength, 0, t, rest)
      const full = at(1),
        slim = at(adult.neckWidth)
      for (const id of ['barrel_coat', 'withers_down_coat', 'mane_mane', 'mane_umber']) {
        const y = id === 'withers_down_coat' ? upper : level
        const a = section(rest, full, id, y),
          b = section(rest, slim, id, y)
        assert.ok(b.back < a.back, id)
        if (id === 'barrel_coat') {
          // Pitch and the fore-aft stretch slightly change the projected depth.
          assert.ok(Math.abs(b.width / a.width - adult.neckWidth) < 0.03)
          assert.ok(Math.abs(b.depth / a.depth - adult.neckWidth) < 0.04)
        } else {
          assert.ok(b.width < a.width, id)
        }
      }
      assert.deepEqual(row(slim, 'head_honey'), row(full, 'head_honey'))
      assert.deepEqual(mesh(slim, 'head_honey').positions, mesh(full, 'head_honey').positions)
      assert.deepEqual(row(slim, 'barrel_coat'), row(full, 'barrel_coat'))
      const trunk = mesh(rest, 'barrel_coat').positions
      const a = mesh(full, 'barrel_coat').positions,
        b = mesh(slim, 'barrel_coat').positions
      for (let i = 0; i < trunk.length; i += 3) {
        if (trunk[i + 1] > 0.98) continue
        for (let j = i; j < i + 3; j++) assert.equal(b[j], a[j])
      }
    }
  }
})

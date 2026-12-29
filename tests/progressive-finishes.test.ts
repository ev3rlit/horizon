import assert from 'node:assert/strict'
import test from 'node:test'
import { sampleMaterial } from '@everlight/rendering/material'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { compileModelProject } from 'everlight-engine/modeling'
import type { Result } from 'everlight-engine/result'
import { motorcycleProject } from '../examples/procedural-modeling/motorcycle/design.ts'
import { headlamp } from '../examples/procedural-modeling/motorcycle/optics.ts'
import { finishes, finishProgram } from '../examples/procedural-modeling/motorcycle/finishes.ts'

function read<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
const spread = (values: number[]) => Math.max(...values) - Math.min(...values)

test('EMBER | finishes follow the assembled meshes, including parts that share a material role', () => {
  const source = read(readModelProjectSync(motorcycleProject('finish')))
  const project = read(compileModelProject(source))
  const { artifact } = read(project.evaluate(source.root.values, false))
  const routes = new Map(
    artifact.instances.map(({ mesh, material }) => [mesh.id, finishProgram(mesh.id, material!)]),
  )
  for (const [program, meshes] of [
    ['emberLacquer', ['tank_body', 'saddle_body', 'mudguards_body']],
    ['emberStripe', ['tank_ink', 'tank_ivory']],
    ['emberFrontTyre', ['frontTyre_rubber']],
    ['emberRearTyre', ['rearTyre_rubber']],
    ['emberRotor', ['frontBrake_rotor', 'rearBrake_rotor']],
    ['emberHeader', ['exhaust_alloy']],
    ['emberSilencer', ['exhaust_steel']],
    ['emberWeave', ['exhaust_grille', 'sideCovers_dark']],
    ['emberCasting', ['motor_grille', 'motor_dark', 'cylinders_grille', 'cylinders_dark']],
    ['emberFiller', ['tank_flute']],
    ['emberLens', ['lamp_bulb']],
    ['emberIndicator', ['lamp_amber']],
    ['emberDials', ['handlebar_instrument']],
    ['emberAnodised', ['fork_gold', 'shocks_gold']],
  ] as const) {
    const assigned = [...routes].filter(([, value]) => value === program).map(([mesh]) => mesh)
    assert.deepEqual(assigned.sort(), [...meshes].sort(), program)
  }
  for (const mesh of [
    'lamp_rotor',
    'handlebar_rubber',
    'exhaust_rubber',
    'frontTyre_tread',
    'rearTyre_tread',
    'saddle_saddle',
    'saddle_thread',
  ]) {
    assert.ok(routes.has(mesh), mesh)
    assert.equal(routes.get(mesh), undefined, mesh)
  }
  assert.deepEqual(new Set([...routes.values()].filter(Boolean)), new Set(Object.keys(finishes)))
})

// The XY material sampler cuts the wheels at z = 0, through the top and contact patch.
test('EMBER | both tyre grooves straddle the centre at the width of their own carcass', () => {
  for (const [tyre, radius, offset] of [
    [finishes.emberFrontTyre, 0.318, 0.012],
    [finishes.emberRearTyre, 0.328, 0.017],
  ] as const) {
    for (const side of [-1, 1]) {
      const tread = (x: number) => sampleMaterial(tyre, [x * side, -radius + 0.001], 0.0002)
      const groove = tread(offset)
      const rib = tread(offset / 2)
      assert.equal(groove.metallic, 0)
      assert.ok(groove.color[0] < rib.color[0])
      assert.ok(groove.roughness > rib.roughness)
    }
  }
})

test('EMBER | the pipe stays untinted away from the bend and shows finer grain than the casting', () => {
  const patch = (coat: typeof finishes.emberHeader) =>
    Array.from({ length: 32 }, (_, i) => sampleMaterial(coat, [0.169, 0.155 + i * 0.00025], 0.0001))
  const pipe = patch(finishes.emberHeader)
  const cast = patch(finishes.emberCasting)
  const silencer = patch(finishes.emberSilencer)
  for (const y of [0.31, 0.485]) {
    assert.deepEqual(sampleMaterial(finishes.emberHeader, [0.169, y], 0.0001).color, pipe[0].color)
  }
  for (const samples of [pipe, cast, silencer]) {
    assert.ok(spread(samples.map((s) => s.roughness)) > 0.03)
  }
  const grain = (samples: typeof pipe) => spread(samples.map((s) => s.normal[1]))
  assert.ok(grain(pipe) < grain(silencer) && grain(silencer) < grain(cast))
})

test('EMBER | the projector, flutes and light guide follow lamp height together', () => {
  const profile = (height: number) => {
    const glass = headlamp(height)
    const sample = (x: number, dy = 0) => sampleMaterial(glass, [x, height + dy], 0.0002)
    const center = sample(0.002).emissive
    assert.ok(center[0] > center[1] && center[1] > center[2])
    assert.ok(center[0] > sample(0.04).emissive[0])
    assert.ok(sample(0.081).emissive[0] > sample(0.0855).emissive[0] * 2)
    assert.ok(sample(0, 0.081).emissive[0] > sample(0, 0.054).emissive[0] * 2)
    const flutes = sample(0.001125).emissive[0] / sample(-0.001125).emissive[0]
    assert.ok(flutes > 1.05 && flutes < 1.25)
    return [center[0], sample(0.054).emissive[0], sample(0, 0.081).emissive[0]]
  }
  const base = profile(0.815)
  for (const height of [0.75, 0.89])
    profile(height).forEach((v, i) => assert.ok(Math.abs(v - base[i]) < 0.01))
})

test('EMBER | mirrored amber lenses have a rounded rim and an unlit prismatic face', () => {
  const lens = (x: number) => sampleMaterial(finishes.emberIndicator, [x, 0.74], 0.0002)
  const center = lens(0.174)
  assert.ok(center.color[0] > 2 * lens(0.196).color[0])
  assert.deepEqual(center.emissive, [0, 0, 0])
  for (const x of [0.156, 0.174, 0.185, 0.194]) {
    assert.deepEqual(lens(x).color, lens(-x).color)
    assert.ok(Math.abs(lens(x).normal[0] + lens(-x).normal[0]) < 1e-5)
  }
})

test('EMBER | brake machining repeats across the axle and filters out at a distance', () => {
  for (const [offset, radius] of [
    [0.062, 0.157],
    [0.075, 0.119],
  ]) {
    const scan = (side: number, pixel: number) =>
      Array.from({ length: 64 }, (_, i) => {
        const r = radius - 0.026 + i * 0.00025
        return sampleMaterial(finishes.emberRotor, [offset, side * r], pixel).roughness
      })
    const upper = scan(1, 0.00015)
    const lower = scan(-1, 0.00015)
    const contrast = spread(upper)
    assert.ok(contrast > 0.02)
    assert.ok(spread(scan(1, 0.006)) < contrast / 2)
    assert.ok(upper.every((value, i) => Math.abs(value - lower[i]) < contrast / 4))
  }
})

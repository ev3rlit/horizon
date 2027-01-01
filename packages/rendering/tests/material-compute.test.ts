import assert from 'node:assert/strict'
import test from 'node:test'
import * as a from 'everlight-engine/observation/analysis'
import {
  field,
  materialBake,
  planMaterial,
  materialSeedHost,
  materialPairBake,
  materialPreviewBake,
  surface,
} from '../src/features/material'
import { frame, surfaces } from '../src/features'
import { sceneData } from '../src/host'
import { render } from '../src/index'
import { compilePlan } from '../src/compile'
import { linkProgram } from '../src/shader'
import { webgpu, webgl } from './graph-fixtures'

const grid = {
  mode: 'bake',
  width: 37,
  height: 19,
  extentM: [2, 1],
  precision: 'full',
  retain: true,
} as const
const live = (base: number) => ({ ...grid, seed: { input: 'stone.seed', base }, compute: true })
const rock = (seed: number) =>
  surface.of({
    roughness: field.cells({ size: 0.03, seed }).distance,
    relief: field.fbm({ size: 0.1, seed: seed + 13 }),
    depth: 0.02,
  })
const x = a.input('height', { quantity: 'height', unit: 'm' })
const y = a.input('roughness', { quantity: 'ratio', unit: 'normalized' })
const profile = a.profile({ linked: a.correlation(a.pair(x, y)), detail: a.moments(x) })
const query = a.request(profile, ['linked'])

test('seed edits share compiled shader and preserve independent offsets and static defaults', () => {
  const maps = materialBake('stone', rock(5), live(5))
  assert.deepEqual(maps.feature, materialBake('stone', rock(96), live(96)).feature)
  assert.notDeepEqual(maps.feature, materialBake('stone', rock(6), live(5)).feature)
  const impl = maps.feature.implementations[0]
  assert.deepEqual(impl.cycles![0].update, { kind: 'onChange', inputs: ['stone.seed'] })
  assert.deepEqual(maps.groups, [[0, 1, 2, 3]])
  const earlier = materialBake('stone', rock(5), grid)
  assert.deepEqual(earlier.groups, [
    [0, 1],
    [2, 3],
  ])
  assert.deepEqual(earlier.feature.implementations[0].cycles![0].update, { kind: 'once' })
  const get = (v: number) => materialSeedHost(maps.seedBinding!, () => v).inputs['stone.seed']()
  assert.equal(get(999987), 999987)
  for (const v of [-1, 1.5, NaN, 999988]) assert.throws(() => get(v))
  assert.throws(() => materialBake('stone', rock(3), live(4)))
  assert.throws(() => materialBake('stone', surface.of(), live(4)))
})
test('bake inputs require exact dependencies and update both preview and physical cycles', () => {
  const root = surface.of({ roughness: field.input('stone.rough') })
  assert.throws(() => materialBake('unit', root, grid))
  assert.throws(() => materialBake('unit', root, { ...grid, inputs: ['unused'] }))
  const declared = { ...grid, inputs: ['stone.rough'] }
  for (const item of [
    materialBake('unit', root, declared),
    materialPreviewBake('unit', root, declared),
  ]) {
    const spec = item.feature.implementations[0]
    assert.deepEqual(spec.cycles![0].update, { kind: 'onChange', inputs: declared.inputs })
    for (const pass of spec.passes!) assert.equal(Object.keys(pass.uniforms!).length, 1)
  }
})
test('only requested co-located calibrated pairs lower to the fused path', () => {
  const bake = (request: unknown) => materialPairBake('stone', rock(5), live(5), request)
  const q = bake(query)
  assert.deepEqual(q.names, ['height', 'roughness'])
  assert.equal(q.output, 'linked')
  assert.equal(q.stages, 2)
  assert.equal(q.bytes, (5 * 3 + 1) * 32)
  assert.throws(() => bake(a.request(profile)))
  assert.throws(() =>
    bake(a.request(a.profile({ lag: a.correlation(a.pair(x, y, { offset: [1, 0] })) }))),
  )
  const bad = a.input('height', { quantity: 'height', unit: 'mm' })
  assert.throws(() => bake(a.request(a.profile({ bad: a.correlation(a.pair(bad, y)) }))))
  assert.throws(() => bake({}))
  assert.throws(() => q.decode(new Float32Array(4)))
  assert.equal(q.decode(new Float32Array(8)).state, 'empty')
  assert.equal(q.decode(new Float32Array([2, 2, 0, 1, 0, 1, 0, 1])).correlation, null)
  const result = q.decode(new Float32Array([2, 1, 0.5, 0.5, 0.25, 0.25, -0.25, 1]))
  assert.equal(result.correlation, -1)
  assert.deepEqual(result.variance, [0.25, 0.25])
})
test('link actual storage and pair passes for irregular extents, deny compute on WebGL', () => {
  for (const bake of [
    materialBake('stone', rock(5), live(5)),
    materialPairBake('stone', rock(5), live(5), query),
  ]) {
    const document = render.define(
      'test',
      sceneData({ textureSize: 4 }),
      frame(),
      surfaces(),
      bake.feature,
    )
    const plan = compilePlan(document, {
      ...webgpu,
      formats: { ...webgpu.formats, rgba32float: webgpu.formats.r32float },
    })
    assert.throws(() =>
      compilePlan(document, {
        ...webgl,
        formats: { ...webgl.formats, rgba32float: webgl.formats.r32float },
      }),
    )
    assert.equal(
      plan.passes.filter((p) => p.pass.id.startsWith('stone.')).length,
      'stages' in bake ? bake.stages : 1,
    )
    plan.passes.forEach((p) => {
      if (!p.pass.id.startsWith('stone.')) return
      assert.equal(p.method, 'compute')
      assert.ok(linkProgram(p, 0, plan, 'wgsl').wgsl)
    })
  }
})

test('material planner keys the lowered seed family, binding limits and fallback separately', () => {
  const request = {
    ...live(5),
    mode: 'baked',
    capabilities: webgpu,
    visiblePixels: 128,
    frames: 6,
    budgetBytes: 1 << 20,
    precision: 'half',
    compute: 'prefer',
  } as const
  const plan = planMaterial('stone', rock(5), request)
  const changed = planMaterial('stone', rock(96), { ...request, seed: live(96).seed })
  assert.equal(plan.key, changed.key)
  assert.equal(plan.feature!.implementations[0].passes!.length, 1)
  assert.equal(plan.feature!.implementations[0].passes![0].type, 'compute')
  assert.deepEqual(plan.seedBinding, changed.seedBinding)
  const split = planMaterial('stone', rock(5), {
    ...request,
    capabilities: { ...webgpu, limits: { ...webgpu.limits, storageTextures: 2 } },
  })
  assert.notEqual(plan.key, split.key)
  assert.equal(split.feature!.implementations[0].passes!.length, 2)
  const fallback = planMaterial('stone', rock(5), { ...request, capabilities: webgl })
  assert.notEqual(plan.key, fallback.key)
  assert.equal(fallback.feature!.implementations[0].passes![0].type, 'image')
  assert.throws(() =>
    planMaterial('stone', rock(5), { ...request, capabilities: webgl, compute: 'require' }),
  )
  assert.throws(() => planMaterial('stone', rock(5), { ...request, mode: 'auto', budgetBytes: 0 }))
})

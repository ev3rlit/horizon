import assert from 'node:assert/strict'
import test from 'node:test'
import { axis, compileField, lattice, scalarField, space } from '../../engine/src/field/index'
import { frequency } from '../../engine/src/composition/index'
import { cadence } from '../../engine/src/signals/index'
import { range } from '../../engine/src/units/index'
import { z } from 'zod'
import { defineCall, library, ok, type FieldPlan, type Result } from '../src/engine'
import * as f from '../src/features'
import { defineMaterial, field, mask, surface } from '../src/features/material'
import { lookAt, sceneData, sceneHost } from '../src/host'
import { terrainIndices } from '../src/features/terrain/host'
import {
  choosePatches,
  clearance,
  createRelief,
  layoutOf,
  rangesOf,
  updateRelief,
} from '../src/features/terrain/levels'
import { checkDetailRaster, detailField, terrainSettings } from '../src/features/terrain/window'
import { render } from '../src/index'
import { linkRendering } from '../src/integration/binding'
import { createDisplayGroup } from '../src/integration/group'
import { validateSourceContracts, type RenderPort } from '../src/ir/semantics'
import { fault, webgpu } from './graph-fixtures'
import { codeOf, run, setup, uniformsOf } from './host-kit'

const unwrap = <T>(r: Result<T>) => {
  if (!r.ok) throw new Error(JSON.stringify(r.error))
  return r.value
}
const near = (a: number, b: number, tolerance = 1e-6) =>
  assert.ok(Math.abs(a - b) <= tolerance, `${a} differs from ${b}`)
const world = space('beach', 'm')
const windowAt = (x: number, z: number): f.GroundWindow => ({
  space: world.id,
  revision: 1,
  centerXZ: [x, z],
  cells: 8,
  stepM: 0.125,
  edgeCells: 2,
  protectedRadiusM: 0.125,
})
const heights = (x: number, z: number, step: number, sample: (x: number, z: number) => number) =>
  compileField(
    scalarField(
      lattice(world, axis(x - 4 * step, x + 4 * step, 9), axis(z - 4 * step, z + 4 * step, 9)),
      'm',
      Array.from({ length: 81 }, (_, i) =>
        sample(x + ((i % 9) - 4) * step, z + (Math.floor(i / 9) - 4) * step),
      ),
      { edge: 'clamp' },
    ),
  )
const raster = ({
  ir: {
    lattice: { x, z },
    values,
  },
}: FieldPlan) =>
  f.createRaster(
    {
      columns: x.count,
      rows: z.count,
      origin: [x.min, z.min],
      spacing: (x.max - x.min) / (x.count - 1),
    },
    Float32Array.from(values),
  )
const display = (cut: f.GroundCut, window: f.GroundWindow) => {
  const offset = f.evaluateField(detailField(window), {
    inputs: { 'terrain.detailCenter': window.centerXZ },
    rasters: { 'ground.offset': raster(cut.detail) },
  })
  return f.groundOf(raster(cut.bed), {
    filter: 'linear',
    detail: (x, z) => offset(x, 0, z) as number,
    relief: 1,
  })
}
const options = { size: [9, 9], quads: 8, refinement: 3 } as const

test('Terrain exposes its four field contracts and checks the detail declaration before lowering', () => {
  const terrain = f.terrain(options)
  validateSourceContracts(terrain)
  const window = windowAt(0, 0)
  const doc = f.groundDocument(options, window)
  validateSourceContracts(doc)
  assert.deepEqual(doc, f.groundDocument(options, f.moveGroundWindow(window, -4, 9, 2)))
  const wrongUnit = f.declareField('terrain.detail', 0.1, { unit: 'cm', range: [-1, 1] })
  assert.throws(
    () => validateSourceContracts(render.define('bad', terrain, wrongUnit)),
    codeOf('unit.mismatch'),
  )
  for (const declaration of [
    f.declareField('terrain.detail', 0.1, { unit: 'm', range: [-1001, 1] }),
    f.declareField('terrain.detail', 0.1, { unit: 'm', range: [-1, 1], space: 'world' }),
    f.declareField('surface.deformation', [0, 0], { range: [0, 1] }),
  ])
    fault(() => validateSourceContracts(render.define('bad', terrain, declaration)), 'fieldContract')
  for (const cascades of [0, 1.5, 7, Infinity])
    fault(() => f.terrainShadows({ cascades }), 'terrainCascades')
  const excessive = f.declareField('terrain.detail', 0.5, { unit: 'm', range: [-2, 2] })
  fault(() => terrainSettings(render.define('bad', terrain, excessive)), 'groundWindow')
  const deformation = f.declareField('surface.deformation', [0, 0, 1, 0], { range: [0, 1] })
  assert.ok(terrainSettings(render.define('existing', terrain, deformation)))
  fault(() => terrainSettings(render.define('bad', doc, deformation)), 'groundWindow')
  for (const change of [
    { filter: 'cubic' } as const,
    { refinement: 0 },
    { size: [10, 9] } as const,
    { relief: 0 },
  ])
    fault(() => f.groundDocument({ ...options, ...change }, window), 'groundWindow')
})

test('A decimal grid snaps positions on the line, and floors positions below it', () => {
  const window = { ...windowAt(0, 0), stepM: 0.1, protectedRadiusM: 0.075 }
  const moved = f.moveGroundWindow(window, 0.3, -0.3, 2)
  near(moved.centerXZ[0], 0.3)
  near(moved.centerXZ[1], -0.3)
  const next = f.moveGroundWindow(moved, 0.1, -0.6, 3)
  near(next.centerXZ[0], 0.1)
  near(next.centerXZ[1], -0.6)
  const before = f.moveGroundWindow(window, 0.3 - 1e-9, -0.3 - 1e-9, 2)
  near(before.centerXZ[0], 0.2)
  near(before.centerXZ[1], -0.4)
  const distant = f.moveGroundWindow({ ...window, centerXZ: [2800, -2800] }, 2800.1, -2799.9, 2)
  near(distant.centerXZ[0], 2800.1)
  near(distant.centerXZ[1], -2799.9)
})

test('The same fine contacts survive a window move, negative origins, and a 2.8 km translation', () => {
  for (const x of [0, -190, 500, 1000, 2800]) {
    const z = 0 - x
    const window = windowAt(x, z)
    const moved = f.moveGroundWindow(window, x - 0.01, z + 0.01, 2)
    assert.deepEqual(moved.centerXZ, [x - 0.125, z])
    const plane = (a: number, b: number) => 1 + 2 * (a - x) + (b - z)
    const bed = heights(x, z, 1, plane)
    for (const value of [plane, (a: number, b: number) => plane(a, b) + (a - x) * (b - z)]) {
      const fine = heights(x, z, 0.125, value)
      const arriving = heights(moved.centerXZ[0], moved.centerXZ[1], 0.125, value)
      const cut = unwrap(f.planGround({ window, base: bed, fine }))
      const next = unwrap(f.planGround({ window: moved, base: bed, fine: arriving }))
      assert.equal(next.revision, 2)
      assert.deepEqual(next.originXZ, [x - 0.625, z - 0.5])
      const first = display(cut, window),
        second = display(next, moved)
      for (const [dx, dz] of [
        [0.03125, 0.0625],
        [-0.0625, 0.03125],
        [0, 0],
        [-0.125, 0],
      ]) {
        const a = x + dx,
          b = z + dz
        const contact = unwrap(fine.read({ space: world, x: a, z: b })).value
        near(contact, value(a, b))
        near(first.height(a, b), contact)
        near(second.height(a, b), contact)
        near(Math.hypot(...first.normal(a, b)), 1)
      }
    }
  }
})

test('A sub-cell spike survives subtraction. Edge falloff reaches zero and does not extend clamped samples', () => {
  const window = windowAt(-0.5, 0.5)
  const base = heights(0, 0, 1, () => 0)
  const fine = heights(-0.5, 0.5, 0.125, (x, z) => (x === -0.5 && z === 0.5 ? 0.08 : 0))
  const cut = unwrap(f.planGround({ window, base, fine }))
  near(cut.maxOffsetM, 0.08)
  near(f.groundOf(raster(base)).height(-0.5, 0.5), 0)
  near(display(cut, window).height(-0.5, 0.5), 0.08)
  const shore = heights(-0.5, 0.5, 0.125, () => -0.25)
  const shown = display(unwrap(f.planGround({ window, base, fine: shore })), window)
  for (const sign of [-1, 1])
    for (const [d, expected] of [
      [0.25, -0.25],
      [0.375, -0.125],
      [0.5, 0],
      [0.501, 0],
      [3, 0],
    ]) {
      near(shown.height(-0.5 + d * sign, 0.5), expected)
      near(shown.height(-0.5, 0.5 + d * sign), expected)
    }
})

test('A late fine grid or an invalid cut cannot replace a complete pair', () => {
  const window = windowAt(0, 0)
  const base = heights(0, 0, 1, () => 0)
  const fine = heights(0, 0, 0.125, () => 0.5)
  const prior = unwrap(f.planGround({ window, base, fine }))
  for (const change of [
    { cells: 9 },
    { revision: -1 },
    { edgeCells: 0 },
    { space: 'other' },
    { protectedRadiusM: 0.25 },
    { stepM: 0.25 },
    f.moveGroundWindow(window, 0.125, 0, 2),
  ]) {
    assert.equal(f.planGround({ base, fine, window: { ...window, ...change } }).ok, false)
  }
  for (const x of [0.04, 4]) {
    assert.equal(
      f.planGround({ base, fine: heights(x, 0, 0.125, () => 0.25), window: windowAt(x, 0) }).ok,
      false,
    )
  }
  assert.equal(f.planGround({ base, fine, window, relief: 0.49 }).ok, false)
  near(display(prior, window).height(0, 0), 0.5)
})

test('A protected disk forces a continuous finest patch cover even for a distant camera', () => {
  const bed = f.createRaster({ columns: 65, rows: 65, origin: [-32, -32], spacing: 1 })
  const layout = layoutOf(bed, { ...options, closeDistance: 0 })!
  const relief = createRelief(layout)
  updateRelief(relief, bed, { x: 0, y: 0, width: 65, height: 65 })
  const ranges = rangesOf(relief, 0.004)
  for (const eye of [
    { x: 5, y: 2, z: 4 },
    { x: 500, y: 900, z: 500 },
  ]) {
    const cfg = {
      clearance: clearance(relief, eye, 1),
      pad: 1,
      limit: 4096,
      protection: { x: 32, z: 32, radius: 1 },
    }
    const patches = choosePatches(relief, ranges, eye, cfg)!
    assert.equal(choosePatches(relief, ranges, eye, { ...cfg, limit: 1 }), null)
    const cover = new Int8Array(64 * 64).fill(-99)
    for (const { level, x, z } of patches) {
      const w = 2 ** (level + layout.refinement)
      for (let dz = 0; dz < w; dz++)
        for (let dx = 0; dx < w; dx++) {
          const i = (z * w + dz) * 64 + x * w + dx
          assert.equal(cover[i], -99)
          cover[i] = level
        }
    }
    assert.ok(!cover.includes(-99))
    for (let j = 0; j < 64; j++)
      for (let i = 0; i < 64; i++) {
        const k = j * 64 + i
        if (i < 63) assert.ok(Math.abs(cover[k] - cover[k + 1]) <= 1)
        if (j < 63) assert.ok(Math.abs(cover[k] - cover[k + 64]) <= 1)
        if (Math.hypot(i - 31.5, j - 31.5) < 1) assert.equal(cover[k], -layout.refinement)
      }
  }
})

test('Protected RD-00 shoreline contacts agree with indexed triangles to 1 mm for either camera', () => {
  const ramp = (x: number) => Math.max(0, Math.min(0.4, 0.4 * (x - 1)))
  const bed = raster(heights(4, 4, 1, ramp))
  const shown = f.groundOf(bed, { filter: 'linear' })
  near(f.groundOf(bed).height(1.25, 1.5), 0.08125)
  near(f.groundOf(bed).height(1.75, 1.5), 0.31875)
  const layout = layoutOf(bed, { ...options, closeDistance: 0 })!
  const relief = createRelief(layout)
  updateRelief(relief, bed, { x: 0, y: 0, width: 9, height: 9 })
  const ranges = rangesOf(relief, 0.004)
  const indices = terrainIndices(8)
  const contacts = [1.2, 1.225, 1.25, 1.5, 1.75].flatMap((x) => [
    [x, 1.5],
    [x + 0.6, 2.3],
    [x + 1.6, 0.3],
    [x + 2.2, 1.1],
  ])
  for (const eye of [
    { x: 1, y: 2, z: 1 },
    { x: 90, y: 100, z: 4 },
  ]) {
    const patches = choosePatches(relief, ranges, eye, {
      clearance: clearance(relief, eye, 0),
      pad: 0,
      limit: 64,
      protection: { x: 2, z: 1.5, radius: 3 },
    })!
    const hits = new Set<number>()
    for (const patch of patches) {
      if (patch.level !== -3) continue
      const vertices = Array.from({ length: 81 }, (_, i) => {
        const x = patch.x + (i % 9) / 8,
          z = patch.z + Math.floor(i / 9) / 8
        return { x, z, y: f.sampleRaster(bed, x, z, { filter: 'linear' }) }
      })
      for (let i = 0; i < indices.length; i += 3) {
        const a = vertices[indices[i]],
          b = vertices[indices[i + 1]],
          c = vertices[indices[i + 2]]
        const det = (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x)
        for (const [id, [x, z]] of contacts.entries()) {
          const u = ((x - a.x) * (c.z - a.z) - (z - a.z) * (c.x - a.x)) / det
          const v = ((z - a.z) * (b.x - a.x) - (x - a.x) * (b.z - a.z)) / det
          if (Math.min(u, v, 1 - u - v) < -1e-9) continue
          const height = a.y + u * (b.y - a.y) + v * (c.y - a.y)
          near(height, ramp(x), 0.001)
          near(shown.raycast([x, 1, z], [0, -1, 0])!.position[1], height, 0.001)
          hits.add(id)
        }
      }
    }
    assert.equal(hits.size, contacts.length)
  }
})

const beach = () =>
  beachWithSoil(f.terrainMaterial(defineMaterial('soil', surface.of({ roughness: 0.8 }))))
const beachWithSoil = (soil: ReturnType<typeof f.terrainMaterial>) =>
  render.define(
    'beach',
    sceneData({ textureSize: 4 }),
    f.frame(),
    f.environmentSlots(),
    f.surfaces(),
    f.geometry({ occlusion: false }),
    f.lightingSlots(),
    f.surfaceShading(),
    f.deferredLighting(),
    f.groundDocument(options, windowAt(0, 0)),
    soil,
    f.cascadedShadows({ count: 2, resolution: 512 }),
    f.shadowMask(),
    f.terrainShadows({ cascades: 2 }),
    f.bilinearResolve(),
    f.simpleToneMap(),
    f.present(),
  )

test('Only a complete, co-registered pair can replace a pinned ground publication', () => {
  const port = (id: string): RenderPort => ({
    id,
    quantity: 'height',
    components: ['value'],
    domain: { space: world, axes: ['x', 'z'] },
    port: {
      direction: 'both',
      space: 'beach',
      range: range('m', -100, 100),
      clock: cadence('sim', frequency(60)),
    },
  })
  const calls = library({ 'beach@1': defineCall(z.strictObject({}), beach) })
  const bindings = [
    ['bed', 'terrain.heights'],
    ['detail', 'ground.offset'],
  ].map(([source, target]) => ({ source, target, kind: 'raster', sample: 'hold' }))
  const link = (edges: typeof bindings) =>
    linkRendering(
      {
        kind: 'rendering.source',
        version: 1,
        id: 'beach',
        program: { version: 1, compose: [calls.use('beach@1', {})] },
        bindings: edges,
      },
      calls,
      {
        inputs: { 'terrain.heights': port('terrain.heights'), 'ground.offset': port('ground.offset') },
        outputs: { bed: port('bed'), detail: port('detail') },
      },
      webgpu,
    )
  assert.equal(link(bindings.slice(0, 1)).ok, false)
  const scope = { id: 'beach', generation: 1 }
  const first = { scope, tick: 1, at: 1, state: {}, outputs: [], stopped: false }
  let next: Record<string, FieldPlan> = {
    bed: heights(0, 0, 1, () => 0),
    detail: heights(0, 0, 0.125, () => 0.25),
  }
  const binding = unwrap(
    unwrap(link(bindings)).open({
      scope,
      clock: 'sim',
      provider: { read: () => ok(next), dispose() {} },
    }),
  )
  try {
    unwrap(binding.publish(first))
    const original = unwrap(binding.pin())
    const moved = { ...first, tick: 2, at: 2 }
    const bed = heights(1, 0, 1, () => 0.5)
    const late: Record<string, FieldPlan>[] = [
      { bed },
      { bed, detail: heights(1.01, 0, 0.125, () => 0.5) },
      { bed, detail: heights(1, 0, 0.125, () => 2) },
    ]
    for (const invalid of late) {
      next = invalid
      assert.equal(binding.publish(moved).ok, false)
      assert.equal(unwrap(binding.pin()), original)
    }
    next = { bed, detail: heights(1, 0, 0.125, () => 0.2) }
    unwrap(binding.publish(moved))
    const second = unwrap(binding.pin())
    assert.equal(second.tick, 2)
    near(second.raster('terrain.heights').data[0], 0.5)
    near(second.raster('ground.offset').data[0], 0.2)
    near(original.raster('ground.offset').data[0], 0.25)
  } finally {
    binding.dispose()
  }
})

for (const compute of [false, true])
  test(`Moving a window invalidates both caster footprints and shares camera and shadow vertices (compute=${compute})`, async () => {
    const bed = raster(heights(0, 0, 1, () => 0))
    const offset = (x: number, y: number) => raster(heights(x, 0, 0.125, () => y))
    let fine = offset(0, 0.08)
    const host = f.terrainHost({ material: 'soil' })
    const changes: number[][] = []
    const { device, renderer, view, work } = setup({
      recording: { compute },
      modules: [
        sceneHost(),
        f.fieldHost({ rasters: { 'terrain.heights': bed, 'ground.offset': () => fine } }),
        f.shadowHost({ changes: ['terrain.casters.changes'] }),
        {
          ...host,
          inputs: {
            ...host.inputs,
            'terrain.casters.changes': (ctx) => {
              const values = host.inputs!['terrain.casters.changes'](ctx) as number[]
              ctx.afterSubmit(() => changes.push(values))
              return values
            },
          },
        },
      ],
    })
    try {
      const document = beach()
      const v = await view({
        document,
        size: [320, 180],
        camera: { position: [0, 2, 5], rotation: lookAt([0, 2, 5], [0, 0, 0]), near: 0.04, fov: 1 },
        world: {
          id: 'beach',
          revision: 1,
          environment: {},
          meshes: [],
          instances: [],
          textures: [],
          surfaces: [],
          lights: [
            {
              id: 'sun',
              kind: 'directional',
              color: [1, 1, 1],
              illuminance: 90000,
              direction: [0.3, -1, 0],
            },
          ],
        },
      })
      run(v)
      for (const label of ['terrain.draw', 'terrain.shadow0.draw'])
        assert.deepEqual(uniformsOf(work(label).at(-1)!).terrain_protected, [4, 4, 0.125])
      fine = offset(2, 0.04)
      run(v, 1, 1)
      for (const label of ['terrain.draw', 'terrain.shadow0.draw'])
        assert.deepEqual(uniformsOf(work(label).at(-1)!).terrain_protected, [6, 4, 0.125])
      const dirty = changes.at(-1)!
      assert.equal(dirty.length, 10)
      assert.deepEqual([dirty[0], dirty[2], dirty[5], dirty[7]], [0, 0, 2, 0])
      run(v, 1, 2)
      assert.deepEqual(changes.at(-1), [])
      fine = offset(1, 2)
      assert.throws(() => run(v, 1, 3), codeOf('render.groundWindow'))
    } finally {
      renderer.dispose()
      assert.deepEqual(device.live, [])
      device.dispose()
    }
  })

test('cached raster bounds respect tighter relief limits, alignment and non-finite edits', () => {
  const settings = terrainSettings(beach())!
  const bed = raster(heights(0, 0, 1, () => 0))
  const fine = raster(heights(0, 0, 0.125, () => 0.25))
  checkDetailRaster(bed, fine, { ...settings, relief: 1 })
  const invalid = codeOf('render.groundWindow')
  assert.throws(() => checkDetailRaster(bed, fine, { ...settings, relief: 0.1 }), invalid)
  assert.throws(() => checkDetailRaster(raster(heights(0.01, 0, 1, () => 0)), fine, settings), invalid)
  const pixel = { x: 0, y: 0, width: 1, height: 1 }
  for (const value of [NaN, Infinity, -Infinity]) {
    assert.throws(
      () =>
        checkDetailRaster(
          f.editRaster(bed, pixel, () => value),
          fine,
          settings,
        ),
      invalid,
    )
    assert.throws(
      () =>
        checkDetailRaster(
          bed,
          f.editRaster(fine, pixel, () => value),
          settings,
        ),
      invalid,
    )
  }
})

test('world updates and grouped frames reuse bed analysis across moving windows and rejected probes', async () => {
  let reads = 0,
    copies = 0
  const samples = new Proxy(new Float32Array(81), {
    get(data, key) {
      if (typeof key === 'string' && /^\d+$/.test(key)) reads++
      if (key === 'slice') copies++
      const value = Reflect.get(data, key, data)
      return typeof value === 'function' ? value.bind(data) : value
    },
  })
  const original = f.createRaster({ columns: 9, rows: 9, spacing: 1, origin: [-4, -4] }, samples)
  let bed = original
  let fine = raster(heights(0, 0, 0.125, () => 0))
  const terrain = f.terrainHost({ material: 'soil' })
  const changes: number[][] = []
  const { renderer, view, device } = setup({
    modules: [
      sceneHost(),
      f.fieldHost({ rasters: { 'terrain.heights': () => bed, 'ground.offset': () => fine } }),
      f.shadowHost({ changes: ['terrain.casters.changes'] }),
      {
        ...terrain,
        inputs: {
          ...terrain.inputs,
          'terrain.casters.changes': (ctx) => {
            const values = terrain.inputs!['terrain.casters.changes'](ctx) as number[]
            ctx.afterSubmit(() => changes.push(values))
            return values
          },
        },
      },
    ],
  })
  const group = createDisplayGroup()
  try {
    const world = {
      id: 'moving',
      revision: 1,
      meshes: [],
      instances: [],
      textures: [],
      surfaces: [],
      lights: [],
      environment: {},
    }
    const v = await view({ world, document: beach() })
    const draw = (seq: number) => group.render({ views: [v], seq, time: seq / 60, delta: 1 / 60 })
    draw(1)
    assert.ok(reads >= 81)
    const initialReads = reads
    const update = (revision: number) => v.update({ world: { ...world, revision } })
    await update(2)
    draw(2)
    assert.deepEqual(changes.at(-1), [])
    fine = raster(heights(1, 0, 0.125, () => 2))
    await assert.rejects(update(3), codeOf('render.groundWindow'))
    fine = raster(heights(2, 0, 0.125, () => 0.25))
    await update(4)
    draw(4)
    assert.equal(copies, 0)
    assert.equal(reads, initialReads)
    assert.deepEqual(
      changes.at(-1)?.filter((_, i) => i % 5 === 0),
      [0, 2],
    )
    const edit = (height: number) =>
      f.editRaster(original, { x: 4, y: 4, width: 1, height: 1 }, () => height)
    for (const [i, next] of [edit(10), edit(-10), original].entries()) {
      bed = next
      await update(5 + i)
      draw(5 + i)
      const dirty = changes.at(-1)!
      assert.equal(dirty.length, 10)
      assert.deepEqual(
        [dirty[1], dirty[6]],
        [
          [0, 5],
          [5, -5],
          [-5, 0],
        ][i],
      )
    }
  } finally {
    group.dispose()
    renderer.dispose()
    device.dispose()
  }
})

test('the projected ground filter keeps material inputs and uniform declarations', () => {
  const graph = surface.wet(
    surface.of({ roughness: 0.51 }),
    field.maximum(field.input('rain'), mask.slot('environment.wetness')),
  )
  const a = f.projectedTerrainMaterial('soil', graph)
  const b = f.projectedTerrainMaterial('soil', JSON.parse(JSON.stringify(graph)))
  assert.deepEqual(a, b)
  assert.deepEqual(a.sets, ['terrain'])
  assert.deepEqual(a.modules![0].uniforms, defineMaterial('soil', graph).modules![0].uniforms)
  for (const id of ['environment.wetness', 'terrain.slope', 'field.matter'])
    assert.equal(a.modules![0].uses!.filter((k) => k === id).length, 1)
})

for (const compute of [true, false])
  test(
    'the projected soil and the ordinary soil share the ground pass, compute=' + compute,
    async () => {
      const p = f.projectedTerrainMaterial(
        'soil',
        surface.wet(surface.of({ roughness: 0.55 }), mask.slot('environment.wetness')),
      )
      const bed = raster(heights(0, 0, 1, () => 0))
      const detail = raster(heights(0, 0, 0.125, (x, z) => Math.sin(x + z) * 0.01))
      const { device, renderer, view, work } = setup({
        recording: { compute },
        modules: [
          sceneHost(),
          f.fieldHost({ rasters: { 'terrain.heights': bed, 'ground.offset': detail } }),
          f.shadowHost({ changes: ['terrain.casters.changes'] }),
          f.terrainHost({ material: 'soil' }),
        ],
      })
      try {
        const v = await view({
          document: beachWithSoil(p),
          world: {
            id: 'stable',
            revision: 1,
            meshes: [],
            instances: [],
            textures: [],
            surfaces: [],
            lights: [],
            environment: {},
          },
          camera: { position: [0, 2, 0], rotation: lookAt([0, 2, 0], [0, 0, -1]), near: 0.04, fov: 1 },
        })
        run(v)
        assert.equal(work('terrain.draw').length, 1)
        v.dispose()
      } finally {
        renderer.dispose()
        assert.equal(device.live.length, 0)
        device.dispose()
      }
    },
  )

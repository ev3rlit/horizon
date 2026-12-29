import assert from 'node:assert/strict'
import { test } from 'node:test'
import { render } from '../src/index'
import { print } from '../src/features/material/node'
import { sceneData, sceneHost } from '../src/host'
import {
  frame,
  environmentSlots,
  surfaces,
  geometry,
  bilinearResolve,
  simpleToneMap,
  present,
} from '../src/features'
import {
  adjustMaterialHSV,
  bakeMaterial,
  color,
  defineMaterial,
  filterMaterialMask,
  imageMaskField,
  imageMaskFunction,
  importMaterialChannel,
  materialBake,
  materialBezierPath,
  packMaterialChannels,
  paintMaterialMask,
  scatterMaterialStrokes,
  surface,
  point,
} from '../src/features/material'
import { materialSampler } from '../src/features/material/sample'
import { run, setup } from './host-kit'

test('Paint, erase and splatter are replayable, cover a polyline once and cross periodic corners', () => {
  const path = materialBezierPath([
    [0, 0.5],
    [0.2, 0.5],
    [0.8, 0.5],
    [1, 0.5],
  ])
  const stroke = { points: path, radius: 0.2, value: 1, opacity: 0.5 }
  const first = paintMaterialMask(9, 9, [stroke])
  assert.deepEqual(Array.from(first.slice(36, 45)), Array(9).fill(0.5))
  const erased = paintMaterialMask(9, 9, [{ ...stroke, mode: 'erase' }], first)
  assert.equal(first[40], 0.5)
  assert.equal(erased[40], 0.25)
  const corners = paintMaterialMask(9, 9, [{ ...stroke, points: [[0, 0]], repeat: true }])
  for (const i of [0, 8, 72, 80]) assert.equal(corners[i], 0.5)
  const scatter = { seed: 3, count: 32, radius: [0.02, 0.03] as const, spacing: 0.1 }
  const a = scatterMaterialStrokes(scatter)
  assert.deepEqual(a, scatterMaterialStrokes(scatter))
  assert.equal(a.length, 32)
  a.forEach((s, i) =>
    a.slice(i + 1).forEach((t) => {
      const [x, y] = s.points[0],
        [u, v] = t.points[0]
      const dx = Math.abs(x - u),
        dy = Math.abs(y - v)
      assert.ok(Math.hypot(Math.min(dx, 1 - dx), Math.min(dy, 1 - dy)) >= 0.1)
    }),
  )
})

test('Guided filters use distinct displacement and control maps and reject invalid sizes', () => {
  const impulse = Array(25).fill(0)
  impulse[12] = 1
  const apply = (...steps: Parameters<typeof filterMaterialMask>[3]) =>
    filterMaterialMask(5, 5, impulse, steps)
  const horizontal = apply({ kind: 'directionalBlur', radius: 1, angle: 0 })
  assert.ok(horizontal[11] > 0 && horizontal[7] === 0)
  assert.equal(
    apply({ kind: 'vectorWarp', radius: 1, x: Array(25).fill(1), y: Array(25).fill(0.5) })[11],
    1,
  )
  assert.equal(apply({ kind: 'nonuniformBlur', radius: 2, mask: Array(25).fill(0) })[12], 1)
  assert.deepEqual(apply({ kind: 'open', radius: 1 }), new Float32Array(25))
  assert.equal(apply({ kind: 'outline', radius: 1 })[6], 1)
  assert.equal(apply({ kind: 'close', radius: 1 })[12], 1)
  assert.equal(apply({ kind: 'floodFill', x: 0, y: 2, tolerance: 0, value: 0.25 })[12], 1)
  assert.throws(() => apply({ kind: 'levels', low: 1, high: 0 }))
  assert.throws(() => apply({ kind: 'nonuniformBlur', radius: 2, mask: [0] }))
  const tile = filterMaterialMask(
    5,
    5,
    impulse.map((_, i) => i / 25),
    [
      { kind: 'stochastic', tiles: 2, seed: 3 },
      { kind: 'seamless', width: 2 },
    ],
  )
  for (let i = 0; i < 5; i++) {
    assert.equal(tile[i], tile[20 + i])
    assert.equal(tile[5 * i], tile[5 * i + 4])
  }
})

test('Raw channels preserve colour space, alpha and HSV rotation', () => {
  const rgba = packMaterialChannels(2, 2, [1, 0, 0, 0.5])
  assert.equal(importMaterialChannel(2, 2, rgba, 'alpha')[0], Math.fround(128 / 255))
  assert.equal(importMaterialChannel(2, 2, rgba, 'luma')[0], Math.fround(0.2126))
  const green = adjustMaterialHSV(
    2,
    2,
    Array.from(rgba, (n) => n / 255),
    { hue: 1 / 3 },
  )
  assert.equal(green[1], 1)
  assert.equal(green[0], 0)
})

test('shader reuse distinguishes identical mask bytes at different physical sizes', () => {
  const mask = (size: number) =>
    imageMaskField(2, 2, [0, 1, 0, 1], { extentM: [size, size] })
  const printed = (size: number) =>
    print(surface.of({ roughness: mask(1), relief: mask(size), depth: 0.1 })).body
  const grids = (text: string) => text.match(/var v\d+data = array<u32/g)?.length
  assert.equal(grids(printed(1)), 1)
  assert.equal(grids(printed(2)), 2)
})

test('Paint is a ratio field with analytic derivatives, UV bake extents and both recorded shader paths', async () => {
  const source = imageMaskFunction.schema.parse({
    as: 'paint',
    width: 64,
    height: 64,
    strokes: [
      {
        points: [
          [0.3, 0.5],
          [0.7, 0.5],
        ],
        radius: 0.08,
        value: 1,
      },
    ],
    filters: [{ kind: 'blur', radius: 2 }],
  })
  const mask = imageMaskFunction.build!(source, () => {
    throw Error('no imports')
  }).value
  assert.ok(mask.gives === 'field')
  const image = imageMaskField(2, 2, [0, 1, 0, 1], { at: point.uv() })
  const made = surface.of({
    color: color.mix([0, 0, 0], [1, 1, 1], image),
    depth: 0.1,
    relief: image,
    roughness: mask as typeof image,
  })
  const grid = { width: 2, height: 2, extentM: [2, 4] as const }
  const tile = bakeMaterial(made, grid)
  assert.equal(tile.planes[0][0], 0)
  assert.equal(tile.planes[0][4], 1)
  const center = materialSampler(made, {}, grid.extentM)(0, 0, 0.01)
  assert.equal(center.roughness, 1)
  assert.equal(center.slope.g[0], 0.1)
  const baked = materialBake('bands', made, { ...grid, mode: 'bake' })
  const document = render.define(
    'patterns',
    sceneData({ textureSize: 32 }),
    frame(),
    environmentSlots(),
    surfaces(),
    geometry(),
    bilinearResolve(),
    simpleToneMap(),
    present(),
    baked.feature,
    defineMaterial('red', made),
    defineMaterial('blue', baked.surface),
  )
  for (const compute of [true, false]) {
    const kit = setup({ recording: { compute }, modules: [sceneHost()] })
    try {
      const view = await kit.view({ document })
      run(view)
      assert.ok(kit.work(compute ? 'geometry.drawEarly' : 'geometry.draw').length)
    } finally {
      kit.renderer.dispose()
    }
  }
})
test('Stamp placement, signed curvature, horizon AO and tangent normals compose in one stack', async () => {
  const { materialHeightDetails } = await import('../src/features/material')
  const data = filterMaterialMask(9, 9, new Float32Array(81).fill(1), [
    {
      kind: 'stamp',
      width: 2,
      height: 2,
      values: [0, 0, 0, 0],
      center: [0.5, 0.5],
      size: [0.1, 0.1],
      angle: Math.PI / 4,
      opacity: 1,
    },
  ])
  assert.equal(data[40], 0)
  assert.equal(data[41], 1)
  const opt = { radius: 2, extentM: [0.09, 0.09] as const, depthM: 0.01 }
  const detail = materialHeightDetails(9, 9, data, opt)
  assert.ok(detail.normal[41 * 3] < 0)
  assert.ok(detail.curvature[40] > 0)
  assert.ok(detail.occlusion[40] < 0.7)
  assert.ok(detail.cavity[40] > 0.9)
  assert.equal(detail.occlusion[0], 1)
  assert.deepEqual(filterMaterialMask(9, 9, data, [{ kind: 'cavity', ...opt }]), detail.cavity)
})

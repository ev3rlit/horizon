import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  compileMaterialTransfer,
  compileMaterialVisibility,
  materialGlassParameters,
  materialTransferSampler,
  type MaterialOccluder,
  type MaterialTile,
  type MaterialTransfer,
} from '../src/features/material'

const shellId = 'vessel'
type V = readonly [number, number, number]
type Face = [number, number, number]
function extrude(polygon: number[][], cap: Face[], thickness = 0.01) {
  const n = polygon.length
  const positionsM = [-1, 1].flatMap((sign) =>
    polygon.map(([x, y]): V => [x, y, (sign * thickness) / 2]),
  )
  const triangles: Face[] = []
  for (const [a, b, c] of cap) triangles.push([a, c, b], [a + n, b + n, c + n])
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    triangles.push([i, j, j + n], [i, j + n, i + n])
  }
  return { kind: 'mesh' as const, positionsM, triangles }
}
const rectangle = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
]
const box = extrude(rectangle, [
  [0, 1, 2],
  [0, 2, 3],
])
const concave = extrude(
  [
    [-1, -1],
    [1, -1],
    [1, 0],
    [0, 0],
    [0, 1],
    [-1, 1],
  ],
  [
    [0, 1, 2],
    [0, 2, 3],
    [0, 3, 5],
    [3, 4, 5],
  ],
)
const sample = (shape: typeof box = box): MaterialTransfer => ({
  version: 1,
  albedo: [0.12, 0.27, 0.91],
  layers: [],
  regions: [{ id: shellId, centerM: [0, 0, 0], material: { ior: [1.5, 1.5, 1.5] }, shape }],
})
const screen: MaterialOccluder = {
  id: 'weave',
  centerM: [0, 0, 0.25],
  shape: {
    kind: 'mesh',
    positionsM: rectangle.map(([x, y]): V => [x, y, 0]),
    triangles: [
      [0, 1, 2],
      [0, 2, 3],
    ],
  },
  cutout: {
    input: 'grid',
    cutoff: 0.5,
    uv: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
  },
}
function tile(): MaterialTile {
  const planes = Array.from({ length: 4 }, () => new Float32Array(16))
  planes[0][3] = planes[0][15] = 1
  return { x: 0, y: 0, width: 2, height: 2, planes }
}
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-7, a + ' ' + b)
test('closed shells agree with a flat interface across a shared diagonal and oblique views', () => {
  const glass = sample()
  const run = compileMaterialTransfer(glass)
  const slab = compileMaterialTransfer({
    ...glass,
    regions: [{ ...glass.regions[0], shape: { kind: 'slab', normal: [0, 0, 1], thicknessM: 0.01 } }],
  })
  for (const t of [0, 0.01, 0.28, 0.42, -0.58]) {
    const input = { direction: [t, 0, -1] as V }
    const a = run(input),
      b = slab(input)
    for (const [i, p] of a.entries()) {
      near(p.transmitted, b[i].transmitted)
      near(p.reflected, b[i].reflected)
      near(p.events[1].distanceM, b[i].events[1].distanceM)
      near(p.transmitted + p.reflected + p.remaining, 1)
      assert.deepEqual(
        p.events.slice(0, 2).map((e) => [e.from, e.to]),
        [
          ['outside', shellId],
          [shellId, 'outside'],
        ],
      )
    }
  }
  assert.throws(() => materialGlassParameters(glass))
  const spec = sample(concave),
    shape = compileMaterialTransfer({ ...spec, layers: [{ kind: 'coat', weight: 0.9, roughness: 0.3 }] })
  const miss = shape({ originM: [0.2, 0.3, 1] })[0]
  assert.equal(miss.events.length, 0)
  assert.equal(miss.transmitted, 1)
  assert.equal(miss.reflected, 0)
  assert.ok(shape({ originM: [-0.3, 0.3, 1] })[0].events.length > 1)
})
test('inside rays, nested media, shared interfaces and blocked exits conserve the incident budget', () => {
  const vessel = sample()
  const inside = compileMaterialTransfer(vessel)({
    originM: [0, 0, 0],
    direction: [0.8, 0, 0.6],
    maxDepth: 6,
  })[0]
  assert.ok(inside.events.every((e) => e.totalInternal && e.from === shellId))
  assert.equal(inside.remaining, 1)
  const spec: MaterialTransfer = {
    ...vessel,
    regions: [
      ...vessel.regions,
      {
        id: 'liquid',
        shape: extrude(
          rectangle,
          [
            [0, 1, 2],
            [0, 2, 3],
          ],
          0.006,
        ),
        centerM: [0, 0, -0.002],
        material: { ior: [1.33, 1.34, 1.35], absorptionPerM: [2, 3, 4] },
      },
    ],
  }
  const path = compileMaterialTransfer(spec)()[1]
  assert.deepEqual(
    path.events.slice(0, 3).map((e) => e.to),
    [shellId, 'liquid', 'outside'],
  )
  assert.ok(path.absorbed > 0)
  const barrier = { ...screen, centerM: [0, 0, -0.003] as V, cutout: undefined }
  const stop = compileMaterialTransfer({ ...spec, occluders: [barrier] })()[0]
  near(stop.transmitted, 0)
  assert.ok(stop.occluded! > 0.9 && stop.absorbed > stop.occluded!)
  near(stop.transmitted + stop.reflected + stop.absorbed + stop.remaining, 1)
})
test('the same UV cutout gates chart visibility, finite shadow rays, and optical transfer', () => {
  const grid = tile()
  const visible = compileMaterialVisibility([screen], { grid })
  const spec = { ...sample(), occluders: [screen] }
  const trace = materialTransferSampler(spec, grid, { grid })
  grid.planes[0].fill(0)
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 16; x++)
      for (const shift of [0, 0.28]) {
        const a = (x + 0.5) / 8 - 1,
          b = (y + 0.5) / 8 - 1
        const originM: V = [a - shift, b, 1],
          direction: V = [shift, 0, -0.75]
        const blocked = x < 8 === y < 8
        assert.equal(!!visible(originM, direction, 2), blocked)
        assert.equal(visible(originM, direction, 0.5), undefined)
        const { paths } = trace(0, { originM, direction })
        assert.equal(paths[0].events.length === 0 && paths[0].occluded === 1, blocked)
      }
  assert.throws(() => compileMaterialTransfer(spec))
  assert.throws(() => compileMaterialVisibility([screen], { grid: { ...grid, x: 1 } }))
  assert.throws(() => visible([0, 0, 0], [0, 0, 0]))
})
test('malformed volumes are rejected before tracing, while sheets remain valid blockers', () => {
  const invalid = (triangles: Face[]) =>
    assert.throws(() => compileMaterialTransfer(sample({ ...box, triangles })))
  invalid(box.triangles.slice(1))
  invalid([...box.triangles, [0, 0, 0]])
  invalid([...box.triangles, [0, 1, 40]])
  invalid([...box.triangles, [0, 1, 2]])
  invalid([[...box.triangles[0]].reverse() as Face, ...box.triangles.slice(1)])
  assert.throws(() =>
    compileMaterialTransfer(
      sample({ ...box, positionsM: box.positionsM.map(([x, y]): V => [x, y, 0]) }),
    ),
  )
  assert.throws(() => compileMaterialVisibility([screen, screen], { grid: tile() }))
})

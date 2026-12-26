import assert from 'node:assert/strict'
import test from 'node:test'
import { cross, dot, packDirection, packTangent } from '../src/scene/math'
import { boxMesh, cylinderMesh, displacedSphereMesh, planeMesh, sphereMesh } from '../src/scene/meshes'
import { rockMesh } from './rock-mesh'
import { textureMips } from '../src/scene/images'
import {
  extrudeMesh,
  latheMesh,
  mergeMeshes,
  roundOutline,
  sheetMesh,
  tubeMesh,
  type Point2,
} from '../src/scene/shapes'
import { axisRotation } from '../src/scene/math'
import type { Mesh, Vec3 } from '../src/scene/types'
import { validateWorldResult } from '../src/scene/validate'
import { EngineFault } from '../src/engine'

const point = (data: Float32Array, i: number, width = 3): Vec3 => [
  data[i * width],
  data[i * width + 1],
  data[i * width + 2],
]
const volume = (mesh: Mesh, indices = mesh.indices) => {
  let sum = 0
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => point(mesh.positions, indices[i + k]))
    sum += dot(a, cross(b, c)) / 6
  }
  return sum
}
/** Every edge of a closed surface is used once in each direction. */
const openEdges = (mesh: Mesh, indices = mesh.indices) => {
  const key = (i: number) =>
    point(mesh.positions, i)
      .map((v) => Math.round(v * 1e5) + 0)
      .join()
  const edges = new Map<string, number>()
  for (let i = 0; i < indices.length; i += 3)
    for (let k = 0; k < 3; k++) {
      const [a, b] = [key(indices[i + k]), key(indices[i + ((k + 1) % 3)])]
      if (edges.has(`${b}|${a}`)) edges.set(`${b}|${a}`, edges.get(`${b}|${a}`)! - 1)
      else edges.set(`${a}|${b}`, (edges.get(`${a}|${b}`) ?? 0) + 1)
    }
  return [...edges.values()].filter((n) => n !== 0).length
}
const world = (mesh: Mesh) => ({
  id: 'test',
  revision: 1,
  meshes: [mesh],
  textures: [],
  surfaces: [],
  instances: [],
  lights: [],
  environment: {},
})

const angle: Point2[] = [
  [0, 0],
  [3, 0],
  [3, 1],
  [1, 1],
  [1, 2],
  [0, 2],
]
const ring: Point2[] = [
  [1, 0],
  [2, 0],
  [2, 1],
  [1, 1],
]
const shapes: [Mesh, number, number][] = [
  [extrudeMesh('extruded angle', { points: angle, length: 2 }), 8, 1e-6],
  // An inset by d has the area 4 - 10 d + 4 d^2, which is integrated over both bevels.
  [
    extrudeMesh('bevelled angle', { points: angle, length: 2, bevel: 0.1 }),
    8 - 2 * (0.05 - 0.004 / 3),
    1e-6,
  ],
  [latheMesh('ring', { points: ring, closed: true, segments: 128 }), 3 * Math.PI, 1e-3],
  [
    latheMesh('cone', {
      points: [
        [0, 0],
        [1, 0],
        [0, 3],
      ],
      segments: 128,
    }),
    Math.PI,
    1e-3,
  ],
  [
    tubeMesh('bent tube', {
      points: [
        [0, 0, 0],
        [0, 3, 0],
        [4, 3, 0],
        [4, 3, 2],
      ],
      radius: 0.1,
      segments: 48,
    }),
    // A mitred corner keeps the volume of the line through the centres.
    Math.PI * 0.01 * 9,
    0.01,
  ],
  [
    mergeMeshes('mirrored pair', [
      { mesh: boxMesh('b'), scale: [-1, 2, 1], position: [5, 0, 0] },
      { mesh: extrudeMesh('e', { points: angle, length: 1 }), rotation: axisRotation([1, 1, 0], 1) },
    ]),
    6,
    1e-5,
  ],
]
const solids: [Mesh, number, number][] = [
  ...shapes,
  [boxMesh('box', [1, 2, 3]), 6, 1e-6],
  [sphereMesh('sphere', { radius: 1, segments: 64 }), (4 / 3) * Math.PI, 0.02],
  [cylinderMesh('cylinder', { radius: 1, height: 2, segments: 64 }), 2 * Math.PI, 0.02],
]
for (const [mesh, expected, tolerance] of solids)
  test(`the ${mesh.id} is closed, faces outward and has the right volume`, () => {
    assert.equal(openEdges(mesh), 0)
    assert.ok(Math.abs(volume(mesh) - expected) < expected * tolerance, String(volume(mesh)))
    assert.ok(validateWorldResult(world(mesh)).ok)
  })

test('a rock is closed at every level and depends only on its seed', () => {
  const rock = rockMesh('rock', { seed: 7, detail: 5 })
  assert.equal(rock.levels?.length, 2)
  for (const indices of [rock.indices, ...rock.levels!.map((level) => level.indices)]) {
    assert.equal(openEdges(rock, indices), 0)
    assert.ok(volume(rock, indices) > 0.1)
  }
  assert.ok(rock.levels![0].error > 0 && rock.levels![1].error >= rock.levels![0].error)
  assert.deepEqual(rockMesh('rock', { seed: 7, detail: 5 }).positions, rock.positions)
  assert.notDeepEqual(rockMesh('rock', { seed: 8, detail: 5 }).positions, rock.positions)
  assert.ok(validateWorldResult(world(rock)).ok)
})

test('noise and cuts displace a sphere only as far as their numbers say', () => {
  const lengths = (options: Parameters<typeof displacedSphereMesh>[1]) => {
    const { positions } = displacedSphereMesh('d', { radius: 2, ...options })
    const all = Array.from({ length: positions.length / 3 }, (_, i) =>
      Math.hypot(...point(positions, i)),
    )
    return [Math.min(...all), Math.max(...all)]
  }
  for (const r of lengths({ amplitude: 0 })) assert.ok(Math.abs(r - 2) < 1e-6)
  const [low, high] = lengths({ amplitude: 0.1, octaves: 1 })
  assert.ok(low >= 1.8 && low < 1.95 && high > 2.05 && high <= 2.2, `${low} ${high}`)
  const cuts = { count: 30, distance: [0.7, 0.7], softness: 0.001 } as const
  const [face, corner] = lengths({ amplitude: 0, detail: 6, cuts })
  assert.ok(Math.abs(face - 1.4) < 0.01 && corner > 1.5 && corner < 2.001, `${face} ${corner}`)
  assert.throws(() => displacedSphereMesh('d', { cuts: { count: 1.5 } }), /integer/)
  assert.throws(() => displacedSphereMesh('d', { cuts: { count: 1, distance: [0.9, 0.5] } }), /rising/)
})

test('normals agree with the triangles around them', () => {
  for (const mesh of [
    boxMesh('b'),
    sphereMesh('s'),
    cylinderMesh('c'),
    planeMesh('p', { segments: 4 }),
    rockMesh('r', { detail: 6 }),
    sheetMesh('waves', {
      columns: 20,
      rows: 20,
      at: (u, v) => [u * 9, Math.sin(u * 9) * Math.cos(v * 9), v * 9],
    }),
    ...shapes.map(([mesh]) => mesh),
  ]) {
    let least = 1
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => mesh.indices[i + k])
      const p = [a, b, c].map((k) => point(mesh.positions, k))
      const face = cross(
        [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]],
        [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]],
      )
      const size = Math.hypot(...face)
      if (size < 1e-12) continue
      const n = point(mesh.normals, a)
      assert.ok(Math.abs(Math.hypot(...n) - 1) < 1e-5)
      least = Math.min(least, dot(face, n) / size)
    }
    assert.ok(least > 0.2, `${mesh.id}: ${least}`)
  }
})

test('a coarser sphere level states its true error', () => {
  const sphere = sphereMesh('s', { radius: 1, segments: 32 })
  assert.equal(sphere.levels?.length, 2)
  // The middle of a chord over 1/16 turn is cos(pi / 16) from the centre.
  assert.ok(Math.abs(sphere.levels![0].error - (1 - Math.cos(Math.PI / 16)) * 2) < 0.02)
  assert.ok(sphere.levels![0].indices.length < sphere.indices.length / 3.5)
})

test('tangents follow the texture and the bitangent points up in the image', () => {
  const plane = planeMesh('p')
  const [t, n] = [point(plane.tangents!, 0, 4), point(plane.normals, 0)]
  assert.deepEqual(t.map(Math.round), [1, 0, 0])
  const w = plane.tangents![3]
  // v grows along +z on the plane, so up in the image is -z.
  assert.deepEqual(
    cross(n, t).map((v) => Math.round(v * w) + 0),
    [0, 0, -1],
  )
})

test('directions survive packing into 32 bits', () => {
  const decode = (x: number, y: number): Vec3 => {
    const z = 1 - Math.abs(x) - Math.abs(y)
    const t = Math.max(-z, 0)
    const v = [x - (x >= 0 ? t : -t), y - (y >= 0 ? t : -t), z]
    const l = Math.hypot(...v)
    return v.map((c) => c / l) as unknown as Vec3
  }
  for (let i = 0; i < 500; i++) {
    const [a, z] = [i * 2.399963, 1 - (2 * i + 1) / 500]
    const r = Math.sqrt(1 - z * z)
    const v: Vec3 = [r * Math.cos(a), r * Math.sin(a), z]
    const bits = packDirection(v)
    const out = decode(((bits & 0xffff) / 65535) * 2 - 1, ((bits >>> 16) / 65535) * 2 - 1)
    assert.ok(dot(out, v) > 1 - 1e-8, `${v} -> ${out}`)
    const tangent = packTangent(v, i % 2 ? -1 : 1)
    assert.equal(tangent >>> 31, i % 2)
    const back = decode(
      ((tangent & 0xffff) / 65535) * 2 - 1,
      (((tangent >>> 16) & 0x7fff) / 32767) * 2 - 1,
    )
    assert.ok(dot(back, v) > 1 - 1e-7)
  }
})

test('mips average light and not sRGB codes', () => {
  const pixels = Uint8Array.from([0, 0, 0, 255, 255, 255, 255, 255])
  const color = textureMips({ id: 't', width: 2, height: 1, encoding: 'color', pixels }, 2, 1)
  assert.equal(color.length, 2)
  // Half the light of white is 188 in sRGB.
  assert.deepEqual([...color[1].pixels], [188, 188, 188, 255])
  const data = textureMips({ id: 't', width: 2, height: 1, encoding: 'data', pixels }, 2, 1)
  assert.deepEqual([...data[1].pixels], [128, 128, 128, 255])
  const grown = textureMips({ id: 't', width: 2, height: 1, encoding: 'data', pixels }, 4, 2)
  assert.deepEqual(
    grown.map((mip) => [mip.width, mip.height]),
    [
      [4, 2],
      [2, 1],
      [1, 1],
    ],
  )
  assert.deepEqual([...grown[0].pixels].filter((_, i) => i % 4 === 0).slice(0, 4), [0, 64, 191, 255])
})

test('mesh options out of range are rejected with their name', () => {
  assert.throws(
    () => sphereMesh('ball', { segments: 3 }),
    (error) =>
      error instanceof EngineFault &&
      error.data.code === 'render.meshOption' &&
      error.path[1] === 'segments',
  )
})

test('rounded corners touch both sides and keep the way round', () => {
  const square: Point2[] = [
    [0, 0],
    [2, 0],
    [2, 2],
    [0, 2],
  ]
  const round = roundOutline(square, 0.5, 32)
  const area = round.reduce((sum, [x, y], i) => {
    const [p, q] = round[(i + 1) % round.length]
    return sum + (x * q - y * p) / 2
  }, 0)
  assert.ok(Math.abs(area - (4 - (4 - Math.PI) * 0.25)) < 1e-3, String(area))
  assert.ok(round.every(([x, y]) => x >= -1e-9 && y >= -1e-9 && x <= 2 + 1e-9 && y <= 2 + 1e-9))
  // Corners that turn the other way are rounded as well.
  assert.equal(roundOutline(angle, 0.1, 2).length, 18)
  assert.throws(() => extrudeMesh('x', { points: round, length: 2, bevel: 0.6 }), /bevel is wider/)
  assert.throws(() => extrudeMesh('x', { points: [...square].reverse(), length: 1 }), /counterclockwise/)
})

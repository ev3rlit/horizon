import assert from 'node:assert/strict'
import test from 'node:test'
import {
  cross,
  dot,
  geometry as indexed,
  sub,
  type Geometry,
  type Vectors,
} from '../packages/engine/src/geometry/index.js'
import {
  compile,
  execute,
  geometry as g,
  modifier,
  surface,
  transform,
  type Operation,
} from '../packages/engine/src/operation/index.js'
import { value } from './support/operation.js'

const read = <T>(expr: Operation<T>) => value(execute(value(compile(expr)), {}))
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} vs ${b}`)
const square = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
]

// Independent edge counts and Euler characteristic catch duplicated UV seam
// vertices even when every geometric position appears to be in the right place.
function inspect(mesh: Geometry, euler: number, boundary = 0) {
  const edges = new Map<string, number[]>()
  const uv = mesh.uv,
    normals = mesh.normals
  assert.ok(uv && normals)
  assert.equal(uv.length, mesh.corners.length)
  assert.equal(normals.length, mesh.corners.length)
  const split = mesh.positions.map(() => new Set<string>())
  for (let f = 0; f < mesh.faceKeys.length; f++) {
    const base = 3 * f
    const points = mesh.corners.slice(base, base + 3)
    const [a, b, c] = points.map((i) => mesh.positions[i])
    const normal = cross(sub(b, a), sub(c, a))
    const [p, q, r]: Vectors = uv.slice(base, base + 3)
    const det: number = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
    assert.ok(Math.abs(det) > 1e-12, mesh.key + ' collapsed UV at ' + f)
    for (let j = 0; j < 3; j++) {
      const from = points[j],
        to = points[(j + 1) % 3]
      const key = Math.min(from, to) + '/' + Math.max(from, to)
      const row = edges.get(key) ?? []
      row.push(Math.sign(to - from) * mesh.winding[f])
      edges.set(key, row)
      split[from].add(uv[base + j].join('/'))
      near(Math.hypot(...normals[base + j]), 1)
      assert.ok(
        dot(normal, normals[base + j]) * mesh.winding[f] > 0,
        mesh.key + ' reversed corner ' + (base + j),
      )
    }
  }
  let open = 0
  for (const row of edges.values()) {
    if (row.length === 1) open++
    else {
      assert.equal(row.length, 2)
      assert.equal(row[0], -row[1])
    }
  }
  assert.equal(open, boundary)
  assert.equal(mesh.positions.length - edges.size + mesh.faceKeys.length, euler)
  if (!boundary)
    assert.ok(
      split.some((s) => s.size > 1),
      mesh.key + ' missing UV split',
    )
}

test('closed primitives share seam points, retain UV splits and orient every shading corner outward', () => {
  for (const shape of [
    g.box([1, 2, 3]),
    g.sphere(1, 4),
    g.sphere(1, 14),
    g.cylinder(0.75, 3, 3),
    g.cylinder(0.75, 3, 17),
    g.cone(0.75, 3, 13),
    g.capsule(0.45, 2, 9),
    g.extrude(square, 0.4, 0.075),
    g.extrude(g.roundOutline(square, 0.2, 3), 0.4),
    g.tube(
      [
        [0, 1, 0],
        [0, -1, 0],
      ],
      0.3,
      9,
    ),
    g.tube(
      [
        [0, 0, 0],
        [1, 0, 0],
        [1, 1, 0],
      ],
      0.125,
      8,
    ),
    g.revolve(
      [
        [0, -1],
        [0.8, -1],
        [0.8, 1],
        [0, 1],
      ],
      9,
    ),
    g.torus(2, 0.25, 11, 7),
  ]) {
    const mesh = read(shape)
    const report = read(g.validate(shape))
    assert.ok(report.valid && report.closed, mesh.key + ' ' + JSON.stringify(report))
    inspect(mesh, mesh.key === 'torus' ? 0 : 2)
  }
})

test('cap and curved surface share exact coordinates without losing hard normals or longitudinal UVs', () => {
  const n = 17,
    r = 0.7,
    h = 2
  const cylinder = g.cylinder(r, h, n)
  const mesh = read(cylinder)
  const rim = mesh.positions.map((p, i) => ({ p, i })).filter(({ p }) => Math.hypot(p[0], p[2]) > 0.1)
  assert.equal(rim.length, 2 * n)
  for (const { i } of rim) {
    const ids = mesh.corners.flatMap((j, c) => (i === j ? [c] : []))
    assert.ok(ids.some((c) => Math.abs(mesh.normals![c][1]) === 1))
    assert.ok(ids.some((c) => mesh.normals![c][1] === 0))
  }
  const sphere = read(g.sphere(r, 12))
  const u = sphere.positions.map(() => new Set<number>())
  sphere.corners.forEach((j, c) => u[j].add(sphere.uv![c][0]))
  assert.equal(u.filter((s) => s.has(0) && s.has(1)).length, 5)
  assert.equal(sphere.positions.length, 12 * 5 + 2)
  const capsule = read(g.capsule(0.45, 2, 9))
  const poles = capsule.corners.flatMap((point, i) => {
    const [x, y, z] = capsule.positions[point]
    if (x !== 0 || z !== 0) return []
    near(capsule.normals![i][1], Math.sign(y))
    return [point]
  })
  assert.equal(new Set(poles).size, 2)
  assert.equal(poles.length, 18)
  const area = (n * r * r * Math.sin((2 * Math.PI) / n)) / 2
  near(read(g.volume(cylinder)), area * h)
  near(read(g.volume(g.cone(r, h, n))), (area * h) / 3)
  near(
    read(
      g.volume(
        g.tube(
          [
            [0, 0, 0],
            [0, h, 0],
          ],
          r,
          n,
        ),
      ),
    ),
    area * h,
  )
})

test('transpose-free sheet and surface evaluations share U cross V winding and support solidification', () => {
  const net = [
    [
      [0, 0, 0],
      [2, 0, 0],
    ],
    [
      [0, 3, 0],
      [2, 3, 0],
    ],
  ]
  const sheet = g.sheet(net)
  const patch = surface.tessellate(surface.bezier(net), 1, 1)
  for (const op of [sheet, patch]) {
    const mesh = read(op)
    inspect(mesh, 1, 4)
    const normal = read(g.sampleNormal(op, 0, [0.25, 0.25, 0.5]))
    near(normal[2], 1)
    near(read(g.area(op)), 6)
    const plate = modifier.solidify(op, 0.125)
    near(read(g.volume(plate)), 0.75)
    near(read(g.bounds(plate)).min[2], -0.125)
  }
  inspect(read(g.plane(2, 3, 3)), 1, 12)
})

test('merging reflected instances bakes winding once and keeps each corner paired with its UV and normal', () => {
  const original = g.cylinder(0.5, 1, 9)
  const mirror = g.transform(original, transform.mirror([1, 0, 0], 1.5))
  const flipped = read(mirror)
  assert.ok(flipped.winding.every((v) => v === -1))
  inspect(flipped, 2)
  const merged = g.merge([original, mirror])
  const result = read(merged)
  inspect(result, 4)
  assert.ok(result.winding.every((v) => v === 1))
  const n = flipped.corners.length
  for (let i = 0; i < n; i++) {
    const src = 3 * Math.floor(i / 3) + [0, 2, 1][i % 3]
    assert.deepEqual(result.uv![n + i], flipped.uv![src])
    assert.deepEqual(result.normals![n + i], flipped.normals![src])
    assert.deepEqual(result.positions[result.corners[n + i]], flipped.positions[flipped.corners[src]])
  }
  const split = modifier.subdivide(merged)
  inspect(read(split), 4)
  near(read(g.volume(split)), 2 * read(g.volume(original)))
  // At nine segments each cylinder faces the other with a chord.
  near(read(g.distance(original, mirror)), 3 - Math.cos(Math.PI / 9))
})

test('a displaced tube cap with a nearly planar triangle fan keeps its shared vertex without reporting a collision', () => {
  for (const [path, r, n] of [
    [
      [
        [0, 0, 0],
        [0, 2, 0],
      ],
      0.5,
      8,
    ],
    [
      [
        [0, 0, 0],
        [1, 0, 0],
        [1, 1, 0],
      ],
      0.1,
      8,
    ],
    [
      [
        [0, 0, 0],
        [1, -0.5, 0.45],
      ],
      0.12,
      48,
    ],
  ] as const) {
    const op = modifier.displace(g.tube(path, r, n), 0.001)
    assert.equal(read(g.checkSelfIntersection(op)), false)
    assert.equal(read(g.validate(op)).valid, true)
  }
  const first = indexed.create({
    key: 'a',
    positions: [
      [0, 0, 0],
      [2, 0, 0],
      [0, 2, 0],
    ],
    corners: [0, 1, 2],
  })
  for (const dz of [0, 1e-11, 1e-8]) {
    const second = indexed.create({
      key: 'b',
      positions: [
        [0.25, 0.25, -dz],
        [1, 0.25, dz],
        [0.25, 1, dz],
      ],
      corners: [0, 1, 2],
    })
    assert.equal(read(g.intersect(first, second)), true)
  }
})

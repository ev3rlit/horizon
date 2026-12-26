import assert from 'node:assert/strict'
import test from 'node:test'
import { Triangle, Vector3 } from 'three'
import { ConvexHull } from 'three/addons/math/ConvexHull.js'
import { armorSource } from '../examples/procedural-modeling/armor.js'
import { openModelSource, type SolidPart } from '../packages/engine/src/modeling/index.js'
import { value } from './support/operation.js'

// An independent construction: the outer hull of the corners left by the
// chamfer, two rectangular rings and a lid. No product topology or edit calls.
function reference(width: number, bevel: number, raised: boolean) {
  const points: Vector3[] = []
  for (const x of [-1, 1])
    for (const y of [-1, 1])
      for (const z of [-1, 1]) {
        for (const fixed of bevel ? [0, 1, 2] : [0]) {
          points.push(
            new Vector3(
              x * (width / 2 - (fixed === 0 ? 0 : bevel)),
              y * (2 - (fixed === 1 ? 0 : bevel)),
              z * (3 - (fixed === 2 ? 0 : bevel)),
            ),
          )
        }
      }
  const hull = new ConvexHull().setFromPoints(points)
  const faces = hull.faces.map(({ edge }) => [
    edge.tail().point,
    edge.head().point,
    edge.next.head().point,
  ])
  if (!raised) return faces
  const shell = faces.filter((f) => f.some((p) => p.y !== 2))
  assert.equal(faces.length - shell.length, 2)
  const ring = (margin: number, y: number) => {
    const x = width / 2 - margin,
      z = 3 - margin
    return [new Vector3(-x, y, -z), new Vector3(-x, y, z), new Vector3(x, y, z), new Vector3(x, y, -z)]
  }
  const rim = ring(bevel, 2),
    inner = ring(bevel + 0.2, 2),
    cap = ring(bevel + 0.2, 2.5)
  for (const [outer, inside] of [
    [rim, inner],
    [inner, cap],
  ]) {
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4
      shell.push([outer[i], outer[j], inside[j], inside[i]])
    }
  }
  shell.push(cap)
  return shell
}

// The same flat patch may be triangulated around either diagonal. Inspect
// directed crease edges, discard interior diagonals and require each edge's
// reverse. Only this fixture is known to have no coincident distinct vertices.
function measure(loops: Vector3[][], pointId: (p: Vector3) => number) {
  const edges = new Map<string, Vector3>()
  let area = 0,
    volume = 0
  for (const loop of loops) {
    const normal = new Triangle(loop[0], loop[1], loop[2]).getNormal(new Vector3())
    for (let i = 0; i < loop.length; i++) {
      const key = pointId(loop[i]) + '/' + pointId(loop[(i + 1) % loop.length])
      assert.ok(!edges.has(key), 'duplicate directed edge ' + key)
      edges.set(key, normal)
    }
    for (let i = 2; i < loop.length; i++) {
      const tri = new Triangle(loop[0], loop[i - 1], loop[i])
      area += tri.getArea()
      volume += tri.a.dot(new Vector3().crossVectors(tri.b, tri.c)) / 6
    }
  }
  const creases = new Map<string, Vector3>()
  for (const [key, normal] of edges) {
    const opposite = edges.get(key.split('/').reverse().join('/'))
    assert.ok(opposite, 'open boundary at ' + key)
    if (normal.distanceTo(opposite) > 1e-8) creases.set(key, normal)
  }
  return { area, volume, creases }
}

function compare(part: SolidPart, expected: Vector3[][], center: number, volume: number) {
  assert.deepEqual(part.matrix, [1, 0, 0, 0, 1, 0, 0, 0, 1, center, 0, 0])
  const actual = part.solid.vertices.map((p) => new Vector3(...p))
  const indexed = new Map(actual.map((p, i) => [p, i]))
  const seen = new Set<number>()
  const target = measure(expected, (p) => {
    const matches = actual.flatMap((v, i) => (p.distanceTo(v) <= 1e-5 ? [i] : []))
    assert.equal(matches.length, 1, 'expected a unique vertex at ' + p.toArray())
    seen.add(matches[0])
    return matches[0]
  })
  assert.equal(seen.size, actual.length)
  const measured = measure(
    part.solid.faces.map((f) => f.vertices.map((i) => actual[i])),
    (p) => indexed.get(p)!,
  )
  assert.deepEqual(new Set(measured.creases.keys()), new Set(target.creases.keys()))
  for (const [key, normal] of measured.creases) {
    assert.ok(normal.distanceTo(target.creases.get(key)!) < 1e-8, 'outward normal at ' + key)
  }
  assert.ok(Math.abs(measured.area - target.area) < 1e-5)
  assert.ok(Math.abs(measured.volume - target.volume) < 1e-4)
  assert.ok(Math.abs(measured.volume - volume) < 1e-4)
}

for (const [width, stage, leftVolume] of [
  [8, 'reference', 213.28],
  [10, 'reference', 266.88],
  [8, 'edited', 209.32266666666666],
  [10, 'edited', 262.36266666666666],
] as const) {
  test(`P1-A: ${stage} at ${width} m matches the independent hull, panel rings and untouched prototype`, () => {
    const { parts } = value(openModelSource(armorSource(stage, width)))
    assert.deepEqual(
      parts.map((p) => p.id),
      ['port', 'starboard'],
    )
    assert.deepEqual(
      parts.map((p) => p.solid.faces.length),
      [stage === 'edited' ? 34 : 14, 6],
    )
    compare(parts[0], reference(width, stage === 'edited' ? 0.2 : 0, true), -6, leftVolume)
    compare(parts[1], reference(width, 0, false), 6, width * 4 * 6)
  })
}

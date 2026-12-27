import test from 'node:test'
import assert from 'node:assert/strict'
import {
  boxSolid,
  openModelSource,
  projectModelSurface,
  type Solid,
  type XYZ,
  type CornerUV,
} from '../packages/engine/src/modeling/index.js'
import { problem, value } from './support/operation.js'
import { industrialCrate } from '../examples/procedural-modeling/crate.js'
import { armorSource } from '../examples/procedural-modeling/armor.js'
import { coverChart, bakeCover } from '../examples/procedural-modeling/cover.js'
import { styledCrate } from '../examples/procedural-modeling/corridor.js'

const near = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-6, x + ' != ' + y)
test('P2-C: project the high lid into an independent chart with full coverage, including the fan diagonal', () => {
  const high = styledCrate().parts[0].solid
  const { low, source, face } = coverChart(high)
  const points = [
    [0, 0],
    [3, 1],
    [-3, -1],
    [4.5, 2.5],
  ]
  const samples = points.map(([x, z]): CornerUV => [0.5 + x / 9.2, 0.5 - z / 5.2])
  const report = value(
    projectModelSurface(low, high, { face, sources: [source], distance: 0.05, samples }),
  )
  assert.equal(report.count, 4)
  assert.deepEqual(report.losses, [])
  report.hits.forEach((hit, i) => {
    assert.ok(hit)
    const [x, z] = points[i]
    near(hit.position[0], x)
    near(hit.position[1], 2.5)
    near(hit.position[2], z)
    near(hit.sourceUV[0], 0.5 + x / 10)
    near(hit.sourceUV[1], 0.5 - z / 6)
    near(hit.mask!, 0.5 + x / 10)
    near(Math.hypot(...hit.normal), 1)
  })
  const texture = bakeCover()
  assert.equal(texture.coverage, 512)
  near(texture.rgba[3], 0.04 + 0.92 / 64)
  near(texture.rgba.at(-1)!, 0.96 - 0.92 / 64)
})
test('P2-C: missing on the wider panel rejects required projection and reports optional holes without a substitute', () => {
  const high = industrialCrate(10)[0].solid
  const low = value(openModelSource(armorSource('reference'))).parts[0].solid
  const face = high.faces.find((f) => f.key[1] === 'cap')!.key
  const query = {
    face,
    sources: [{ key: face }],
    distance: 0.05,
    samples: [
      [0.5, 0.5],
      [0.98, 1 / 30],
    ],
  } as const
  const err = problem(projectModelSurface(low, high, query))
  assert.equal(err.code, 'model.projection')
  assert.deepEqual(err.path, ['samples', 1])
  assert.deepEqual(err.context, {
    face: JSON.stringify(face),
    uv: [0.98, 1 / 30],
    reason: 'missing',
    total: 2,
    missing: 1,
  })
  const report = value(projectModelSurface(low, high, { ...query, optional: true }))
  assert.deepEqual(report.losses, [{ index: 1, uv: query.samples[1], reason: 'missing' }])
  assert.equal(report.hits[1], null)
})
test('P2-C: preserve tangent handedness, reject a collapsed chart, wrong material, back face and out-of-range source', () => {
  const high = boxSolid('box', [2, 2, 2])
  const cap = high.faces[2]
  const low = (uv: readonly CornerUV[], y = 1, material?: string): Solid => ({
    vertices: cap.vertices.map((i) => [high.vertices[i][0], y, high.vertices[i][2]]),
    faces: [{ ...cap, vertices: [0, 1, 2, 3], uv, material }],
  })
  const source = { key: cap.key, normals: cap.uv.map((): XYZ => [1, 0, 1]) }
  const q = { face: cap.key, samples: [[0.25, 0.5]], sources: [source], distance: 0.05 } as const
  const reversed = low(
    cap.uv.map(([u, v]) => [1 - u, v]),
    0.95,
  )
  const hit = value(projectModelSurface(reversed, high, q)).hits[0]!
  near(hit.normal[0], -Math.SQRT1_2)
  near(hit.normal[2], Math.SQRT1_2)
  near(hit.sourceUV[0], 0.75)
  near(hit.distance, 0.05)
  assert.equal(problem(projectModelSurface(low(cap.uv, 0.9499), high, q)).code, 'model.projection')
  assert.equal(problem(projectModelSurface(low(cap.uv, 1, 'other'), high, q)).code, 'model.projection')
  assert.equal(
    problem(projectModelSurface(low(cap.uv, -1), high, { ...q, sources: [{ key: high.faces[3].key }] }))
      .code,
    'model.projection',
  )
  assert.equal(problem(projectModelSurface(low(cap.uv.map(() => [0, 0])), high, q)).code, 'model.uv')
  assert.equal(problem(projectModelSurface(low(cap.uv.slice(1)), high, q)).code, 'model.uv')
  assert.equal(
    problem(projectModelSurface(low(cap.uv), high, { ...q, sources: [source, source] })).code,
    'model.duplicateKey',
  )
})
test('P2-C: the first allowed surface is chosen from the front and near-equal separate surfaces are ambiguous', () => {
  const face = ['lo']
  const sheet = (y: number): Solid => ({
    vertices: [
      [0, y, 1],
      [1, y, 1],
      [0, y, 0],
    ],
    faces: [
      {
        key: face,
        vertices: [0, 1, 2],
        uv: [
          [0, 0],
          [1, 0],
          [0, 1],
        ],
      },
    ],
  })
  const pair = (y: number): Solid => ({
    vertices: [...sheet(0).vertices, ...sheet(y).vertices],
    faces: [...sheet(0).faces, { ...sheet(y).faces[0], key: ['hi'], vertices: [3, 4, 5] }],
  })
  const q = {
    face,
    sources: [{ key: face }, { key: ['hi'] }],
    samples: [[0.1, 0.1]],
    distance: 0.05,
  } as const
  assert.deepEqual(value(projectModelSurface(sheet(0), pair(0.02), q)).hits[0]!.source, ['hi'])
  assert.equal(problem(projectModelSurface(sheet(0), pair(0.000005), q)).context.reason, 'ambiguous')
})

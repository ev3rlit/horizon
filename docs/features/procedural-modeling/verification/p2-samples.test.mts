// CPU checks of the reference only. No device measurements.
import assert from 'node:assert/strict'
import test from 'node:test'
import { Ray, Vector3 } from 'three'
import { openModelSource, type XYZ } from 'everlight-engine/modeling'
import { value } from '../../../../tests/support/operation.ts'
import { cameraValues, lookAt, projectPoint } from '../../../../packages/rendering/src/host'
import { evaluateField, fields } from '../../../../packages/rendering/src/features'
import { corridorSource } from '../p2-input.mts'
import { reference } from './p2-reference.mts'

const position: XYZ = [40, 52, 3],
  size = [1280, 720] as const
const camera = {
  position,
  rotation: lookAt(position, [40, 2, 3], [0, 0, -1]),
  fov: 2 * Math.atan(0.5),
  near: 0.1,
  aperture: 8,
  shutter: 1 / 125,
  iso: 100,
}
const wear = evaluateField(fields.slot('surface.wear'), {
  slots: { 'surface.wear': fields.remap(fields.altitude(), [0, 4]) },
})
const near = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-7, `${x} vs ${y}`)
const rows = [...reference()]
test('B03: eight complete API/seed/pose grids, with one stable scratch per plate', () => {
  assert.equal(rows.length, 256)
  for (const key of ['texel', 'pixel', 'id'] as const) {
    const unique = rows.map((r) =>
      JSON.stringify([r.api, r.seed, r.pose, key === 'id' ? r.part : null, r[key]]),
    )
    assert.equal(new Set(unique).size, 256)
  }
  assert.equal(rows.filter((r) => r.rgba[1] === 1).length, 64)
  assert.deepEqual(
    [-1, 0, 4, 5].map((y) => wear(0, y, 0)),
    [0, 0, 1, 1],
  )
})

test('B03: keyed corner weights, engine placement and field match the four analytic rows before and after motion', () => {
  for (const seed of [42, 43]) {
    const corners = new Map<string, string>()
    for (const pose of [0, 1]) {
      const source = corridorSource()
      source.seed = seed
      for (const step of source.program.compose)
        if (source.outputs.includes(step.options.id as string))
          Object.assign(step.options, {
            rotation: [-pose * Math.atan2(3, 4), 0, 0],
            position: [(step.options.position as number[])[0], pose * 0.5, 3],
          })
      const { parts } = value(openModelSource(source))
      const { values } = cameraValues(camera, {
        render: size,
        output: size,
        frame: pose,
        time: pose / 60,
        delta: 1 / 60,
        jitter: false,
        seed,
        previous: null,
      })
      for (const r of rows.filter((r) => r.seed === seed && r.pose === pose && r.api === 'webgl2')) {
        const { solid, matrix: m } = parts.find((p) => p.id === r.part)!
        const face = solid.faces.find((f) => JSON.stringify(f.key) === JSON.stringify(r.face))!
        const keys = face.vertices.map((v, k) => [
          face.key,
          solid.vertexKeys![v],
          solid.vertexKeys![face.vertices[(k + 1) % 4]],
        ])
        if (!pose) corners.set(r.part, JSON.stringify(keys))
        assert.equal(JSON.stringify(keys), corners.get(r.part))
        const interpolate = (data: readonly (readonly number[])[], axis: number) =>
          r.corners.reduce((s, k, i) => s + data[k][axis] * r.weights[i], 0)
        const local = face.vertices.map((i) => solid.vertices[i])
        const transform = ([x, y, z]: readonly number[]): XYZ => {
          const axis = (i: number) => m[i] * x + m[i + 3] * y + m[i + 6] * z + m[i + 9]
          return [axis(0), axis(1), axis(2)]
        }
        const p = [0, 1, 2].map((k) => interpolate(local, k))
        const world = transform(p)
        p.forEach((x, i) => near(x, r.local[i]))
        world.forEach((x, i) => near(x, r.world[i]))
        const u = interpolate(face.uv!, 0),
          v = interpolate(face.uv!, 1)
        const scratch = Math.max(0, 1 - Math.max(Math.abs(u - 0.2) / 0.02, Math.abs(v - 0.25) / 0.06))
        const w = wear(...world)
        assert.ok(typeof w === 'number')
        ;[w, scratch, u, v].forEach((x, i) => near(x, r.rgba[i]))
        const projection = projectPoint(values, world)
        assert.ok(projection.w > 0 && projection.uv.every((t) => t > 0 && t < 1))
        assert.deepEqual(
          projection.uv.map((t, i) => Math.floor(t * size[i])),
          r.pixel,
        )
        const [x, y] = r.pixel
        const ray = new Ray(
          new Vector3(...position),
          new Vector3(x + 0.5 - 640, -720, y + 0.5 - 360).normalize(),
        )
        const tri = r.corners.map((k) => new Vector3(...transform(local[k])))
        const hit = ray.intersectTriangle(tri[0], tri[1], tri[2], true, new Vector3())
        assert.ok(hit, JSON.stringify(r))
        near(0.1 / (52 - hit.y), r.centreDepth)
      }
    }
  }
})

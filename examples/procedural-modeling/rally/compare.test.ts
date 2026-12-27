import assert from 'node:assert/strict'
import test from 'node:test'
import { Vector3 } from 'three'
import { repickModelFace } from '../../../packages/engine/src/modeling/index.js'
import { buildCar } from './car.js'
import { motion } from './camera.js'
import { matrix } from './parts.js'
import { compareMasks, compareTargets, compareMotion } from './compare.js'
import { rallyLod } from './lod.js'

const car = buildCar()
test('The closed body meets the drawing limits in both directions on all four views', () => {
  const overlays: string[] = []
  const results = compareMasks(car, (key, svg) => {
    assert.match(svg, /3840 2160/)
    assert.match(svg, /Projected mesh/)
    overlays.push(key)
  })
  assert.deepEqual(overlays, ['side', 'plan', 'front', 'rear'])
  for (const result of Object.values(results)) {
    assert.ok(result.actual.samples > 1000 && result.required.samples > 1000)
    assert.equal(result.p95, Math.max(result.actual.p95, result.required.p95))
    assert.equal(result.max, Math.max(result.actual.max, result.required.max))
    assert.ok(Number.isFinite(result.max) && result.max >= result.p95)
    assert.equal(result.pass, result.p95 <= 2 && result.max <= 5)
    assert.ok(result.pass, 'Body silhouette outside drawing tolerances ' + JSON.stringify(result))
  }
  assert.throws(() => compareMasks(buildCar({ door: 15 })), /Closed baseline/)
})
test('D/E fixed probes retain occluders and select both windscreen and interior', () => {
  const rays = compareTargets(car)
  assert.equal(rays.length, 12)
  for (const r of rays) {
    assert.ok(r.first.matches && r.opaque.matches, r.shot)
    assert.equal(r.pass, r.visible)
  }
  const glass = rays.find((r) => r.shot === 'Eglass')!
  assert.equal(glass.first.expected, 'TopScreen')
  assert.match(glass.opaque.selected!, /WheelRim/)
  const doors = rays.filter((r) => r.shot === 'Edoor')
  assert.deepEqual(
    doors.map((r) => r.door),
    [0, 32.5, 65],
  )
  assert.notEqual(doors[0].first.expected, doors[2].first.expected)
})
test('Distant wheel relief changes index buffers only and re-picks a detailed face in the same pose', () => {
  const lod = rallyLod(car),
    step = (index: number) => {
      const { camera, state } = motion(index)
      return lod.update(state, camera)
    }
  assert.equal(step(0).level, 0)
  const { artifact, full, level } = step(399)
  assert.equal(level, 1)
  const i = full.instances.findIndex((item, i) => item.mesh !== artifact.instances[i].mesh)
  assert.ok(i >= 0)
  const { mesh, matrix: transform, id } = full.instances[i]
  const reduced = artifact.instances[i].mesh
  assert.strictEqual(reduced.positions, mesh.positions)
  assert.ok(reduced.indices.length < mesh.indices.length)
  assert.equal(reduced.faces.length, 0)
  const [a, b, c] = [0, 1, 2].map((k) =>
    new Vector3().fromArray(mesh.positions, 3 * mesh.indices[k]).applyMatrix4(matrix(transform)),
  )
  const center = a.clone().add(b).add(c).divideScalar(3)
  const normal = b.sub(a).cross(c.sub(a)).normalize()
  const ray = {
    instance: id,
    revision: full.revision,
    origin: center.addScaledVector(normal, 0.00005).toArray(),
    direction: normal.negate().toArray(),
  }
  const pick = repickModelFace(full, ray)
  assert.ok(pick.ok && pick.value.face)
  assert.equal(repickModelFace(step(599).full, ray).ok, false)
  assert.equal(step(599).level, 0)
})
test('F compares all 600 projections and all 27,000 visible or background selections', () => {
  const pairs = compareMotion(car)
  assert.equal(pairs.length, 600)
  assert.ok(pairs.some((p) => p.level === 1))
  assert.equal(pairs.at(-1)!.level, 0)
  const expected = new Set<string | null>()
  for (const [i, pair] of pairs.entries()) {
    assert.equal(pair.index, i)
    assert.equal(pair.rays.length, 45)
    assert.equal(pair.matches, 45, 'selection at ' + i)
    assert.ok(pair.openings && pair.errorPx <= 1, 'opening or outline at ' + i)
    for (const ray of pair.rays) expected.add(ray.expected)
  }
  assert.ok(expected.has(null) && expected.size > 10)
})

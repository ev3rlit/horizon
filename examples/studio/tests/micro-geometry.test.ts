import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as T from 'three/webgpu'
import { MicroMesh, microGeometry, microMaterial } from '../../../src/three/virtual/micro'
import { readCrags } from '../../../src/three/crags'
import { parseWorld } from '../../../packages/engine/src/world'
import {
  microLevels,
  microDetail,
  microEdge,
  type MicroLevel,
  type RockSurface,
} from '../../../src/three/virtual/micro-mesh'

const { shapes, variants } = readCrags(
  Uint8Array.from(readFileSync('examples/studio/assets/alpine/crags.bin')).buffer,
)
function source(i: number): RockSurface {
  const g = shapes[variants * 3 + i]
  return {
    position: g.attributes.position.array as Float32Array,
    normal: g.attributes.normal.array as Float32Array,
    uv: g.attributes.uv.array as Float32Array,
    index: g.index!.array as Uint16Array,
  }
}

// Compute the exact minimum signed area over t in [0,1] independently of
// the limiter, fitting the quadratic at t=0, 1/2, 1. Endpoints alone miss
// triangles that turn over twice.
function orientation({ position: p, target: q, index }: MicroLevel) {
  let minimum = 1
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i] * 3,
      b = index[i + 1] * 3,
      c = index[i + 2] * 3
    const x = p[b] - p[a],
      y = p[b + 1] - p[a + 1],
      z = p[b + 2] - p[a + 2]
    const u = p[c] - p[a],
      v = p[c + 1] - p[a + 1],
      w = p[c + 2] - p[a + 2]
    const nx = y * w - z * v,
      ny = z * u - x * w,
      nz = x * v - y * u
    const area = nx * nx + ny * ny + nz * nz
    function signed(t: number) {
      const r = 1 - t
      const h = x * r + (q[b] - q[a]) * t,
        k = y * r + (q[b + 1] - q[a + 1]) * t,
        l = z * r + (q[b + 2] - q[a + 2]) * t
      const s = u * r + (q[c] - q[a]) * t,
        m = v * r + (q[c + 1] - q[a + 1]) * t,
        n = w * r + (q[c + 2] - q[a + 2]) * t
      return ((k * n - l * m) * nx + (l * s - h * n) * ny + (h * m - k * s) * nz) / area
    }
    const end = signed(1)
    const A = 2 * (end + 1 - 2 * signed(0.5)),
      B = end - 1 - A
    minimum = Math.min(minimum, end)
    if (A > 0 && B < 0 && B > -2 * A) minimum = Math.min(minimum, 1 - (B * B) / (4 * A))
  }
  assert.ok(minimum >= 0.124999, 'area lower bound ' + minimum)
  return minimum
}

// A zero-height copy supplies coordinates for the geometric quotient.
// For every old directed edge, reconstruct the required half-edges on
// that surface. Remove them from the new mesh and cancel interior edges.
// Open borders in the original scan are legal. New borders are not.
function checkLevel(
  parent: RockSurface,
  flat: MicroLevel,
  level: MicroLevel,
  step: number,
  amplitude: number,
) {
  const { index, position: p, target, normal, targetNormal } = level
  const rest = flat.position,
    n = p.length / 3
  assert.ok(index.length > parent.index.length && index.length <= parent.index.length * 4)
  assert.deepEqual(index, flat.index)
  assert.deepEqual(p.subarray(0, parent.position.length), parent.position)
  assert.deepEqual(normal.subarray(0, parent.normal.length), parent.normal)
  assert.deepEqual(level.uv.subarray(0, parent.uv.length), parent.uv)
  const ids = new Map<string, number>()
  const welded = new Uint32Array(n)
  let joins = 0,
    changed = 0
  for (let i = 0; i < n; i++) {
    const k = i * 3,
      key = rest[k] + ',' + rest[k + 1] + ',' + rest[k + 2]
    const first = ids.get(key)
    if (first !== undefined) {
      joins++
      for (const attr of [p, normal, target, targetNormal])
        for (let j = 0; j < 3; j++) {
          if (attr[first * 3 + j] !== attr[k + j]) assert.fail('Split UV seam at ' + key)
        }
    } else ids.set(key, i)
    welded[i] = first ?? i
    const d = Math.hypot(target[k] - rest[k], target[k + 1] - rest[k + 1], target[k + 2] - rest[k + 2])
    if (!(d <= amplitude + 1e-6)) assert.fail('Displacement exceeded amplitude')
    if (d > amplitude * 0.01) changed++
    const length = Math.hypot(targetNormal[k], targetNormal[k + 1], targetNormal[k + 2])
    if (!(Math.abs(length - 1) < 1e-6)) assert.fail('Non-unit normal')
  }
  assert.ok(changed > n * 0.8)
  const balance = new Map<number, number>()
  function add(a: number, b: number, sign: number) {
    const key = Math.min(a, b) * n + Math.max(a, b)
    const count = (balance.get(key) ?? 0) + (a < b ? sign : -sign)
    if (count) balance.set(key, count)
    else balance.delete(key)
  }
  for (let i = 0; i < index.length; i += 3) {
    const a = welded[index[i]],
      b = welded[index[i + 1]],
      c = welded[index[i + 2]]
    add(a, b, 1)
    add(b, c, 1)
    add(c, a, 1)
  }
  const visited = new Set<number>()
  const half = (x: number, y: number) => Math.fround((x + y) * 0.5)
  const old = parent.index
  for (let i = 0; i < old.length; i += 3)
    for (let j = 0; j < 3; j++) {
      const a = welded[old[i + j]],
        b = welded[old[i + ((j + 1) % 3)]]
      const s = a * 3,
        t = b * 3
      const length = Math.hypot(rest[s] - rest[t], rest[s + 1] - rest[t + 1], rest[s + 2] - rest[t + 2])
      if (length <= microEdge / 2 ** step) {
        add(a, b, -1)
      } else {
        const key =
          half(rest[s], rest[t]) +
          ',' +
          half(rest[s + 1], rest[t + 1]) +
          ',' +
          half(rest[s + 2], rest[t + 2])
        const m = ids.get(key)
        if (m === undefined) assert.fail('Missing shared midpoint')
        if (!visited.has(m)) {
          visited.add(m)
          for (let j = 0; j < 3; j++)
            for (const attr of [p, normal]) {
              if (half(attr[s + j], attr[t + j]) !== attr[m * 3 + j])
                assert.fail('Morph did not start on the previous surface')
            }
        }
        add(a, m, -1)
        add(m, b, -1)
      }
    }
  assert.equal(balance.size, 0)
  return joins
}

test('near rocks · welded seams, directed boundaries, dyadic morphs and fold-free displacement', () => {
  let triangles = 0,
    seams = 0,
    minArea = 1
  const count = process.env.ALL_MICRO === '1' ? variants : 2
  for (let i = 0; i < count; i++) {
    const base = source(i)
    const flat = microLevels(base, i, 0)
    const displaced = microLevels(base, i, 0.009)
    let prior = base
    for (let step = 0; step < displaced.length; step++) {
      const level = displaced[step]
      triangles += level.index.length / 3
      seams += checkLevel(prior, flat[step], level, step, 0.009)
      minArea = Math.min(minArea, orientation(level))
      prior = { ...level, position: level.target, normal: level.targetNormal }
    }
    for (const level of microLevels(base, i, 0.018)) minArea = Math.min(minArea, orientation(level))
  }
  assert.ok(seams > 0)
  console.log({ variants: count, triangles, seams, minArea })
})

test('micropolygons · two draws sharing a shader have independent displacements, bounds and picking', () => {
  const level = microLevels(source(0), 0, 0.018)[0]
  const geometry = microGeometry(level)
  const material = microMaterial(new T.MeshBasicNodeMaterial())
  const a = new MicroMesh(geometry, material),
    b = new MicroMesh(geometry, material)
  a.userData.microWeight = 0.25
  b.userData.microWeight = 0.83
  assert.deepEqual(geometry.morphAttributes, {})
  assert.ok(material.castShadowPositionNode && material.positionNode)
  const base = new T.Vector3(),
    end = new T.Vector3(),
    p = new T.Vector3()
  let separated = 0
  for (let i = 0; i < level.position.length / 3; i += 7) {
    base.fromArray(level.position, 3 * i)
    end.fromArray(level.target, 3 * i)
    assert.ok(geometry.boundingBox!.containsPoint(base) && geometry.boundingBox!.containsPoint(end))
    for (const draw of [a, b]) {
      draw.getVertexPosition(i, p)
      assert.ok(geometry.boundingSphere!.containsPoint(p))
      assert.ok(p.distanceTo(base.clone().lerp(end, draw.userData.microWeight)) < 1e-7)
    }
    if (a.getVertexPosition(i, new T.Vector3()).distanceTo(p) > 1e-4) separated++
  }
  assert.ok(separated > 10)
  a.dispose()
  b.dispose()
  geometry.dispose()
  material.dispose()
})

test('projection · monotone level and continuous weight both ways, no oscillation in dead band', () => {
  const error = 1.35
  for (const direction of [1, -1]) {
    let last = direction === 1 ? 0 : 3,
      prior = last
    const path = [last]
    for (let i = 0; i <= 4000; i++) {
      const pixels = (direction === 1 ? i : 4000 - i) * 0.1
      const { level, weight } = microDetail(pixels, error, last)
      const progress = level ? level - 1 + weight : 0
      assert.ok(weight >= 0 && weight <= 1)
      assert.ok((progress - prior) * direction >= -1e-8)
      assert.ok(Math.abs(progress - prior) < 0.01)
      if (last !== level) path.push(level)
      last = level
      prior = progress
    }
    assert.deepEqual(path, direction === 1 ? [0, 1, 2, 3] : [3, 2, 1, 0])
  }
  for (let i = 0; i < 3; i++) {
    const threshold = (2 ** i * error) / microEdge
    for (const start of [i, i + 1]) {
      let last = start
      for (let n = 0; n < 120; n++) {
        const result = microDetail(threshold * (n % 2 ? 0.97 : 1.03), error, last)
        assert.equal(result.level, start)
        assert.equal(result.weight, start === i && i > 0 ? 1 : 0)
        last = result.level
      }
    }
  }
})

test('micro geometry is opt-in and bounded by the world schema', () => {
  const raw = JSON.parse(readFileSync('examples/studio/worlds/08-romsdalen.json', 'utf8'))
  assert.equal(parseWorld(JSON.stringify(raw)).render.virtualGeometry?.micro, undefined)
  raw.render.virtualGeometry = { raster: 'direct', micro: {} }
  const micro = () => parseWorld(JSON.stringify(raw)).render.virtualGeometry!.micro!
  assert.deepEqual(micro(), { rocks: 5, triangles: 512000, pixelError: 1.35, amplitude: 0.009 })
  for (const opts of [
    { rocks: 0 },
    { rocks: 13 },
    { triangles: -1 },
    { triangles: 2e6 + 1 },
    { pixelError: 0 },
    { amplitude: 0.019 },
    { blend: true },
  ]) {
    raw.render.virtualGeometry.micro = opts
    assert.throws(micro)
  }
  raw.render.virtualGeometry.micro = { triangles: 0 }
  assert.equal(micro().triangles, 0)
})

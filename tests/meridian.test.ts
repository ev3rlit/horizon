import test from 'node:test'
import assert from 'node:assert/strict'
import { visibilitySpans, submitCasters, submitView } from '../examples/studio/meridian/visibility'
import { geometry, floorAt, allowed, views, stations, gates } from '../examples/studio/meridian/world'
import { walkingSurface, groundGrid, submitGround } from '../examples/studio/meridian/ground'
import { shadowCount, shadowSize, updateWindows } from '../examples/studio/meridian/shadow'
import { orientProbe, probeOrigins } from '../examples/studio/meridian/reflections'
import { atlasSide, receiverFootprints, receiverSamples } from '../examples/studio/meridian/bounce'
import {
  bend,
  gauge,
  repeats,
  returnPath,
  rollingRadius,
  truckYaw,
} from '../examples/studio/meridian/tyre'
import { windField, windMesh, windHeight } from '../examples/studio/meridian/windrows'
import { folds, foldAngle, footingScale } from '../examples/studio/meridian/support'
import { tourPose, tourSeconds } from '../examples/studio/meridian/tour'
import { suitOcclusion } from '../examples/studio/meridian/suit-light'

const mesh = geometry()

test('Garment accessibility distinguishes both sides of a plate and preserves pose IDs', () => {
  const points: number[] = [0, 0, 0, 0, 1, 0, 4]
  const add = (x: number, y: number, z: number, up: number) => points.push(x, y, z, 0, up, 0, 312)
  for (const [x, z] of [
    [-0.42, -0.42],
    [0.42, -0.42],
    [0.42, 0.42],
    [-0.42, 0.42],
  ])
    add(x, 1, z, 1)
  for (const y of [0.956, 1.044]) {
    add(0, y, 0, 1)
    add(0, y, 0, -1)
  }
  suitOcclusion(points, [0, 0, 0, 1, 2, 3, 1, 3, 4], 7, 3)
  assert.equal(points[6], 4)
  const occlusion = (i: number) => 2 * (points[7 * i + 6] - 312)
  assert(occlusion(5) > 0.75 && occlusion(8) > 0.75)
  assert.equal(occlusion(6), 0)
  assert.equal(occlusion(7), 0)
  const { vertices, indices, batches } = mesh
  const gear = batches.at(-2)!
  const poses = new Set<number>()
  for (let j = gear.first; j < gear.first + gear.count; j++) {
    const m = vertices[7 * indices[j] + 6]
    assert(m - Math.floor(m) <= 0.5)
    const pose = Math.floor(m * 0.01)
    poses.add(pose)
    assert(Math.floor(m) - 100 * pose >= 1 && Math.floor(m) - 100 * pose <= 13)
    if ((j - gear.first) % 3 !== 0)
      assert.equal(Math.floor(m), Math.floor(vertices[7 * indices[j - 1] + 6]))
  }
  assert.deepEqual([...poses].sort(), [1, 2, 4])
})

test('Walking loads alternate and persist across more than 32 steps, then relax while idle', () => {
  const surface = walkingSurface('sand')
  for (let index = 0; index < 48; index++) {
    const z = -4000 - 0.84 * index
    assert(surface.step(0, z, 0, 0, index, false))
    const x = index % 2 ? 0.11 : -0.11
    assert(surface.height(x, z, 0) < -0.008)
    assert.equal(surface.height(-x, z, 0), 0)
    surface.field.advance(0.35)
  }
  const first = surface.height(-0.11, -4000, 0)
  assert(first < 0)
  surface.field.advance(55)
  assert(surface.height(-0.11, -4000, 0) > first)
  assert.equal(surface.field.stats.evictions, 0)
})

test('Loose deposits follow compression while metal above the same XZ remains rigid', () => {
  const surface = walkingSurface('snow')
  assert(!surface.step(101, 47, floorAt(101, 47), 0, 0, false))
  assert(!surface.step(101, 91, 22, 0, 0, true))
  assert.equal(surface.field.stats.tiles, 0)
  assert(surface.step(101, 91, 0, 0, 0, false))
  const offset = surface.field.displacementAt(100.89, 91)
  assert(offset < 0)
  assert.equal(surface.height(100.89, 91, 0.18), 0.18 + offset)
  assert.equal(surface.height(100.89, 91, 22), 22)
  const top = floorAt(101, 66)
  assert(!surface.step(101, 66, top, 0, 1, true))
  assert(surface.step(101, 66, 0.12, 0, 1, true))
  assert(surface.height(101.11, 66, 0.12) < 0.12)
  assert.equal(surface.height(101.11, 66, top), top)
})

test('Meridian overlooks and initial locations have a walkable surface', () => {
  for (const [x, y, z] of views) {
    assert.equal(floorAt(x, z), y)
    assert(allowed(x, z, y))
  }
  for (const [x, z] of stations) assert.equal(allowed(x, z, 0), false)
  assert(!allowed(3, 43, 0))
  assert(!allowed(15, 46, 0))
  assert(!allowed(8.24, 42.21, 0))
})
test('Stair edges stay below the movement threshold, rails stop lateral drops', () => {
  let last = 0,
    steps = 0
  for (let i = 0; i < 500; i++) {
    const z = 44 + i * 0.1,
      y = floorAt(101, z)
    assert(allowed(101, z, y))
    assert(Math.abs(y - last) < 0.3)
    if (y > last) steps++
    last = y
  }
  assert.equal(last, 22)
  assert.equal(steps, 120)
  assert(floorAt(101, 66) - floorAt(103, 66) > 0.3)
})
test('WebGPU mesh has contiguous batches, finite unit normals and valid indices', () => {
  const { vertices, indices, batches, groundCount } = mesh
  let start = 6 + groundCount
  for (const b of batches) {
    assert.equal(b.first, start)
    assert.equal(b.count % 3, 0)
    for (let j = b.first; j < b.first + b.count; j++) {
      const v = indices[j] * 7
      const dx = vertices[v] - b.x,
        dy = vertices[v + 1] - b.radius * 0.4,
        dz = vertices[v + 2] - b.z
      assert(
        dx * dx + dy * dy + dz * dz <= b.radius ** 2,
        'Geometry falls outside visibility bound at ' + b.first,
      )
    }
    start += b.count
  }
  assert.equal(start, indices.length)
  assert(vertices.every(Number.isFinite))
  assert(indices.every((i) => i < vertices.length / 7))
  for (let j = 3; j < vertices.length; j += 7)
    assert(Math.abs(Math.hypot(vertices[j], vertices[j + 1], vertices[j + 2]) - 1) < 1e-5)
})

test('The folded pedestal, its chamfers and the walk boundary share a section', () => {
  const half = Math.PI / folds
  const radius = (a: number) => footingScale(foldAngle + a)
  assert(Math.abs(radius(half) - Math.cos(half)) < 1e-12)
  assert(radius(0) < 1 && radius(0) > 0.996)
  for (let j = 0; j <= 128; j++) {
    const a = (half * j) / 128
    assert(Math.abs(radius(a) - radius(-a)) < 1e-12)
    assert(Math.abs(radius(a) - radius(a + 2 * half)) < 1e-12)
    const at = (r: number) =>
      allowed(
        64 + Math.sin(foldAngle + a) * r * radius(a),
        94 + Math.cos(foldAngle + a) * r * radius(a),
        0,
      )
    assert.equal(at(31.1), false)
    assert.equal(at(31.9), true)
  }
})

test('Both directions of diffuse transfer preserve the shell and unit irradiance', () => {
  const { vertices, indices, batches } = mesh
  const { first, count } = batches[0]
  const { points, directions, remap, base, size, patches } = receiverSamples(
    vertices,
    indices,
    first,
    count,
  )
  assert(size > 9000 && size < remap.length && points.length === 8 * size)
  const used = new Set<number>()
  for (let i = first; i < first + count; i++) {
    const v = indices[i] * 7
    if (vertices[v + 6] !== 20) continue
    const slot = remap[indices[i] - base]
    used.add(slot)
    for (let k = 0; k < 6; k++)
      assert(Math.abs(points[slot * 8 + k + (k >= 3 ? 1 : 0)] - vertices[v + k]) < 0.0002)
  }
  assert.equal(used.size, size)
  let integral = 0
  for (let i = 0; i < directions.length; i += 4) {
    const [x, y, z, rayLength] = directions.subarray(i, i + 4)
    assert(y < 0 && Math.abs(Math.hypot(x, y, z) - 1) < 1e-6)
    assert(Math.abs(y * rayLength + 1) < 1e-6)
    integral -= (2 * y) / 256
  }
  assert(Math.abs(integral - 1) < 1e-6)
  assert(patches.every(Number.isFinite))
  let area = 0
  for (let i = 0; i < patches.length; i += 8) {
    const [weight, x, y, z, node] = patches.subarray(i + 3, i + 8)
    assert(weight > 0 && Math.abs(Math.hypot(x, y, z) - 1) < 1e-6)
    assert(used.has(node))
    area += weight
  }
  // Integrate the unreduced triangles separately. Rendering with a different
  // dish profile may change the total area but must never lose an emitter.
  let surfaceArea = 0
  for (let i = first; i < first + count; i += 3) {
    const a = indices[i] * 7
    if (vertices[a + 6] !== 20 || vertices[a + 4] > 0.53) continue
    const lengths = [0, 1, 2].map((k) => {
      const b = indices[i + k] * 7,
        c = indices[i + ((k + 1) % 3)] * 7
      return Math.hypot(...[0, 1, 2].map((j) => vertices[b + j] - vertices[c + j]))
    })
    const s = lengths.reduce((x, y) => x + y, 0) / 2
    surfaceArea += Math.sqrt(
      Math.max(
        0,
        lengths.reduce((v, side) => v * (s - side), s),
      ),
    )
  }
  assert(surfaceArea > Math.PI * 100 ** 2)
  assert(Math.abs(area / surfaceArea - 1) < 1e-6)
})

test('The distant light field leaves 07 to the dynamic solve and falls off in open salt', () => {
  const field = receiverFootprints(stations)
  assert.equal(field.length, 2 * atlasSide ** 2)
  const sample = (x: number, z: number) => {
    const i = Math.floor(x / 16) + atlasSide / 2
    const j = Math.floor(z / 16) + atlasSide / 2
    const k = 2 * (i + j * atlasSide)
    return [field[k], field[k + 1]]
  }
  // The two channels are sky coverage and the projected warm reflector.
  const gap = sample(-247, 416)
  assert(gap.every((v) => v > 0 && v < 65))
  for (const [x, z] of stations.slice(1)) {
    const [sky, warm] = sample(x, z)
    assert(sky > 215 && warm > 95 && warm < sky)
  }
  assert(sample(64, 94).every((v) => v < 10))
  assert.deepEqual(sample(-350, -7350), [0, 0])
  assert(receiverFootprints(stations.slice(0, 1)).every((value) => value === 0))
})

test('All six tread crowns meet the salt and match the printed pitch', () => {
  const { vertices, indices, batches } = mesh
  const truck = batches.find((b) => b.x === 3 && b.z === 43)!
  const axles = [-2.13, 1.1, 2.57]
  const wheels = Array.from({ length: 6 }, () => ({ low: Infinity, high: -Infinity, lugs: 0 }))
  for (let i = truck.first; i < truck.first + truck.count; i++) {
    const k = indices[i] * 7
    if (vertices[k + 6] !== 11) continue
    const dx = vertices[k] - 3,
      dz = vertices[k + 2] - 43
    const x = dx * Math.cos(0.294) + dz * Math.sin(0.294)
    const z = dz * Math.cos(0.294) - dx * Math.sin(0.294)
    const axle = axles.findIndex((cx) => Math.abs(cx - x) < 0.64)
    if (axle < 0 || Math.abs(Math.abs(z) - 1.09) > 0.206) continue
    const y = vertices[k + 1]
    const wheel = wheels[axle * 2 + Number(z > 0)]
    wheel.low = Math.min(wheel.low, y)
    wheel.high = Math.max(wheel.high, y)
    if (Math.abs(Math.hypot(x - axles[axle], y - 0.62) - rollingRadius) < 0.00002) wheel.lugs++
  }
  for (const wheel of wheels) {
    assert(wheel.low > -0.0125 && wheel.low < 0)
    assert(wheel.high > 1.24 && wheel.high < 1.26)
    assert(wheel.lugs >= repeats * 2 * 6)
  }
  assert(Math.abs((Math.PI * 2 * rollingRadius) / repeats - (Math.PI * 2) / 54.24) < 1e-8)
})

test('Both tyre paths are tangent to the incoming straight and all three parked axles', () => {
  const [cx, cz, r] = bend
  for (const side of [-1, 1]) {
    const lane = side * gauge
    for (const axle of [-2.13, 1.1, 2.57]) {
      const x = 3 + axle * Math.cos(truckYaw) - lane * Math.sin(truckYaw)
      const z = 43 + axle * Math.sin(truckYaw) + lane * Math.cos(truckYaw)
      assert(Math.abs(returnPath(x, z) - lane) < 1e-9)
    }
    assert(Math.abs(returnPath(18, 14.55 - lane) - lane) < 1e-9)
    for (let k = 0; k <= 256; k++) {
      const a = Math.PI / 2 + truckYaw + ((Math.PI - truckYaw) * k) / 256
      const u = Math.cos(a),
        v = Math.sin(a)
      const x = cx + u * (r + lane),
        z = cz + v * (r + lane)
      assert(Math.abs(returnPath(x, z) - lane) < 1e-9)
      for (const step of [-0.01, 0.01]) {
        assert(Math.abs(returnPath(x + step * v, z - step * u) - lane) < 0.000005)
      }
    }
  }
})

test('Main deposits follow the walkable height and meet the salt at their edge', () => {
  let maxHeight = 0,
    maxStep = 0
  for (let j = 0; j < 192; j++) {
    const a = (j / 192) * Math.PI * 2
    const sample = (r: number) => floorAt(64 + Math.cos(a) * r, 94 + Math.sin(a) * r, 0)
    let y = sample(31.4)
    for (let i = 1; i <= 65; i++) {
      const next = sample(31.4 + i * 0.12)
      maxStep = Math.max(maxStep, Math.abs(y - next))
      maxHeight = Math.max(maxHeight, next)
      y = next
    }
    assert.equal(y, 0)
  }
  assert(maxHeight > 1 && maxHeight < 2.3, 'Drifts should wrap the footing, not cover the ladders')
  assert(maxStep < 0.3, 'A 12 cm walking step hits a vertical discontinuity of ' + maxStep)
})

test('The salt apron wraps the cabin while leaving a clear approach to the door', () => {
  let peak = 0
  for (let j = 0; j < 80; j++) {
    const z = 39 + j * 0.1
    let last = 0
    for (let i = 0; i < 90; i++) {
      const x = 9 + i * 0.12
      const h = floorAt(x, z, 0)
      if (allowed(x, z, 0)) {
        assert(Math.abs(last - h) < 0.3)
        peak = Math.max(peak, h)
      }
      if (x > 16) assert.equal(h, 0)
      last = h
    }
  }
  assert(peak > 0.12 && peak < 0.28)
})

test('The west array leaves the camp sunlit and casts shade across the foreground', () => {
  // Project the actual triangles onto the plain along the opening sun ray.
  // Testing the mesh catches changes to tilt or flange width as well as placement.
  const { vertices, indices, batches } = mesh
  const lx = -Math.cos(-0.756) / Math.tan(0.273)
  const lz = -Math.sin(-0.756) / Math.tan(0.273)
  const insideShadow = (x: number, z: number) => {
    for (const batch of batches.slice(1, 4)) {
      for (let k = batch.first; k < batch.first + batch.count; k += 3) {
        let left = 0,
          right = 0
        for (let j = 0; j < 3; j++) {
          const a = indices[k + j] * 7,
            b = indices[k + ((j + 1) % 3)] * 7
          const ax = vertices[a] - lx * vertices[a + 1] - x
          const az = vertices[a + 2] - lz * vertices[a + 1] - z
          const bx = vertices[b] - lx * vertices[b + 1] - x
          const bz = vertices[b + 2] - lz * vertices[b + 1] - z
          const cross = ax * bz - az * bx
          if (cross > 0) left++
          if (cross < 0) right++
        }
        if (left === 3 || right === 3) return true
      }
    }
    return false
  }
  assert(insideShadow(0, 1))
  for (const x of [-10, 0, 4, 15, 21]) assert(!insideShadow(x, 43))
})

test('The underside and deck have independent walking planes', () => {
  assert.equal(floorAt(101, 90, 22), 22)
  assert(floorAt(101, 90, 0) < 0.5)
  assert.equal(floorAt(101, 71, 0), 0)
  assert(allowed(101, 71, 0))
  assert(!allowed(96, 87, 0))
  assert.equal(floorAt(101, 71, 14.3), (79 * 22) / 120)
})

test('The walker shadow has separate limbs and a continuous route past the gate foundations', () => {
  const { vertices, indices, walkerBatch: b } = mesh
  const parts = new Set<number>()
  let low = Infinity,
    high = -Infinity
  for (let j = b.first; j < b.first + b.count; j++) {
    const first = indices[j] * 7
    parts.add(vertices[first + 6])
    low = Math.min(low, vertices[first + 1])
    high = Math.max(high, vertices[first + 1])
  }
  assert.deepEqual([...parts].sort(), [300, 301, 302])
  assert(low >= -0.015 && low < 0.01 && high > 1.9 && high < 1.98)
  for (const [cx, cz] of gates) {
    assert(!allowed(cx, cz, 0))
    for (const side of [-1, 1]) {
      assert(!allowed(cx + side * 231, cz, 0))
      for (let dz = -65; dz <= 65; dz++) assert(allowed(cx + side * 140, cz + dz, 0))
    }
  }
  assert(!allowed(99.64, 57, 0))
  assert(allowed(99.64, 57, floorAt(99.64, 57)))
})

function cameraFor(yaw: number, pitch: number, height = 1.68) {
  const cs = Math.cos(yaw),
    sn = Math.sin(yaw),
    u = Math.sin(pitch),
    v = Math.cos(pitch)
  const data = new Float32Array(64)
  data.set([
    0,
    height,
    -3,
    0,
    cs,
    0,
    -sn,
    (0.398 * 16) / 9,
    -sn * u,
    v,
    -cs * u,
    0.398,
    sn * v,
    u,
    cs * v,
    0,
  ])
  return data
}

test('Ground lattice covers visible salt through movement, looking down and facing away', () => {
  const vertices: number[] = [],
    indices: number[] = []
  const tiles = groundGrid(vertices, indices)
  assert.equal(tiles.length, 256)
  assert.equal(
    tiles.reduce((total, t) => total + t.count, 0),
    indices.length,
  )
  assert.equal(new Set(indices).size, vertices.length / 7)
  for (const [yaw, pitch, h] of [
    [0.055, 0.234, 1.68],
    [0.37, -1.51, 1.68],
    [2.96, -0.38, 23.68],
    [-1.88, -0.22, 160],
    [1.14, 1.51, 1.68],
  ]) {
    const cam = cameraFor(yaw, pitch, h)
    const visible = new Uint8Array(vertices.length / 7)
    let next = 0
    const submitted = submitGround(tiles, cam, (first, count) => {
      assert(first >= next && count % 6 === 0)
      next = first + count
      for (let i = first; i < next; i++) visible[indices[i]] = 1
    })
    if (yaw === 0.055) assert(submitted < indices.length / 6)
    for (let i = 0; i < vertices.length; i += 7) {
      const x = vertices[i],
        y = -h,
        z = vertices[i + 2]
      const dot = (k: number) => x * cam[k] + y * cam[k + 1] + z * cam[k + 2]
      if (
        dot(12) > 0.045 &&
        Math.abs(dot(4)) <= dot(12) * cam[7] &&
        Math.abs(dot(8)) <= dot(12) * cam[11]
      )
        assert(visible[i / 7], 'Ground omitted from the frustum')
    }
  }
})

test('Each shadow window is texel-snapped and at least one resolves the ladder rungs', () => {
  const cam = cameraFor(0.055, 0.234)
  cam.set([-Math.cos(0.756) * Math.cos(0.273), Math.sin(0.273), Math.sin(0.756) * Math.cos(0.273)], 16)
  updateWindows(cam, 24)
  const dot = (x: number, y: number, z: number, k: number) =>
    cam[k] * x + cam[k + 1] * y + cam[k + 2] * z
  for (const h of [1.5, 12, 23, 31]) {
    const r = 31.65 - h * 0.3367
    const x = 64 + r * Math.sin(-2.15),
      z = 94 + r * Math.cos(-2.15)
    let resolution = Infinity
    for (let j = 0; j < shadowCount; j++) {
      const [u, v, size] = cam.slice(32 + 4 * j, 35 + 4 * j)
      const step = size / shadowSize
      for (const k of [u, v]) assert(Math.abs(k / step - Math.round(k / step)) < 0.0003)
      if (Math.max(Math.abs(dot(x, h, z, 24) - u), Math.abs(dot(x, h, z, 28) - v)) < 0.414 * size)
        resolution = Math.min(resolution, step)
    }
    assert(resolution < 0.055)
  }
})

test('All local HDR captures use matching right-handed cube faces and no temporal jitter', () => {
  const cam = cameraFor(0, 0)
  for (let p = 0; p < probeOrigins.length; p++) {
    const axes = new Set<string>()
    for (let side = 0; side < 6; side++) {
      orientProbe(cam, p, side, 32)
      const [x, y, z] = cam.slice(4, 7),
        [a, b, c] = cam.slice(8, 11)
      assert.deepEqual([...cam.slice(0, 3)], probeOrigins[p].map(Math.fround))
      const forward = [...cam.slice(12, 15)]
      assert.deepEqual(
        [y * c - z * b, z * a - x * c, x * b - y * a].map((v) => v || 0),
        forward,
      )
      axes.add(forward.join(','))
      assert(cam[32] === 0 && cam[33] === 0 && cam[38] === p + 1 && cam[39] === 0)
    }
    assert.equal(axes.size, 6)
  }
})
test('The guided camera can return to walking at every frame', () => {
  for (let j = 0; j <= tourSeconds * 24; j++) {
    const [x, h, z] = tourPose(j / 24)
    assert.equal(floorAt(x, z, h), h, 'Unsupported camera at ' + j)
    assert(allowed(x, z, h), 'Camera in solid geometry at ' + j)
  }
})

test('Windrows share their crest and diagonal with walking, including across cell changes', () => {
  const field = windField()
  const { vertices, indices, coarse } = windMesh
  assert(vertices.every(Number.isFinite) && coarse.every(Number.isFinite))
  assert.equal(vertices.length / 7, coarse.length / 4)
  assert.equal(new Set(indices).size, vertices.length / 7)
  assert(indices.every((k) => k < vertices.length / 7))
  const samples = new Map<number, number>()
  function sites(x: number, z: number) {
    const cam = cameraFor(0.09, -0.12)
    cam[0] = x
    cam[2] = z
    field.begin(x, z)
    const nearby: number[][] = []
    field.emit(cam, 24, -1, true, (first, count, n, base) => {
      const mesh = indices.subarray(first, first + count)
      for (let i = base; i < base + n; i++) {
        const record = field.records.slice(i * 8, i * 8 + 8)
        const [cx, cz, c, s, sx, sy, sz] = record
        if (Math.hypot(cx - 58, cz - 414) > 70) continue
        nearby.push([...record])
        assert.equal(record[7], -1)
        for (let j = 0; j < count; j += 3 * 47) {
          let u = 0,
            v = 0,
            y = 0
          for (const k of mesh.subarray(j, j + 3)) {
            u += (vertices[k * 7] * sx) / 3
            v += (vertices[k * 7 + 2] * sz) / 3
            y += (vertices[k * 7 + 1] * sy) / 3
          }
          if (y < 0.012) continue
          const px = cx + c * u - s * v,
            pz = cz + s * u + c * v
          const h = windHeight(px, pz)
          // At a crossing the higher of the two ridges wins.
          assert(h >= y - 0.00012)
          if (Math.abs(h - y) < 0.00012) samples.set(px, h)
          for (const sign of [-1, 1]) {
            assert(Math.abs(windHeight(px + sign * 0.12, pz) - h) < 0.15)
            assert(Math.abs(windHeight(px, pz + sign * 0.12) - h) < 0.15)
          }
        }
      }
    })
    return nearby.sort((a, b) => a[0] - b[0])
  }
  const before = sites(57.999, 413.999)
  const after = sites(58.001, 414.001)
  assert(before.length > 1 && samples.size > 100)
  assert.deepEqual(after, before)
})

test('Culled spans cover the camera and offscreen sunward casters at every stop', () => {
  const { vertices, indices, batches, walkerBatch } = mesh
  const spans = visibilitySpans(vertices, indices, batches, walkerBatch)
  let next = batches[0].first
  for (const s of spans) {
    assert.equal(s.first, next)
    next += s.count
    for (let j = s.first; j < next; j++) {
      const k = indices[j] * 7
      const displacement = vertices[k + 6] === 8 || vertices[k + 6] === 98 ? 0.16 : 0
      assert(
        Math.abs(vertices[k] - s.x) <= s.rx &&
          Math.abs(vertices[k + 1] - s.y) + displacement <= s.ry &&
          Math.abs(vertices[k + 2] - s.z) <= s.rz,
      )
    }
  }
  assert.equal(next, walkerBatch.first)
  // Separately project the eight corners into clip space. A discarded
  // span must be entirely outside one plane, even when crossing the eye.
  const id = new Map(spans.map((s, i) => [s.first, i]))
  for (const [x, h, z, yaw, pitch] of views) {
    const cam = cameraFor(yaw, pitch, h + 1.68)
    cam[0] = x
    cam[2] = z
    cam.set([-Math.cos(0.756) * Math.cos(0.273), Math.sin(0.273), Math.sin(0.756) * Math.cos(0.273)], 16)
    cam.set([0.00017, -0.00015], 20)
    updateWindows(cam, 24)
    for (let layer = -1; layer < shadowCount; layer++) {
      const visible = new Set<number>()
      let end = 0
      const record = (first: number, count: number) => {
        assert(first >= end)
        let j = id.get(first)!
        end = first + count
        while (first < end) {
          visible.add(j)
          first += spans[j++].count
        }
        assert.equal(first, end)
      }
      if (layer < 0) submitView(spans, cam, 20, false, record)
      else submitCasters(spans, cam, 24, layer, record)
      for (let j = 0; j < spans.length; j++) {
        if (visible.has(j)) continue
        const s = spans[j]
        if (
          s.deposits &&
          Math.hypot(Math.max(0, Math.abs(s.x - x) - s.rx), Math.max(0, Math.abs(s.z - z) - s.rz)) > 256
        )
          continue
        const b = s.batch
        if (layer < 0 && Math.hypot(b.x - x, b.z - z) > 8300 + b.radius) continue
        let common = 15
        for (let k = 0; k < 8; k++) {
          const px = s.x + (k & 1 ? s.rx : -s.rx)
          const py = s.y + (k & 2 ? s.ry : -s.ry)
          const pz = s.z + (k & 4 ? s.rz : -s.rz)
          const view = (i: number) =>
            (px - x) * cam[i] + (py - cam[1]) * cam[i + 1] + (pz - z) * cam[i + 2]
          const w = layer < 0 ? view(12) : cam[34 + 4 * layer] / 2
          const u =
            layer < 0
              ? view(4) / cam[7] + cam[20] * w
              : px * cam[24] + pz * cam[26] - cam[32 + 4 * layer]
          const v =
            layer < 0
              ? view(8) / cam[11] + cam[21] * w
              : px * cam[28] + py * cam[29] + pz * cam[30] - cam[33 + 4 * layer]
          common &= (u > w ? 1 : 0) | (u < -w ? 2 : 0) | (v > w ? 4 : 0) | (v < -w ? 8 : 0)
        }
        assert(common !== 0, 'Clipped visible geometry in layer ' + layer + ' at ' + j)
      }
    }
  }
})

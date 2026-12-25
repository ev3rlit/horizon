// Independent oracle for cross-sections. Slice all faces with the vertical
// plane through the camera. The measured code instead traces a ray in 3D
// through an acceleration structure for every location on the profile.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PerspectiveCamera, Vector3 } from 'three'
import {
  cameraAt,
  clipping,
  decodeElevation,
  fps,
  geometryKeys,
  parseWorld,
  terrainMesh,
} from 'everlight-engine/core'
import { height, width, hash } from '../scripts/sections/views.mjs'

export function section(mesh, eye, forward) {
  const coords = mesh.positions
  const count = coords.length / 3
  const side = new Float64Array(count),
    distance = new Float64Array(count)
  for (let i = 0; i < count; i++) {
    const x = coords[3 * i] - eye.x,
      z = coords[3 * i + 2] - eye.z
    side[i] = x * forward.z - z * forward.x
    distance[i] = x * forward.x + z * forward.z
  }
  const cut = (a, b) => {
    const t = side[a] / (side[a] - side[b])
    return [
      distance[a] + t * (distance[b] - distance[a]),
      coords[3 * a + 1] + t * (coords[3 * b + 1] - coords[3 * a + 1]),
    ]
  }
  const parts = [],
    triangles = mesh.indices
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i],
      b = triangles[i + 1],
      c = triangles[i + 2]
    const p = side[a] < 0,
      q = side[b] < 0,
      r = side[c] < 0
    if (p === q && q === r) continue
    const x = p !== q ? cut(a, b) : cut(b, c)
    const y = r !== p ? cut(c, a) : cut(b, c)
    if (x[0] === y[0] || Math.max(x[0], y[0]) <= 0) continue
    const [lo, hi] = x[0] < y[0] ? [x, y] : [y, x]
    const slope = (hi[1] - lo[1]) / (hi[0] - lo[0])
    parts.push({ left: lo[0], right: hi[0], at: (d) => lo[1] + (d - lo[0]) * slope })
  }
  return parts.sort((a, b) => a.left - b.left)
}

function trace(parts, y0, d, y) {
  if (d === 0) return null
  const slope = (y - y0) / d
  const gain = Math.hypot(1, slope)
  for (const part of parts) {
    const a = Math.max(0, part.left),
      b = Math.min(d, part.right)
    if (a >= d) break
    if (b <= a) continue
    const u = part.at(a) - y0 - a * slope,
      v = part.at(b) - y0 - b * slope
    if (u < 0 && v < 0) continue
    const x = u >= 0 ? a : a + ((b - a) * u) / (u - v)
    return (d - x) * gain > 0.001 ? x : null
  }
  return null
}

function checkScanlines(row, camera, eye, parts, water) {
  const scans = { sky: 0, within: 0, beyond: 0, overWater: 0, maxDistance: 0, maxBed: 0, furthest: 0 }
  assert.equal(row.sight.length, height)
  for (const [i, measured] of row.sight.entries()) {
    const ray = new Vector3(0, 1 - (2 * (i + 0.5)) / height, 0).unproject(camera).sub(eye)
    const slope = ray.y / Math.hypot(ray.x, ray.z)
    const end = parts.at(-1).right
    const d = trace(parts, eye.y, end + 1, eye.y + (end + 1) * slope)
    const surface = slope < 0 ? (water - eye.y) / slope : Infinity
    const lake = surface <= end && (d === null || surface < d)
    const first = lake ? surface : d
    if (first === null) {
      assert.equal(measured, null, row.info.id + ' · sky ' + i)
      scans.sky++
      continue
    }
    assert.ok(measured, row.info.id + ' · missing surface ' + i)
    const part = parts.find((p) => first >= p.left - 1e-8 && first <= p.right + 1e-8)
    assert.ok(part)
    if (lake) scans.overWater++
    if (first <= 8000) scans.within++
    else scans.beyond++
    scans.maxDistance = Math.max(scans.maxDistance, Math.abs(first - measured[0]))
    scans.maxBed = Math.max(scans.maxBed, Math.abs(part.at(first) - measured[1]))
    scans.furthest = Math.max(scans.furthest, first)
  }
  assert.ok(scans.maxDistance < 1e-4 && scans.maxBed < 1e-4, JSON.stringify(scans))
  return scans
}
export async function inspectGeometry(rows) {
  const report = []
  const sources = rows.map((row) => ({ row, world: parseWorld(row.source) }))
  for (const items of Map.groupBy(sources, ({ world }) => geometryKeys(world).terrain).values()) {
    const w = items[0].world
    const id = w.terrain.elevation.id
    assert.match(id, /^[a-z0-9-]+$/)
    const grid = await decodeElevation(
      id,
      await readFile('examples/studio/worlds/relief/' + id + '.r16.gz'),
    )
    const mesh = terrainMesh(w, w.render.terrainCells, grid)
    for (const { world, row } of items) {
      const { info, intervals, source } = row
      assert.equal(hash(source), info.sha256)
      const pose = info.flag.startsWith('--bookmark=')
        ? world.bookmarks.find((m) => m.id === info.flag.slice(11))
        : cameraAt(world.camera, info.frame / fps)
      const { eye: origin, target, fov } = pose
      assert.deepEqual(info.pose, { eye: origin, target, fov })
      assert.equal(pose.frame ?? Number(info.flag.slice(8)), info.frame)
      const eye = new Vector3(...origin)
      const forward = new Vector3(...target).sub(eye).setY(0).normalize()
      const camera = new PerspectiveCamera(fov, width / height, clipping.near, clipping.far)
      camera.position.copy(eye)
      camera.lookAt(...target)
      camera.updateProjectionMatrix()
      camera.updateMatrixWorld()
      const parts = section(mesh, eye, forward)
      const water = world.water?.level ?? -Infinity
      assert.equal(row.level, world.water?.level ?? null)
      const item = {
        id: info.id,
        segments: parts.length,
        scans: checkScanlines(row, camera, eye, parts, water),
        samples: 0,
        open: 0,
        blocked: 0,
        outside: 0,
        water: 0,
        maxBed: 0,
        maxStop: 0,
        maxPixel: 0,
      }
      for (const { range, samples } of intervals) {
        assert.equal(samples.length, 401)
        for (const [i, [bed, py, stop]] of samples.entries()) {
          const d = (i * range) / 400
          const part = parts.find((p) => d >= p.left - 1e-8 && d <= p.right + 1e-8)
          assert.ok(part, 'no segment at ' + info.id + ' ' + d)
          const h = part.at(d)
          const y = Math.max(water, h)
          const first = trace(parts, eye.y, d, y)
          const reason = info.id + ' at ' + d + ' m'
          const local = eye.clone().addScaledVector(forward, d).setY(y).project(camera)
          const inside = local.z >= -1 && local.z <= 1 && local.y <= 1 && local.y > -1
          assert.equal(inside, py !== null, 'projection ' + reason)
          assert.equal(stop === null, first === null, 'blocker ' + reason + ' ' + stop + ' / ' + first)
          item.maxBed = Math.max(item.maxBed, Math.abs(h - bed))
          if (py !== null)
            item.maxPixel = Math.max(
              item.maxPixel,
              Math.abs(((1 - local.y) * height) / 2 - py),
              Math.abs((local.x * width) / 2),
            )
          if (first !== null) item.maxStop = Math.max(item.maxStop, Math.abs(stop - first))
          if (h < water) item.water++
          if (stop !== null) item.blocked++
          else if (!inside) item.outside++
          else item.open++
          item.samples++
        }
      }
      assert.ok(
        item.open > 0 && item.maxBed < 1e-4 && item.maxStop < 1e-4 && item.maxPixel < 1e-4,
        JSON.stringify(item),
      )
      assert.ok(Math.abs(row.clearance - (eye.y - Math.max(water, parts[0].at(0)))) < 1e-4)
      report.push(item)
    }
  }
  return report
}

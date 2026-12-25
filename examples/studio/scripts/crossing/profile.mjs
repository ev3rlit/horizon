// The movie can be encoded independently. This profile always comes from
// the two runtime meshes, including water, never from a decoded frame.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { cameraAt, fps, parseWorld, surfaceAt, terrainMesh } from 'everlight-engine/core'
import { highland, samples } from '../fit/sites.mjs'
import { sha } from '../sequence/store.mjs'

export const last = 120 * fps
export const stride = 2 * fps
export const gate = [1152, 480]

const urls = ['crossing', 'crossing-detail'].map(
  (name) => new URL('../../../../docs/references/worlds/' + name + '.json', import.meta.url),
)

function checkPair(a, b) {
  const control = structuredClone(b)
  const old = a.terrain.elevation
  assert.ok(!old.detailLine && b.terrain.elevation.detailLine)
  Object.assign(control.terrain.elevation, { focus: old.focus, detailSites: old.detailSites })
  delete control.terrain.elevation.detailLine
  assert.deepEqual(control, a)
  assert.equal(a.camera.at(-1).at * fps, last)
  assert.ok(a.bookmarks.every((mark) => mark.frame % stride === 0))
}

export async function profile() {
  const files = await Promise.all(urls.map((file) => readFile(file, 'utf8')))
  const documents = files.map((text) => parseWorld(text))
  const [a, b] = documents
  checkPair(a, b)
  const grid = await highland(a)
  const meshes = documents.map((world) => terrainMesh(world, world.render.terrainCells, grid))
  const sea = a.water?.level ?? -Infinity
  const [x0, , z0] = a.camera[0].eye
  const rows = []
  for (let i = 0; i <= last; i++) {
    const pose = cameraAt(a.camera, i / fps)
    const [x, y, z] = pose.eye
    const distance = Math.hypot(x - x0, z - z0)
    const ground = meshes.map((mesh) => Math.max(sea, surfaceAt(mesh, x, z)))
    assert.ok(i === 0 || distance > rows[i - 1][0])
    assert.ok(y > Math.max(...ground))
    rows.push([distance, y, ...ground, pose.fov])
  }
  // Same XZ locations for both allocations. The original mesh supplies the
  // initial hit points, so these are paired training views, not held-out data.
  const schedule = Array.from({ length: 1 + last / stride }, (_, i) => (i * stride) / fps)
  const hits = samples(a, grid, meshes[0], schedule, 96, 40)
  const sets = schedule.map(() => [])
  for (const hit of hits) sets[(hit.t * fps) / stride].push(hit)
  const errors = sets.map((set, i) => {
    const count = set.length
    const p95 = meshes.map((mesh) => {
      if (!count) return null
      const deltas = set.map((p) => p.error(surfaceAt(mesh, p.x, p.z))).sort((x, y) => x - y)
      return deltas[Math.ceil(0.95 * count) - 1]
    })
    return { frame: i * stride, count, p95 }
  })
  return {
    files,
    worlds: files.map(sha),
    marks: a.bookmarks,
    triangles: meshes.map((m) => m.indices.length / 3),
    rows,
    errors,
  }
}

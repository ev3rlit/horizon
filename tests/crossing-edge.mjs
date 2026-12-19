// Look for the finite map edge entering the shot. A visible boundary
// here is a candidate to inspect: fog and clouds may hide it on screen.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { Vector3 } from 'three'
import { cameraAt, rad, parseWorld, serializeWorld, surfaceAt } from 'everlight-engine/core'
import { camera, terrainRay } from '../scripts/motion/geometry.mjs'
import { compileExample } from '../examples/compile.mjs'
import { sha, json } from '../scripts/sequence/store.mjs'

const folder = process.env.OUT ?? 'artifacts/crossing'
const out = join(folder, 'angles')
const source = process.argv[2] ?? 'docs/references/worlds/crossing.json'
const art = process.argv[3] ?? 'docs/references/worlds/crossing-detail.json'
const angles = {
  late: [-5, -6, -4, 0, 4, 13, 30, 56, 86, 116, 142, 163, 176, 180],
  east: [-5, -6, -4, 4, 20, 44, 75, 108, 136, 157, 170, 177, 179, 180],
  west: [-5, -6, -8, -13, -25, -45, -72, -101, -128, -150, -166, -175, -179, -180],
}
function turned(doc, values) {
  const curve = values.map((a, i) => ({ at: 68 + i * 4, eye: [a, 0, 0], target: [0, 0, 0], fov: 41 }))
  const world = structuredClone(doc)
  for (const key of world.camera) {
    if (key.at < 70) continue
    const [x, , z] = key.eye
    const yaw = rad(cameraAt(curve, key.at).eye[0] - 30)
    key.target[0] = x + 2000 * Math.sin(yaw)
    key.target[2] = z - 2000 * Math.cos(yaw)
  }
  for (const mark of world.bookmarks) {
    const pose = cameraAt(world.camera, mark.frame / 24)
    Object.assign(mark, pose)
  }
  return world
}
const width = 1920,
  height = 800,
  inset = 0.001
function measure(world, terrain, hit, seconds, count) {
  const pose = cameraAt(world.camera, seconds)
  const lens = camera(pose, width, height)
  const ray = lens.direction(width / 2, height / 2)
  const yaw = Math.atan2(ray.x, -ray.z)
  const edge = []
  let inside = 0
  const origin = lens.eye
  for (let i = 0; i < count; i++) {
    const theta = yaw + Math.PI * ((i + 0.5) / count - 0.5)
    const dir = new Vector3(Math.sin(theta), 0, -Math.cos(theta))
    const limit = (axis) => (Math.sign(dir[axis]) * 16000 - origin[axis]) / dir[axis]
    const r = Math.min(limit('x'), limit('z')) - inset
    const p = origin.clone().addScaledVector(dir, r)
    p.y = Math.max(world.water.level, surfaceAt(terrain, p.x, p.z))
    const pixel = lens.project(p)
    if (!pixel || pixel[0] < 0 || pixel[0] >= width || pixel[1] < 0 || pixel[1] >= height) continue
    inside++
    const other = hit(origin, p.clone().sub(origin).normalize())
    if (!other || origin.distanceTo(other) >= origin.distanceTo(p) - 0.001) edge.push(r)
  }
  return {
    seconds,
    inside,
    edge: edge.length,
    below10km: edge.filter((d) => d < 10000).length,
    min: edge.length ? Math.min(...edge) : null,
  }
}
await mkdir(out, { recursive: true })
const result = { width, height, inset, angles, passes: [] }
for (const [key, path] of [
  ['base', source],
  ['detail', art],
]) {
  const text = await readFile(path, 'utf8')
  const doc = parseWorld(text)
  const { terrain } = await compileExample(doc)
  const hit = terrainRay(terrain)
  const rows = [['actual', doc], ...Object.entries(angles).map(([turn, v]) => [turn, turned(doc, v)])]
  for (const [turn, world] of rows) {
    const file = key + '-' + turn + '.json'
    const saved = turn === 'actual' ? text : serializeWorld(world)
    await writeFile(join(out, file), saved)
    for (const count of [288, 576]) {
      const probes = Array.from({ length: 41 }, (_, i) => measure(world, terrain, hit, 80 + i, count))
      const sum = (name) => probes.reduce((n, test) => n + test[name], 0)
      const visible = probes.filter((p) => p.min !== null)
      const nearest = visible.toSorted((a, b) => a.min - b.min)[0] ?? null
      const shot = {
        key,
        turn,
        count,
        world: sha(saved),
        probed: sum('inside'),
        reached: sum('edge'),
        below10km: sum('below10km'),
        nearest,
        probes,
      }
      result.passes.push(shot)
      console.log(
        key,
        turn,
        count,
        shot.reached + '/' + shot.probed,
        shot.below10km,
        nearest?.seconds,
        nearest?.min,
      )
      if (turn === 'actual') assert.ok(!nearest || nearest.min > 7000)
    }
  }
}
await writeFile(join(folder, 'edge.json'), json(result))

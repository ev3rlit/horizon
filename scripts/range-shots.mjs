// Bake the two editable camera extensions from data. The rest of each
// scene stays unchanged. By default, verify the supplied JSON files.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  parseWorld,
  serializeWorld,
  extendCamera,
  geometryKeys,
  cameraAt,
  fps,
  surveyCamera,
} from 'astra-engine/core'
import { sha, json } from './sequence/store.mjs'
import { compileExample } from '../examples/compile.mjs'
import { inspect, surveyBounds, floor } from './rail/guard.mjs'

const dir = process.env.OUT ?? 'artifacts/range-walk'
const profiles = JSON.parse(await readFile('docs/shots/destinations.json', 'utf8'))
const report = []
await mkdir(dir, { recursive: true })
for (const id of ['06-skye', '07-wadi-rum']) {
  const { to, offset, label } = profiles[id]
  const src = await readFile('worlds/' + id + '.json', 'utf8')
  const w = parseWorld(src)
  const frames = fps * w.camera.at(-1).at
  assert.equal(frames, 34 * fps)
  const camera = extendCamera(w, to, { seconds: 26, ...offset })
  const end = fps * camera.camera.at(-1).at
  assert.equal(end, 60 * fps)
  camera.bookmarks.push({ ...to, id: 'vista', label, frame: end })
  const file = serializeWorld(camera)
  const output = 'docs/shots/' + id + '-lift.json'
  if (process.argv.includes('--write')) await writeFile(output, file, { flag: 'wx' })
  assert.equal(await readFile(output, 'utf8'), file, output + ' must match the authored move.')
  const next = parseWorld(file)
  assert.deepEqual(geometryKeys(w), geometryKeys(next))
  assert.deepEqual({ ...next, camera: w.camera, bookmarks: next.bookmarks.slice(0, -1) }, w)
  assert.deepEqual(cameraAt(next.camera, end / fps), to)
  let error = 0
  for (let frame = 0; frame <= frames; frame++) {
    const a = cameraAt(w.camera, frame / fps),
      b = cameraAt(next.camera, frame / fps)
    const d = (key) => Math.hypot(...a[key].map((x, i) => x - b[key][i]))
    error = Math.max(error, d('eye'), d('target'), Math.abs(a.fov - b.fov))
  }
  assert.ok(error < 1e-10)
  const data = await compileExample(next)
  const path = surveyCamera(next, data.terrain)
  assert.ok(!path.submerged && !path.outside && !path.noDirection)
  const bounds = surveyBounds(data, next.camera, 1)
  const motion = inspect(next.camera, end, floor(data.terrain, next), bounds)
  assert.ok(motion.lower > 0 && motion.separation > 0 && motion.targetXZ > 0.01, JSON.stringify(motion))
  const row = {
    id,
    world: sha(src),
    extension: sha(file),
    previousSamples: frames + 1,
    error,
    path,
    motion,
  }
  report.push(row)
  console.log(
    id,
    'prefix error',
    error,
    'ground bound',
    motion.lower,
    'obstacle bound',
    motion.separation,
  )
}
await writeFile(join(dir, 'shots.json'), json(report))

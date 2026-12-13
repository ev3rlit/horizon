// Run the actual near-field cache and renderer-side visibility pass for
// every frame. No GPU or browser. Upload sizes are requested byte ranges
// (a backend may also upload the full allocation when creating a buffer).
import * as T from 'three/webgpu'
import { grassWindow } from '../src/three/cover.ts'
import {
  parseWorld,
  clipping,
  coverStride,
  groundCover,
  evaluate,
  originAxis,
  fps,
} from 'astra-engine/core'
import { compileExample } from '../examples/compile.mjs'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import os from 'node:os'
import assert from 'node:assert/strict'

const out = process.env.OUT ?? 'artifacts/cover-path'
const loops = 4
const aspect = 2.4
const info = {
  cpu: os.cpus()[0].model,
  node: process.version,
  os: os.type() + ' ' + os.release(),
  power: process.env.POWER_STATE ?? 'unknown',
  loops,
  warmup: 1,
  aspect,
  fps,
  results: [],
}
const digest = (b) => createHash('sha256').update(b).digest('hex')
function stats(a) {
  if (!a.length) return null
  const sorted = a.toSorted((a, b) => a - b)
  const p = (q) => +sorted[Math.ceil(q * a.length) - 1].toFixed(5)
  return {
    n: a.length,
    mean: +(a.reduce((a, b) => a + b, 0) / a.length).toFixed(5),
    p50: p(0.5),
    p95: p(0.95),
    p99: p(0.99),
    max: p(1),
  }
}

for (const id of ['06-skye', '07-wadi-rum']) {
  const source = await readFile('worlds/' + id + '.json', 'utf8')
  const w = parseWorld(source),
    { terrain } = await compileExample(w)
  const poses = Array.from(
    { length: 1 + Math.round(fps * w.camera.at(-1).at) },
    (_, i) => evaluate(w, i / fps).pose,
  )
  // Keep the independent root-count oracle outside every timed lap.
  const cache = groundCover(w, terrain, true)
  const rows = poses.map(({ eye }) => {
    const move = cache.update(eye[0], eye[2])
    return { all: cache.count, moved: move, tiles: move ? cache.builds : 0 }
  })
  const camera = new T.PerspectiveCamera(40, aspect, clipping.near, clipping.far)
  const material = new T.MeshBasicMaterial()
  const origin = new T.Vector3(),
    target = new T.Vector3()
  const elapsed = [],
    cold = [],
    recenter = [],
    ordinary = [],
    hashes = []
  let triangles
  for (let lap = 0; lap <= loops; lap++) {
    const cover = grassWindow(w, terrain, material)
    const patch = cover.mesh.geometry
    triangles = patch.getIndex().count / 3
    const stream = patch.getAttribute('plantRoot').data
    const hash = createHash('sha256')
    for (const [i, pose] of poses.entries()) {
      origin.set(...pose.eye.map(originAxis))
      camera.position.set(...pose.eye).sub(origin)
      camera.lookAt(target.set(...pose.target).sub(origin))
      camera.fov = pose.fov
      camera.updateProjectionMatrix()
      const previous = stream.version
      const t = performance.now()
      cover.update(camera, origin)
      const delta = performance.now() - t
      if (lap) {
        if (!i) cold.push(delta)
        else {
          elapsed.push(delta)
          ;(rows[i].moved ? recenter : ordinary).push(delta)
        }
      }
      const visible = patch.instanceCount
      assert.ok(visible <= rows[i].all)
      const bytes =
        stream.version === previous ? 0 : stream.updateRanges.reduce((s, r) => s + r.count, 0) * 4
      assert.ok(!bytes || bytes === visible * coverStride * 4)
      if (!lap) Object.assign(rows[i], { visible, bytes })
      else {
        assert.equal(visible, rows[i].visible)
        assert.equal(bytes, rows[i].bytes)
      }
      // Frame numbers and active prefix lengths disambiguate byte streams.
      hash.update(i + '/' + visible + '/')
      hash.update(new Uint8Array(stream.array.buffer, 0, visible * coverStride * 4))
      stream.clearUpdateRanges()
    }
    hashes.push(hash.digest('hex'))
    cover.dispose()
  }
  material.dispose()
  assert.equal(new Set(hashes).size, 1)
  const summary = (f) => stats(rows.map(f))
  const record = {
    id,
    source: digest(source),
    stream: hashes[0],
    frames: rows.length,
    triangles,
    cpuMs: {
      first: cold,
      moving: stats(elapsed),
      stableWindow: stats(ordinary),
      shiftedWindow: stats(recenter),
    },
    roots: summary((r) => r.all),
    visible: summary((r) => r.visible),
    skippedTriangles: summary((r) => (r.all - r.visible) * triangles),
    requestedBytes: summary((r) => r.bytes),
    tiles: summary((r) => r.tiles),
    first: rows[0],
    shifts: rows.flatMap((r, i) => (r.moved ? [i] : [])),
    prepared: cache.staged,
    stagingBytes: cache.stagingBytes,
    hits: cache.hits,
    onDemand: rows.slice(1).reduce((sum, row) => sum + row.tiles, 0),
    unchanged: rows.filter((r) => !r.bytes).length,
  }
  console.log(id, record.cpuMs, record.first, record.skippedTriangles)
  info.results.push(record)
}
await mkdir(out, { recursive: true })
await writeFile(out + '/results.json', JSON.stringify(info, null, 2) + '\n')

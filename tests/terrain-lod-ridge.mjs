import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseWorld, cameraAt } from 'everlight-engine/core'
import { compileExample } from '../examples/compile.mjs'
import { makeSelector } from '../scripts/lod/selection.mjs'
import { segment } from '../scripts/lod/route.mjs'
import { bins, skyline } from '../scripts/ridge/profile.mjs'
import { json, sha } from '../scripts/sequence/store.mjs'

const source = await readFile('docs/references/worlds/crossing-detail.json', 'utf8')
const out = process.env.OUT ?? 'artifacts/lod'
const cpu = JSON.parse(await readFile(join(out, 'selection.json')))
assert.equal(cpu.source, sha(source))
const { width, height, keep } = cpu
const world = parseWorld(source)
const { terrain } = await compileExample(world)
const selector = makeSelector(terrain)

// Project both continuous, piecewise linear height fields through one
// pinhole. Compare the upper silhouette on each world-space meridian
// with at least one endpoint in the viewport. No raster samples used.
function compare(a, b, { eye, target, fov }) {
  const dx = target[0] - eye[0],
    dy = target[1] - eye[1],
    dz = target[2] - eye[2]
  const yaw = Math.atan2(dx, -dz),
    pitch = Math.atan2(dy, Math.hypot(dx, dz))
  const c = Math.cos(pitch),
    s = Math.sin(pitch),
    f = (0.5 * height) / Math.tan((fov * Math.PI) / 360)
  const delta = []
  for (let k = 0; k < bins; k++) {
    const theta = k * ((Math.PI * 2) / bins) - yaw
    const x = Math.sin(theta),
      z = Math.cos(theta)
    function point(y) {
      const depth = z * c + y * s
      const u = (f * x) / depth,
        v = (f * (y * c - z * s)) / depth
      return { u, v, depth, visible: depth > 0 && Math.abs(u) <= width / 2 && Math.abs(v) <= height / 2 }
    }
    const p = point(a[k]),
      q = point(b[k])
    if (!p.visible && !q.visible) continue
    assert.ok(p.depth > 0 && q.depth > 0)
    delta.push(Math.hypot(q.u - p.u, q.v - p.v))
  }
  delta.sort((a, b) => a - b)
  const count = delta.length
  return {
    count,
    changed: delta.filter((x) => x > 1e-7).length,
    sumSquares: delta.reduce((s, x) => s + x * x, 0),
    max: delta.at(-1) ?? 0,
    p99: delta[Math.floor(count * 0.99)] ?? 0,
  }
}
const profile = (indices, eye) =>
  skyline({ surround: { positions: terrain.surround.positions, indices } }, eye, world.water?.level)
const report = { world: sha(source), width, height, bins, keep, blocks: [] }
for (const pixels of [0.5, 1, 2]) {
  const rows = []
  let previous, vertices
  for (const { i, from, to } of cpu.segments) {
    const view = selector.select({ ...segment(world.camera, i, width, height), keep, pixels })
    const { indices } = view
    assert.equal(indices.length / 3, cpu.segments[i][pixels].triangles)
    const middle = cameraAt(world.camera, (from + to) / 2)
    const reference = profile(terrain.surround.indices, middle.eye)
    const fitted = profile(indices, middle.eye)
    const row = { i, bytes: indices.byteLength, atMid: compare(reference, fitted, middle) }
    assert.ok(row.atMid.max <= pixels + 1e-7)
    const active = new Uint8Array(selector.vertices)
    for (let j = 0; j < 3 * view.central; j++) active[indices[j]] = 1
    if (i) {
      const pose = cameraAt(world.camera, from)
      const before = profile(previous, pose.eye)
      const after = profile(indices, pose.eye)
      const delta = compare(before, after, pose)
      assert.ok(delta.max <= pixels * 2 + 1e-7)
      let add = 0,
        remove = 0
      for (let j = 0; j < active.length; j++) {
        const d = active[j] - vertices[j]
        if (d > 0) add++
        if (d < 0) remove++
      }
      row.atChange = { ...delta, add, remove }
    }
    previous = indices.slice()
    vertices = active
    rows.push(row)
    if (i % 15 === 14) console.log(pixels, 'px', i + 1, '/', cpu.segments.length)
  }
  const summary = { pixels, rows }
  for (const kind of ['atMid', 'atChange']) {
    const r = rows.map((item) => item[kind]).filter(Boolean)
    const sum = (key) => r.reduce((s, p) => s + p[key], 0)
    assert.ok(sum('count') > 50000)
    summary[kind] = {
      count: sum('count'),
      changed: sum('changed'),
      rms: Math.sqrt(sum('sumSquares') / sum('count')),
      max: Math.max(...r.map((p) => p.max)),
      p99Worst: Math.max(...r.map((p) => p.p99)),
    }
  }
  summary.upload = rows.reduce((s, p) => s + p.bytes, 0)
  summary.churn =
    rows.slice(1).reduce((s, p) => s + p.atChange.add + p.atChange.remove, 0) / (rows.length - 1)
  console.log(pixels, summary.atMid, summary.atChange, summary.upload, summary.churn)
  report.blocks.push(summary)
  await writeFile(join(out, 'meridians.json'), json(report))
}

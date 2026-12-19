import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { cameraAt, parseWorld } from 'everlight-engine/core'
import { compileExample } from '../examples/compile.mjs'
import { lens, makeSelector } from '../scripts/lod/selection.mjs'
import { segment } from '../scripts/lod/route.mjs'
import { sha, json } from '../scripts/sequence/store.mjs'

const source = await readFile('docs/references/worlds/crossing-detail.json', 'utf8')
const world = parseWorld(source)
const width = 1920,
  height = 800,
  keep = 16
const directory = process.env.OUT ?? 'artifacts/lod'
const t0 = performance.now()
const keys = world.camera
const frameIndices = [0, 8, 21, 22, 30, 49, 59]

// Check the selected mesh independently of the split tree. Every internal
// half edge must have an exact mate. An unmatched T between short and long
// edges is illegal even if all three vertices happen to be coplanar.
function topology(mesh, view) {
  const { indices } = view
  const { positions: p } = mesh.surround ?? mesh
  const n = p.length / 3
  const radius = mesh.surround ? 40000 : 16000
  const edges = new Set()
  function edge(a, b) {
    const key = a * n + b
    if (!edges.delete(b * n + a)) {
      if (edges.has(key)) assert.fail('duplicate half edge')
      edges.add(key)
    }
  }
  let area = 0
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i],
      b = indices[i + 1],
      c = indices[i + 2]
    const double =
      (p[b * 3 + 2] - p[a * 3 + 2]) * (p[c * 3] - p[a * 3]) -
      (p[c * 3 + 2] - p[a * 3 + 2]) * (p[b * 3] - p[a * 3])
    if (!(double > 0)) assert.fail('face winding')
    area += double * 0.5
    edge(a, b)
    edge(b, c)
    edge(c, a)
  }
  assert.ok(Math.abs(area - 4 * radius * radius) < 1e-3)
  let perimeter = 0
  for (const key of edges) {
    const a = Math.floor(key / n) * 3,
      b = (key % n) * 3
    const x = p[a] === p[b] && Math.abs(p[a]) === radius
    const z = p[a + 2] === p[b + 2] && Math.abs(p[a + 2]) === radius
    if (!x && !z) assert.fail('open interior edge')
    perimeter += Math.abs(p[a] - p[b]) + Math.abs(p[a + 2] - p[b + 2])
  }
  assert.equal(perimeter, 8 * radius)
  return edges.size
}

// Selected faces cover consecutive groups of original triangles. Recover
// each group independently by accumulating its XZ area. Check that every
// original corner is covered and reconstruct the maximum vertical error
// from barycentric weights (the selector uses plane gradients instead).
function validate(mesh, view, { eye, radius = 0, projection, pixels, keep }) {
  const { indices: fine, positions: p } = mesh
  const { indices: coarse, central } = view
  let j = 0,
    measured = 0,
    maxRise = 0
  const det = (a, b, c) => (p[b + 2] - p[a + 2]) * (p[c] - p[a]) - (p[c + 2] - p[a + 2]) * (p[b] - p[a])
  for (let i = 0; i < 3 * central; i += 3) {
    const a = coarse[i] * 3,
      b = coarse[i + 1] * 3,
      c = coarse[i + 2] * 3
    if (a === 3 * fine[j] && b === 3 * fine[j + 1] && c === 3 * fine[j + 2]) {
      j += 3
      continue
    }
    const area = det(a, b, c)
    let e = 0,
      sum = 0,
      y0 = Infinity,
      y1 = -Infinity
    while (sum < area) {
      if (j >= fine.length) assert.fail('not enough fine faces')
      sum += det(fine[j] * 3, fine[j + 1] * 3, fine[j + 2] * 3)
      for (let k = 0; k < 3; k++) {
        const l = 3 * fine[j++]
        const u = det(l, b, c) / area,
          v = det(a, l, c) / area,
          w = 1 - u - v
        if (!(u >= 0 && v >= 0 && w >= 0)) assert.fail('uncovered fine vertex')
        e = Math.max(e, Math.abs(p[l + 1] - (u * p[a + 1] + v * p[b + 1] + w * p[c + 1])))
        y0 = Math.min(y0, p[l + 1])
        y1 = Math.max(y1, p[l + 1])
      }
    }
    if (sum !== area) assert.fail('overlapping faces')
    const gap = (x, lo, hi) => Math.max(0, lo - x, x - hi)
    const axis = (k) =>
      gap(eye[k], Math.min(p[a + k], p[b + k], p[c + k]), Math.max(p[a + k], p[b + k], p[c + k]))
    const d = Math.hypot(axis(0), gap(eye[1], y0, y1), axis(2)) - radius
    if (d <= keep || d * projection.cosine <= e) assert.fail('unsafe near-field simplification')
    measured = Math.max(measured, (e * projection.scale) / (d * projection.cosine - e))
    maxRise = Math.max(maxRise, e)
  }
  assert.equal(j, fine.length)
  assert.ok(measured <= pixels + 1e-7)
  if (mesh.surround)
    assert.deepEqual(coarse.subarray(3 * central), mesh.surround.indices.subarray(fine.length))
  return { measured, maxRise, boundary: topology(mesh, view) }
}

function verifyEnvelope(route, i) {
  const block = segment(route, i, width, height)
  const a = route[i].at,
    b = route[i + 1].at
  for (let k = 0; k <= 480; k++) {
    const { eye, fov } = cameraAt(route, a + ((b - a) * k) / 480)
    const projection = lens(width, height, fov)
    assert.ok(Math.hypot(...block.eye.map((x, j) => x - eye[j])) <= block.radius)
    assert.ok(block.projection.cosine <= projection.cosine && block.projection.scale >= projection.scale)
  }
  return block
}
function serial(mesh) {
  return [mesh.positions, mesh.indices, mesh.branches, mesh.surround?.indices].filter(Boolean).map(sha)
}
assert.throws(() => segment(keys, -1, 10, 10))
assert.throws(() => segment(keys, keys.length - 1, 10, 10))
assert.throws(() => lens(0, 40, 60))
assert.throws(() => lens(20, 40, 20, 10))
assert.throws(() => makeSelector({ indices: new Uint32Array() }))
const uneven = [0, 2, 2.05, 4, 9, 9.4].map((at, i) => ({
  ...keys[i],
  at,
  fov: [10, 15, 107, 87, 18, 110][i],
}))
for (let i = 0; i < uneven.length - 1; i++) verifyEnvelope(uneven, i)
{
  const small = structuredClone(world)
  small.render.terrainCells = 96
  small.terrain.elevation.surround = false
  const { terrain: mesh } = await compileExample(small)
  const selector = makeSelector(mesh)
  const initial = serial(mesh)
  assert.throws(() => selector.select([]))
  assert.throws(() => selector.select([{ eye: [0, 0, 0], pixels: 0, projection: lens(10, 10, 32) }, {}]))
  assert.throws(() => selector.select({ eye: [0, 0, 0], pixels: -1, projection: lens(1, 1, 20) }))
  const settings = { ...segment(keys, 0, width, height), keep, pixels: 1 }
  assert.equal(selector.select({ ...settings, pixels: 0 }).indices, mesh.indices)
  assert.deepEqual(selector.select({ ...settings, radius: 100000 }).indices, mesh.indices)
  let seed = 5
  const rand = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 2 ** 32
  for (let i = 0; i < 48; i++) {
    const options = {
      eye: [(rand() - 0.5) * 34000, rand() * 3000 - 50, (rand() - 0.5) * 34000],
      radius: rand() * 600,
      keep,
      pixels: 2 ** (rand() * 9 - 4),
      projection: lens(width, height, 12 + rand() * 40, 60 + rand() * 42),
    }
    validate(mesh, selector.select(options), options)
  }
  assert.deepEqual(serial(mesh), initial)
}
const { terrain: mesh } = await compileExample(world)
const original = serial(mesh)
const full = mesh.surround.indices.length / 3
const start = performance.now()
const selector = makeSelector(mesh)
const prepMs = performance.now() - start
const results = {
  source: sha(source),
  width,
  height,
  keep,
  original,
  full,
  outer: selector.outer,
  nodes: selector.nodes,
  bytes: selector.bytes,
  prepMs,
  node: process.version,
  segments: [],
  crossChecks: [],
  unions: [],
}
const test = (options) => {
  const t = performance.now()
  const v = selector.select(options)
  return { triangles: v.indices.length / 3, visited: v.visited, ms: performance.now() - t }
}
console.log('selector', results.bytes, 'bytes', prepMs.toFixed(2), 'ms')
for (let i = 0; i + 1 < keys.length; i++) {
  const window = verifyEnvelope(keys, i)
  const middle = cameraAt(keys, (keys[i].at + keys[i + 1].at) / 2)
  const instantaneous = test({
    eye: middle.eye,
    projection: lens(width, height, middle.fov),
    pixels: 1,
    keep,
  })
  const row = { i, from: keys[i].at, to: keys[i + 1].at, radius: window.radius, instantaneous }
  for (const pixels of [0.5, 1, 2]) {
    row[pixels] = test({ ...window, keep, pixels })
  }
  assert.ok(
    row[0.5].triangles <= full &&
      row[0.5].triangles >= row[1].triangles &&
      row[1].triangles >= row[2].triangles,
  )
  assert.ok(row[1].triangles >= instantaneous.triangles)
  results.segments.push(row)
  if (frameIndices.includes(i)) {
    const options = { ...window, keep, pixels: 1 }
    let max = 0
    const view = selector.select(options, (_k, _offset, _e, b) => {
      max = Math.max(max, b)
    })
    const check = validate(mesh, view, options)
    assert.ok(max <= 1 && check.measured <= max + 1e-7)
    assert.equal(row[1].triangles, view.indices.length / 3)
    const digest = sha(view.indices)
    selector.select({ ...options, pixels: 4 })
    assert.equal(digest, sha(selector.select(options).indices))
    results.crossChecks.push({ i, max, ...check, digest })
    console.log(i, 'of', keys.length - 1, row[1].triangles, 'triangles', check.measured.toFixed(6), 'px')
  }
}
// For each split either two intervals request it, one does, or none do.
// Union of already closed masks is closed. Check the equivalent condition
// at the vertex level, without using the selector's internal bitsets.
const spans = results.segments.map(({ i }) => ({ ...segment(keys, i, width, height), pixels: 1, keep }))
const union = new Uint8Array(selector.vertices)
let maxPerBlock = 0
for (let i = 0; i < spans.length; i++) {
  const v = selector.select(spans[i])
  for (let j = 0; j < v.central * 3; j++) union[v.indices[j]] = 1
  maxPerBlock = Math.max(maxPerBlock, v.indices.length / 3)
}
for (const size of [2, 5, 15, 60]) {
  const subsets = []
  const t = performance.now()
  for (let i = 0; i < spans.length; i += size) {
    const cut = selector.select(spans.slice(i, i + size))
    subsets.push(cut.indices.length / 3)
  }
  const ms = performance.now() - t
  const mean = subsets.reduce((a, b) => a + b) / subsets.length
  results.unions.push({ seconds: size * 2, mean, subsets, ms })
  console.log('block', size * 2, 's', Math.round(mean), 'triangles', ms.toFixed(1), 'ms total')
}
const one = selector.select(spans)
results.static = {
  triangles: one.indices.length / 3,
  digest: sha(one.indices),
  boundary: topology(mesh, one),
}
const actual = new Uint8Array(selector.vertices)
for (let j = 0; j < one.central * 3; j++) actual[one.indices[j]] = 1
assert.deepEqual(actual, union)
assert.ok(results.static.triangles >= maxPerBlock && results.static.triangles <= full)
assert.equal(results.static.digest, sha(selector.select(spans.slice().reverse()).indices))
assert.deepEqual(serial(mesh), original)
assert.equal(results.segments.length, 60)
for (const name of ['instantaneous', 0.5, 1, 2]) {
  const rows = results.segments.map((row) => row[name])
  const avg = (key) => rows.reduce((s, r) => s + r[key], 0) / rows.length
  console.log(
    name,
    Math.round(avg('triangles')),
    'triangles',
    ((1 - avg('triangles') / full) * 100).toFixed(3) + '%',
    avg('ms').toFixed(2),
    'ms',
  )
}
results.totalMs = performance.now() - t0
await mkdir(directory, { recursive: true })
await writeFile(join(directory, 'selection.json'), json(results))

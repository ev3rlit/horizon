// Validate the *local* outputs, including actual cliff seams on the
// authored survey. The SDK and default unit tests require no Fab files.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { compileExample } from '../../examples/compile.mjs'
import { scarpSites, scarpPoint, talusFan } from '../../dist/core/scarps.js'
import { surfaceAt } from '../../dist/core/rocks.js'

const folder = 'assets/desert/local-scans/'
const sources = JSON.parse(await readFile(new URL('sources.json', import.meta.url), 'utf8'))
const pack = JSON.parse(await readFile(folder + 'pack.json', 'utf8'))
assert.equal(pack.version, 1)
assert.deepEqual(Object.keys(pack.layers), Object.keys(sources))
let bytes = 0,
  maps = 0
for (const [name, s] of Object.entries(sources)) {
  const layer = pack.layers[name]
  assert.equal(layer.id, s.id)
  assert.equal(layer.side, name === 'cliff' ? 2048 : 1024)
  assert.ok(layer.extent.length === 3 && layer.extent.every((v) => v > 0 && Number.isFinite(v)))
  const [cx, cy] = layer.correlation
  assert.equal(layer.flipY, cx * cy < 0)
  for (const key of ['base', 'normal', 'properties']) {
    const file = name + '-' + key + '.jpg'
    const data = await readFile(folder + file)
    assert.equal(createHash('sha256').update(data).digest('hex'), layer.checks[key], file)
    assert.equal(data.readUInt16BE(), 0xffd8)
    bytes += data.length
    maps++
  }
}
const models = ['flint', 'chip', 'block', 'slab']
assert.equal(pack.shapes.length, models.length)
for (const [id, lods] of pack.shapes.entries()) {
  assert.equal(pack.layers[models[id]].missing, 0)
  assert.equal(lods.length, 5)
  let previous = 0
  for (const { positions, indices } of lods) {
    assert.ok(positions.length % 3 === 0 && indices.length % 3 === 0 && indices.length > previous)
    assert.ok(positions.every((v) => Number.isInteger(v) && Math.abs(v) <= 32767))
    assert.ok(indices.every((v) => Number.isInteger(v) && v >= 0 && v < positions.length / 3))
    previous = indices.length
    // A sealed, oriented shadow caster has two opposite half-edges at
    // every edge, independent of simplification level.
    const directions = new Map()
    for (let j = 0; j < indices.length; j++) {
      const a = indices[j],
        b = indices[j % 3 === 2 ? j - 2 : j + 1]
      assert.notEqual(a, b)
      const key = Math.min(a, b) + ',' + Math.max(a, b)
      directions.set(key, (directions.get(key) ?? 0) + (a < b ? 1 : -1))
    }
    assert.ok([...directions.values()].every((n) => n === 0))
  }
}

const floats = (k) => new Float32Array(Uint8Array.from(Buffer.from(pack.cliff[k], 'base64')).buffer)
const p = floats('p'),
  n = floats('n'),
  uv = floats('uv')
const index = new Uint32Array(Uint8Array.from(Buffer.from(pack.cliff.index, 'base64')).buffer)
assert.equal(p.length, n.length)
assert.equal(uv.length * 3, p.length * 2)
assert.equal(index.length % 3, 0)
assert.ok(index.every((i) => i < p.length / 3))
assert.ok(p.every(Number.isFinite) && n.every(Number.isFinite) && uv.every(Number.isFinite))
// Weld *positions* here. Two UV islands can be adjacent in 3D.
const ids = new Map(),
  welded = []
for (let i = 0; i < p.length; i += 3) {
  const xyz = [p[i], p[i + 1], p[i + 2]].map((x) => Math.round(x * 1e5)).join(',')
  if (!ids.has(xyz)) ids.set(xyz, i)
  welded.push(ids.get(xyz))
}
const edges = new Map()
for (let i = 0; i < index.length; i++) {
  const a = welded[index[i]],
    b = welded[index[i % 3 === 2 ? i - 2 : i + 1]]
  const key = Math.min(a, b) + ',' + Math.max(a, b)
  if (edges.has(key)) edges.delete(key)
  else edges.set(key, [a, b])
}
assert.ok(edges.size > 0)
const world = JSON.parse(await readFile('worlds/09-black-mountains.json', 'utf8'))
const { terrain } = await compileExample(world)
const bed = (x, z) => surfaceAt(terrain, x, z)
const sites = scarpSites(world, terrain)
assert.ok(sites.length > 0)
assert.deepEqual(sites, scarpSites(world, terrain))
let nearest = -Infinity,
  probes = 0
for (const s of sites) {
  const point = (i) => scarpPoint(s, p[i], p[i + 1], p[i + 2], bed)
  for (const [a, b] of edges.values()) {
    const left = point(a),
      right = point(b)
    const steps = Math.max(4, Math.ceil(Math.hypot(left.x - right.x, left.z - right.z) * 4))
    // Interpolate the actual triangle edge, not the nonlinear warp.
    for (let i = 0; i <= steps; i++) {
      const at = (k) => left[k] + ((right[k] - left[k]) * i) / steps
      nearest = Math.max(nearest, at('y') - bed(at('x'), at('z')))
      probes++
    }
  }
}
const debris = talusFan(world, terrain, sites)
assert.ok(debris.length > sites.length * 10)
console.log(
  JSON.stringify(
    {
      maps,
      bytes,
      shapes: models.length,
      lods: pack.shapes[0].map((l) => l.indices.length / 3),
      cliffTriangles: index.length / 3,
      sites: sites.length,
      debris: debris.length,
      openEdges: edges.size,
      probes,
      nearest,
    },
    null,
    2,
  ),
)
assert.ok(nearest < 0, '지표 위에 절벽 메시의 열린 경계가 노출되었습니다.')

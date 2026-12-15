// Validate the *local* outputs, including actual cliff seams on the
// authored survey. The SDK and default unit tests require no Fab files.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile, readdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { compileExample } from '../../examples/compile.mjs'
import { scarpChart, scarpSites, scarpPoint, talusFan } from '../../dist/core/scarps.js'
import { surfaceAt } from '../../dist/core/rocks.js'

import { fitSurveyViews, geometryKeys, parseWorld, serializeWorld } from 'astra-engine/core'
import { scanAudit } from '../../tests/scarp-clearance.mjs'

const north = process.argv.includes('--highlands')
const folder = north ? 'assets/highlands/local-scans/' : 'assets/desert/local-scans/'
const sources = JSON.parse(
  await readFile(new URL(north ? 'highlands.json' : 'sources.json', import.meta.url), 'utf8'),
)
const pack = JSON.parse(await readFile(folder + 'pack.json', 'utf8'))
assert.equal(pack.version, 1)
assert.deepEqual(Object.keys(pack.layers), Object.keys(sources))
let bytes = 0,
  maps = 0
for (const [name, s] of Object.entries(sources)) {
  const layer = pack.layers[name]
  assert.equal(layer.id, s.id)
  assert.equal(layer.side, ['cliff', 'ledge', 'crag'].includes(name) ? 2048 : 1024)
  if (north && ['crag', 'ledge'].includes(name)) assert.equal(layer.baseSide, 4096)
  if (north)
    assert.ok(
      layer.average?.length === 3 && layer.average.every((n) => Number.isFinite(n) && n > 0 && n <= 1),
    )
  assert.ok(layer.extent.length === 3 && layer.extent.every((v) => v > 0 && Number.isFinite(v)))
  const [cx, cy] = layer.correlation
  assert.equal(layer.flipY, cx * cy < 0)
  for (const key of ['base', 'normal', 'properties']) {
    const file = name + '-' + key + '.jpg'
    const data = await readFile(folder + file)
    assert.equal(createHash('sha256').update(data).digest('hex'), layer.checks[key], file)
    assert.equal(data.readUInt16BE(), 0xffd8)
    if (north) {
      const size = key === 'base' ? (layer.baseSide ?? layer.side) : layer.side
      const decoded = execFileSync(
        'ffprobe',
        [
          '-v',
          'error',
          '-select_streams',
          'v:0',
          '-show_entries',
          'stream=width,height',
          '-of',
          'csv=s=x:p=0',
          folder + file,
        ],
        { encoding: 'utf8' },
      )
      assert.equal(decoded.trim(), size + 'x' + size, file)
    }
    bytes += data.length
    maps++
  }
}
const models = north ? ['shard', 'cinder', 'basalt', 'nordic'] : ['flint', 'chip', 'block', 'slab']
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

async function verifySite(file, world, cliff) {
  const floats = (k) => new Float32Array(Uint8Array.from(Buffer.from(cliff[k], 'base64')).buffer)
  const raw = floats('p')
  const rim = cliff.rim ? Uint8Array.from(Buffer.from(cliff.rim, 'base64')) : undefined
  const p = rim ? scarpChart(raw) : raw,
    n = floats('n'),
    uv = floats('uv')
  const index = new Uint32Array(Uint8Array.from(Buffer.from(cliff.index, 'base64')).buffer)
  assert.equal(p.length, n.length)
  assert.equal(uv.length * 3, p.length * 2)
  assert.equal(index.length % 3, 0)
  assert.ok(index.every((i) => i < p.length / 3))
  assert.ok(p.every(Number.isFinite) && n.every(Number.isFinite) && uv.every(Number.isFinite))
  // Weld *positions* here. Two UV islands can be adjacent in 3D.
  const ids = new Map(),
    welded = []
  for (let i = 0; i < p.length; i += 3) {
    const xyz = [raw[i], raw[i + 1], raw[i + 2]].map((x) => Math.round(x * 1e5)).join(',')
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
  if (rim) {
    assert.equal(rim.length, p.length / 3)
    assert.ok(rim.some((v) => v === 255))
    assert.ok(rim.some((v) => v > 0 && v < 255))
    assert.equal(edges.size, cliff.edges)
    for (const [a, b] of edges.values()) assert.equal(rim[a / 3] + rim[b / 3], 0)
  }
  const { terrain, rocks } = await compileExample(world)
  const bed = (x, z) => surfaceAt(terrain, x, z)
  const sites = scarpSites(world, terrain)
  assert.ok(sites.length > 0)
  assert.deepEqual(sites, scarpSites(world, terrain))
  function seams(placements) {
    let nearest = -Infinity,
      probes = 0
    for (const s of placements) {
      const point = (i) => scarpPoint(s, p[i], p[i + 1], p[i + 2], bed, rim?.[i / 3])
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
    assert.ok(nearest < 0, '지표 위에 절벽 메시의 열린 경계가 노출되었습니다.')
    return { nearest, probes }
  }
  const { nearest, probes } = seams(sites)
  const debris = talusFan(world, terrain, sites)
  assert.ok(debris.length > sites.length * 10)
  const probe = scanAudit(cliff)(world, terrain)
  console.log(
    JSON.stringify(
      {
        file,
        ...(north ? { ...probe.audit(world, rocks), rays: probe.probe() } : {}),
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
  if (!north || !process.argv.includes('--variations')) return
  // The model, DEM and authored scatter are reused just as in a live
  // placement edit. Include both boundaries of the unsigned seed range.
  const unique = new Set()
  const seeds = [
    0,
    0xffffffff,
    0x9e3779b1,
    0x6a09e667,
    ...[1, 2, 3, 4].map((k) => (world.seed + k) >>> 0),
  ]
  for (const seed of seeds) {
    const changed = structuredClone(world)
    changed.terrain.ledges.seed = seed
    const variant = parseWorld(serializeWorld(changed))
    assert.deepEqual(geometryKeys(variant), geometryKeys(world))
    const sample = scarpSites(variant, terrain)
    assert.deepEqual(sample, scarpSites(changed, terrain))
    unique.add(JSON.stringify(sample))
    const audit = scanAudit(cliff)(variant, terrain)
    const fitted = fitSurveyViews(variant, terrain, terrain, rocks, audit.top)
    const path = (w) =>
      [...w.camera, ...w.bookmarks].map(({ eye: [x, , z], target: [u, , v], fov, at, frame }) => [
        x,
        z,
        u,
        v,
        fov,
        at,
        frame,
      ])
    assert.deepEqual(path(fitted), path(world))
    const result = { file, seed, ...audit.audit(fitted, rocks), ...seams(sample), rays: audit.probe() }
    console.log('placement', JSON.stringify(result))
  }
  assert.equal(unique.size, seeds.length, file + ' · 중복 배치')
}

const files = north
  ? (await readdir('worlds')).filter((f) => /^0[0-6]-.*\.json$/.test(f)).sort()
  : ['09-black-mountains.json']
assert.equal(files.length, north ? 7 : 1)
for (const file of files) {
  const world = parseWorld(await readFile('worlds/' + file, 'utf8'))
  const face = world.terrain.ledges?.face
  if (north) assert.ok(face)
  const cliff =
    face === 'sandstone'
      ? JSON.parse(await readFile('assets/desert/local-scans/pack.json', 'utf8')).cliff
      : face
        ? pack.faces[face]
        : pack.cliff
  await verifySite(file, world, cliff)
}

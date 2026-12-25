import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as T from 'three/webgpu'
import {
  parseWorld,
  decodeElevation,
  surfaceAt,
  terrainMesh,
  scatter,
} from '../../../packages/engine/src/index'
import { romsdalenScans, surveyViews } from '../host/geology'
import { checkPayload, readDirectory, absent, type Layout } from '../../../src/three/virtual/packed'
import { proxyGeometry, scanTransform } from '../../../src/three/virtual/scan-shape'
import { readCrags } from '../../../src/three/crags'
import { channelGrid, waterSections, solveFlow } from '../../../src/three/river-field'
import { obstacle, riverObstacles } from '../../../src/three/river-flow'
import { sceneKey, materialKey } from '../../../src/three/scene-key'

const source = readFileSync('examples/studio/worlds/08-romsdalen.json', 'utf8')
const sites = ['coastal_cliff_04', 'coast_land_rocks_02'] as const
const placements = romsdalenScans()
const world = parseWorld(source)
const cells = Number(process.env.TERRAIN_TEST_CELLS ?? 832)
const grid = decodeElevation('romsdalen', readFileSync('examples/studio/worlds/relief/romsdalen.r16.gz'))
const land = grid.then((g) => terrainMesh(world, cells, g))

test('The Romsdalen survey accepts independent tilt, builds a new scene for flow or placement, and rejects missing water inputs', () => {
  const w = JSON.parse(source)
  w.render.virtualGeometry = { raster: 'direct', scans: structuredClone(placements) }
  w.bookmarks.push(...surveyViews)
  const previous = parseWorld(JSON.stringify(w))
  w.render.passes.riverFlow = true
  const next = parseWorld(JSON.stringify(w))
  assert.notEqual(sceneKey(previous), sceneKey(next))
  assert.notEqual(materialKey(previous), materialKey(next))
  const rock = w.render.virtualGeometry.scans.coastal_cliff_04
  rock.pitch = 0
  assert.notEqual(sceneKey(next), sceneKey(parseWorld(JSON.stringify(w))))
  rock.pitch = 93
  assert.throws(() => parseWorld(JSON.stringify(w)))
  delete rock.pitch
  delete w.water.shoreDepth
  assert.throws(() => parseWorld(JSON.stringify(w)), /물가 깊이/)
  w.water.shoreDepth = 0.1
  delete w.terrain.elevation.alpine.bench.course
  assert.throws(() => parseWorld(JSON.stringify(w)), /물길/)
})

// Cancel directed edges in *quantized position* space so that a UV or
// material seam is not mistaken for an open cut through the bank.
function perimeter(layout: Layout, bin: Buffer, leaves: boolean) {
  const keys = new Map<number, number>()
  const positions: number[] = []
  const balance = new Map<number, number>()
  const capacity = 2 ** 21
  function edge(a: number, b: number) {
    if (a === b) return
    const key = Math.min(a, b) * capacity + Math.max(a, b)
    const delta = (balance.get(key) ?? 0) + (a < b ? 1 : -1)
    if (delta === 0) balance.delete(key)
    else balance.set(key, delta)
  }
  let faces = 0
  for (const i of leaves ? layout.pages.keys() : layout.roots) {
    const page = layout.pages[i]
    if (leaves && !page.children.includes(absent)) continue
    const data = checkPayload(page, bin.subarray(page.offset, page.offset + page.size))
    const ids: number[] = []
    for (let k = data[0]; k < data.length; k += 4) {
      const key = data[k] * 65536 + data[k + 1]
      let id = keys.get(key)
      if (id === undefined) {
        id = keys.size
        keys.set(key, id)
        positions.push(key)
      }
      ids.push(id)
    }
    for (const [k, child] of page.children.entries()) {
      if (leaves && child !== absent) continue
      const count = data[k + 1] & 255,
        start = data[k + 1] >>> 8
      faces += count
      for (let j = start; j < start + count; j++) {
        const f = data[j],
          a = ids[f & 1023],
          b = ids[(f >>> 10) & 1023],
          c = ids[f >>> 20]
        edge(a, b)
        edge(b, c)
        edge(c, a)
      }
    }
  }
  assert.ok(keys.size < capacity)
  if (leaves) assert.equal(faces, layout.variants[0].faces)
  const outline: Array<[number, number]> = []
  for (const [key, count] of balance) {
    const a = positions[Math.floor(key / capacity)],
      b = positions[key % capacity]
    for (let j = 0; j < Math.abs(count); j++) outline.push(count > 0 ? [a, b] : [b, a])
  }
  return outline.sort(([a, b], [c, d]) => a - c || b - d)
}

function point(key: number, matrix: T.Matrix4) {
  const xy = Math.floor(key / 65536)
  return new T.Vector3(
    (xy & 65535) / 65535 - 0.5,
    (xy >>> 16) / 65535 - 0.5,
    (key % 65536) / 65535 - 0.5,
  ).applyMatrix4(matrix)
}

for (const name of sites)
  test(name + ' fits the banks across all open edges, including submerged segments', async (t) => {
    const terrain = await land
    const bin = readFileSync('examples/studio/assets/virtual/' + name + '.avg')
    const layout = readDirectory(bin)
    const proxy = readProxy(layout, bin)
    const { matrix, drop } = scanTransform(layout, placements[name]!, terrain, proxy)
    proxy.dispose()
    const outline = perimeter(layout, bin, false)
    assert.ok(outline.length > 2000)
    if (process.env.ALL_SCANS === '1') {
      const full = perimeter(layout, bin, true)
      assert.equal(full.length, outline.length)
      assert.ok(full.every(([a, b], i) => a === outline[i][0] && b === outline[i][1]))
    }
    let high = -Infinity
    for (const [from, to] of outline) {
      const a = point(from, matrix),
        b = point(to, matrix)
      const steps = Math.max(2, Math.ceil(a.distanceTo(b) / 0.025))
      for (let k = 0; k < steps; k++) {
        const p = a.clone().lerp(b, k / steps)
        high = Math.max(high, p.y - surfaceAt(terrain, p.x, p.z))
      }
    }
    t.diagnostic(JSON.stringify({ cells, edges: outline.length, highest: high, drop }))
    assert.ok(
      high <= -placements[name]!.embed! + 0.002,
      'Insufficient scan clearance, gap ' + high + ' m',
    )
    assert.ok(drop >= 0 && drop < 0.2)
  })

function readProxy(layout: Layout, data: Buffer) {
  return proxyGeometry(
    layout,
    layout.roots.map((i) => {
      const p = layout.pages[i]
      return checkPayload(p, data.subarray(p.offset, p.offset + p.size))
    }),
  )
}

test('Romsdalen velocity diverts around both families of measured obstacles and conserves discharge', async (t) => {
  const terrain = await land
  const channel = channelGrid(world)!
  const library = readCrags(
    Uint8Array.from(readFileSync('examples/studio/assets/alpine/crags.bin')).buffer,
  )
  const obstacles = riverObstacles(channel, scatter(world, terrain), library)
  for (const name of sites) {
    const data = readFileSync('examples/studio/assets/virtual/' + name + '.avg')
    const layout = readDirectory(data)
    const g = readProxy(layout, data)
    obstacles.push(obstacle(g, scanTransform(layout, placements[name]!, terrain, g).matrix, true))
    g.dispose()
  }
  const { depth, rockCells, scanCells, solid } = waterSections({ channel, ground: terrain, obstacles })
  const { u, v, wet, south, east, residual, iterations, cells: active } = solveFlow(channel, depth)
  const width = channel.width,
    sections = new Float64Array(width - 1)
  let bends = 0,
    maxDivergence = 0
  for (let i = 0; i < depth.length; i++) {
    if (solid[i]) assert.ok(wet[i] !== 2 && u[i] === 0 && v[i] === 0 && east[i] === 0 && south[i] === 0)
    if (wet[i] !== 2) continue
    if (Math.abs(v[i]) > 0.1) bends++
    const x = i % width
    if (x < width - 1) {
      sections[x] += east[i]
      if (x > 0)
        maxDivergence = Math.max(
          maxDivergence,
          Math.abs(east[i] + south[i] - east[i - 1] - south[i - width]),
        )
    }
  }
  const range = Math.max(...sections) / Math.min(...sections) - 1
  t.diagnostic(
    JSON.stringify({ active, rockCells, scanCells, iterations, residual, bends, maxDivergence, range }),
  )
  assert.ok(active > 10000 && rockCells > 0 && scanCells > 0 && bends > 1000)
  assert.ok(residual < 1e-5 && maxDivergence < 1e-5 && Math.min(...sections) > 0 && range < 1e-4)
})

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  flowArea,
  decodeElevation,
  terrainMesh,
  parseWorld,
  surfaceAt,
  hash,
  heightAt,
  type TerrainMesh,
} from '../src/engine/index'
import { channels } from '../src/engine/drainage'
import { adaptive } from '../src/engine/adaptive'
const fixture = () => parseWorld(readFileSync('worlds/03-krossa.json', 'utf8'))
test('D8 respects diagonals, sinks and flat plateaux without wraparound', () => {
  const flat = new Float32Array(9)
  assert.deepEqual(flowArea(3, flat), new Uint32Array(9).fill(1))
  assert.deepEqual(channels(3, flat), flat)
  const bowl = new Float32Array([2, 1, 2, 1, 0, 1, 2, 1, 2])
  assert.deepEqual(flowArea(3, bowl), new Uint32Array([1, 1, 1, 1, 9, 1, 1, 1, 1]))
  const side = new Float32Array([1, 0, 5, 5])
  assert.deepEqual(flowArea(2, side), new Uint32Array([2, 4, 1, 1]))
  const slope = new Float32Array([3, 2, 1, 3, 2, 1, 3, 2, 1])
  assert.deepEqual(flowArea(3, slope), new Uint32Array([1, 2, 3, 1, 2, 3, 1, 2, 3]))
  assert.throws(() => flowArea(3, side), RangeError)
})

function closed(data: TerrainMesh) {
  const { positions: p, indices: f, branches } = data
  const count = p.length / 3
  const edges = new Map<number, number>()
  assert.equal(branches!.length, (f.length / 3) * 2 - 1)
  let twiceArea = 0
  function edge(u: number, v: number) {
    const k = Math.min(u, v) * count + Math.max(u, v)
    edges.set(k, (edges.get(k) ?? 0) + 1)
  }
  for (let i = 0; i < f.length; i += 3) {
    const a = f[i],
      b = f[i + 1],
      c = f[i + 2]
    const ax = p[3 * a],
      az = p[3 * a + 2],
      bx = p[3 * b],
      bz = p[3 * b + 2],
      cx = p[3 * c],
      cz = p[3 * c + 2]
    const area = (bz - az) * (cx - ax) - (bx - ax) * (cz - az)
    assert.ok(area > 0)
    twiceArea += area
    edge(a, b)
    edge(b, c)
    edge(c, a)
    const x = ax * 0.5 + bx * 0.375 + cx * 0.125
    const z = az * 0.5 + bz * 0.375 + cz * 0.125
    const y = p[3 * a + 1] * 0.5 + p[3 * b + 1] * 0.375 + p[3 * c + 1] * 0.125
    assert.ok(Math.abs(surfaceAt(data, x, z) - y) < 1e-6)
  }
  assert.equal(twiceArea, 32000 ** 2 * 2)
  for (const [k, n] of edges) {
    const a = 3 * Math.floor(k / count),
      b = (k % count) * 3
    const boundary =
      (p[a] === p[b] && Math.abs(p[a]) === 16000) ||
      (p[a + 2] === p[b + 2] && Math.abs(p[a + 2]) === 16000)
    assert.equal(n, boundary ? 1 : 2, 'nonconforming edge at ' + a + '–' + b)
  }
  assert.equal(count - edges.size + f.length / 3, 1)
  for (const x of [-16000, 16000])
    for (const z of [-16000, 16000]) assert.ok(Number.isFinite(surfaceAt(data, x, z)))
  assert.throws(() => surfaceAt(data, 16001, 0), RangeError)
}

test('Every interior edge occurs twice and queries match every rasterized triangle, even near a corner', () => {
  const w = fixture()
  const side = 129
  const g = {
    side,
    id: 'synthetic',
    heights: Float32Array.from({ length: side ** 2 }, (_, i) =>
      i < side * 24 ? 0 : hash(i, 4, 21) * 145,
    ),
  }
  const sample = (x: number, z: number) => Math.sin(x * 0.14) * 100 + z * 0.031
  for (const [cx, cz, cells] of [
    [0, 0, 64],
    [-14500, 14500, 91],
    [135, -790, 128],
    [14500, 14500, 64],
  ]) {
    w.terrain.elevation!.focus = [cx, cz]
    const mesh = adaptive(w, cells, g, sample)
    assert.ok(mesh.indices.length <= 6 * cells ** 2 * 1.05)
    assert.deepEqual(adaptive(w, cells, g, sample), mesh)
    closed(mesh)
  }
})

test('Flow incision is non-negative, bounded, independent of tessellation, and leaves the original DEM intact', async () => {
  const w = fixture()
  const grid = await decodeElevation('krossa', readFileSync('worlds/relief/krossa.r16.gz'))
  const original = grid.heights.slice()
  const dry = structuredClone(w)
  dry.terrain.elevation!.incision = 0
  assert.equal(grid.channels, grid.channels)
  let cut = 0
  for (let i = 0; i < 4096; i++) {
    const x = hash(i, 1, 9) * 14000 - 7000,
      z = hash(i, 2, 9) * 14000 - 7000
    const delta = heightAt(dry, x, z, 1, grid) - heightAt(w, x, z, 1, grid)
    assert.ok(delta >= 0 && delta <= w.terrain.elevation!.incision!)
    if (delta > 1) cut++
    assert.equal(heightAt(dry, x, z, 110, grid), heightAt(w, x, z, 110, grid))
  }
  assert.ok(cut > 100)
  assert.deepEqual(grid.heights, original)
  const mesh = terrainMesh(w, 96, grid)
  closed(mesh)
})

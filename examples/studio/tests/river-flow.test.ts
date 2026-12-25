import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three/webgpu'
import {
  waterSections,
  wakeField,
  solveFlow,
  bakeFlow,
  type Channel,
} from '../../../src/three/river-field'
import { obstacle } from '../../../src/three/river-flow'

const w = 257,
  h = 65,
  mid = 32
const grid: Channel = { width: w, height: h, pitch: 0.25, x: 0, z: 0, dx: 1, dz: 0, level: 0 }
const ground = {
  positions: new Float32Array([-100, -1, -100, 100, -1, -100, -100, -1, 100, 100, -1, 100]),
}
const index = (x: number, y: number) => y * w + x
function field(at: (x: number, y: number) => number) {
  return Float32Array.from({ length: w * h }, (_, i) => at(i % w, Math.floor(i / w)))
}
function close(a: number, b: number, tolerance = 1e-6) {
  assert.ok(Math.abs(a - b) < tolerance, a + ' vs ' + b)
}
test('Flat reaches have unit mean speed, a dry bank and square-root depth scaling', () => {
  const flat = solveFlow(
    grid,
    field(() => 1),
  )
  assert.equal(flat.cells, (w - 2) * (h - 2))
  assert.equal(flat.iterations, 0)
  assert.equal(flat.residual, 0)
  for (let i = 0; i < flat.wet.length; i++) {
    const open = i >= w && i < w * (h - 1)
    assert.equal(flat.u[i], open ? 1 : 0)
    assert.equal(flat.v[i], 0)
  }
  const layers = solveFlow(
    grid,
    field((_, y) => (y < mid ? 1 : y === mid ? 0.02 : 4)),
  )
  close(layers.u[index(49, mid - 1)] * 2, layers.u[index(49, mid + 1)])
  assert.equal(layers.u[index(49, mid)], 0)
  assert.equal(layers.east[index(49, mid + 1)], 8)
  assert.equal(Math.abs(layers.south[index(49, mid - 1)]), 0)
})

test('One-sided inlets, an isolated pond and a closed gate cannot source water', () => {
  const gate = solveFlow(
    grid,
    field((x, y) => ((y < 20 && x !== 122) || (y > 32 && y < 55 && x > 60 && x < 150) ? 1 : 0)),
  )
  assert.equal(gate.cells, 0)
  assert.equal(gate.iterations, 0)
  assert.ok(gate.u.every((n) => n === 0) && gate.v.every((n) => n === 0))
  const lake = solveFlow(
    grid,
    field((x, y) => (y < 20 || (y > 32 && y < 55 && x > 60 && x < 150) ? 1 : 0)),
  )
  assert.equal(lake.u[index(110, 40)], 0)
  assert.equal(lake.u[index(110, 10)], 1)
})

function box(x: number, y: number, z: number, scan = false) {
  const g = new T.BoxGeometry(2, 0.5, 2)
  const shape = obstacle(g, new T.Matrix4().makeTranslation(x, y, z), scan)
  g.dispose()
  return shape
}
test('Waterline cross sections distinguish submerged, floating, grounded and overlapping solids', () => {
  const obstacles = [box(-8, 0, 0), box(0, 2, 0), box(0, -0.75, 0), box(8, 2, 0), box(12, 0, 0, true)]
  const input = { channel: grid, ground, obstacles }
  const { depth, solid, rockCells, scanCells } = waterSections(input)
  assert.equal(rockCells, 81)
  assert.equal(scanCells, 81)
  assert.equal(solid[index(96, mid)], 1)
  assert.equal(depth[index(96, mid)], 0)
  close(depth[index(128, mid)], 0.5)
  close(depth[index(160, mid)], 1)
  assert.equal(solid[index(176, mid)], 1)
  const flipped = waterSections({ ...input, obstacles: [...obstacles].reverse() })
  assert.deepEqual(flipped.depth, depth)
  assert.deepEqual(flipped.solid, solid)
  const out = bakeFlow(input)
  assert.equal(out.bytes.byteLength, w * h * 4)
  assert.deepEqual(
    [...out.bytes.slice(4 * index(96, mid), 4 * index(96, mid) + 4)],
    [128, 128, 255, 255],
  )
  assert.ok(out.bytes[4 * index(103, mid) + 2] > 0 && out.bytes[4 * index(103, mid) + 3] === 0)
  assert.ok(out.bytes[4 * index(89, mid) + 3] > 0 && out.bytes[4 * index(89, mid) + 2] === 0)
})

// Trace the computed field independently, not the wake stencil or the
// noise samples. Midpoint integration uses a quarter cell of arc length.
function trace(flow: ReturnType<typeof solveFlow>, row: number, sign: 1 | -1) {
  const { u, v, wet } = flow
  let x = sign === 1 ? 1 : w - 2,
    y = row
  let min = y,
    max = y,
    steps = 0
  function direction(x: number, y: number) {
    const i = Math.floor(x),
      j = Math.floor(y),
      a = x - i,
      b = y - j
    const k = index(i, j)
    const at = (f: Float32Array) =>
      (f[k] * (1 - a) + f[k + 1] * a) * (1 - b) + (f[k + w] * (1 - a) + f[k + w + 1] * a) * b
    const dx = at(u),
      dy = at(v),
      length = Math.hypot(dx, dy)
    assert.ok(length > 0.01 && dx > 0, 'Unexpected stagnation or reversal in test reach')
    return [(sign * dx) / length, (sign * dy) / length]
  }
  while (x >= 1 && x <= w - 2) {
    const [a, b] = direction(x, y)
    const [dx, dy] = direction(x + 0.125 * a, y + 0.125 * b)
    x += dx * 0.25
    y += dy * 0.25
    assert.equal(wet[index(Math.round(x), Math.round(y))], 2, 'Streamline crossed a bank')
    assert.ok(++steps < w * 8, 'Recirculation')
    min = Math.min(min, y)
    max = Math.max(max, y)
  }
  assert.ok(sign === 1 ? x > w - 2 : x < 1)
  return { min, max, y }
}
test('Streamlines follow two bends in either direction, with no flow through dry faces', () => {
  const center = (x: number) => mid + 12 * Math.sin((2 * Math.PI * x) / (w - 1))
  const depth = field((x, y) => Math.max(0, 1 - ((y - center(x)) / 14) ** 2))
  const flow = solveFlow(grid, depth)
  assert.ok(flow.residual < 1e-6)
  for (const sign of [1, -1] as const)
    for (const row of [mid - 4, mid, mid + 4]) {
      const line = trace(flow, row, sign)
      assert.ok(line.max - line.min > 20)
      // The two pressure planes cut the meander at an angle. Their
      // transverse discharge profiles differ, but reversing transport
      // from the exit must still return to the same inlet streamline.
      const back = trace(flow, line.y, sign === 1 ? -1 : 1)
      close(back.y, row, 0.1)
    }
  for (let i = w; i < (h - 1) * w; i++) {
    if (flow.wet[i] !== 2 || flow.wet[i + 1] !== 2) assert.equal(Math.abs(flow.east[i]), 0)
    if (flow.wet[i] !== 2 || flow.wet[i + w] !== 2) assert.equal(Math.abs(flow.south[i]), 0)
  }
})
test('A central rock slows the upstream current and diverts water on both sides, with a reversible fading wake', () => {
  const { solid, depth } = waterSections({ ground, channel: grid, obstacles: [box(0, 0, 0)] })
  const flow = solveFlow(grid, depth)
  const { u, v, wet } = flow
  assert.ok(u[index(123, mid)] < 0.3 && u[index(60, mid)] > 0.9)
  assert.ok(v[index(122, mid - 4)] < -0.25 && v[index(122, mid + 4)] > 0.25)
  const top = trace(flow, mid - 2, 1),
    bottom = trace(flow, mid + 2, 1)
  assert.ok(top.min < mid - 5 && bottom.max > mid + 5)
  close(top.min + bottom.max, 2 * mid, 0.01)
  const forward = wakeField(grid, solid, wet, 1),
    reverse = wakeField(grid, solid, wet, -1)
  assert.ok(forward[index(133, mid)] > 0.8)
  assert.ok(forward[index(147, mid)] < 0.12 && forward[index(172, mid)] < 0.005)
  assert.equal(reverse[index(133, mid)], 0)
  for (let x = 1; x < w - 1; x++) close(forward[index(x, mid)], reverse[index(w - 1 - x, mid)])
})

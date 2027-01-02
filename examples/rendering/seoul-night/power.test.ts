import assert from 'node:assert/strict'
import test from 'node:test'
import { district } from './district'
import { building, neighbors } from './blocks'
import { masses } from './architecture'
import { type Pen } from './paint'
import { aperture, nightShift, overtime, powerGrid, relight, switchGrid } from './power'

// Run the actual facade layout without a browser or pixel storage.
function surface() {
  const skip = () => {}
  const gradient = () => ({ addColorStop: skip })
  return {
    globalAlpha: 1,
    createLinearGradient: gradient,
    createRadialGradient: gradient,
    save: skip,
    restore: skip,
    beginPath: skip,
    moveTo: skip,
    lineTo: skip,
    closePath: skip,
    fill: skip,
    fillRect: skip,
    stroke: skip,
    transform: skip,
    rect: skip,
    clip: skip,
    arc: skip,
    scale: skip,
    translate: skip,
  } as unknown as Pen
}

test('window geometry follows both returns and shares the front corners', () => {
  const b = district[0]
  const [front, left, right] = (['front', 'left', 'right'] as const).map((face) =>
    aperture(b, 100, 200, 0.13, face),
  )
  const near = (a: readonly number[], b: readonly number[]) =>
    assert.ok(a.every((v, i) => Math.abs(v - b[i]) < 1e-9))
  near(front.position(0, 0), left.position(100, 0))
  near(front.position(100, 0), right.position(0, 0))
  const n = left.panel(0, 0, 5, 10, 1).normal!
  assert.ok(n[0] < 0)
  near(
    n,
    right.panel(0, 0, 5, 10, 1).normal!.map((v) => -v),
  )
})

test('two bands of glass conserve emitting area and illuminate the sill by cosine and inverse square', () => {
  const grid = powerGrid()
  const wall = grid.wall(surface(), { ...district[0], x: 0, width: 10, height: 10 }, 10, 10, 0, 'front')
  wall.window(4, 2, 2, 4, true, 1)
  wall.ledge(2, 7, 6)
  wall.publish()
  const reading = grid.observe(2)
  assert.equal(reading.active, 2)
  assert.ok(Math.abs(reading.intensity - 8) < 1e-8)
  const E = (y: number, area: number, L: number) => (L * area * 1.5 * y) / (1.5 ** 2 + y ** 2) ** 2
  assert.ok(Math.abs(reading.peak - E(4.5, 2, 1.45) - E(2.5, 6, 0.85)) < 1e-8)
  assert.equal(grid.observe(5).peak, 0)
})

test('surveyed night shift, district outages and relighting use the same emitter inventory', () => {
  const circuits = powerGrid()
  const city = { light: surface(), mask: surface(), optics: surface(), feed: surface(), circuits }
  for (const b of [...district, ...neighbors].flatMap(masses).sort((a, b) => b.d - a.d))
    building(city, b)
  const all = nightShift | overtime
  const full = circuits.observe(all)
  assert.equal(full.total, 102592)
  assert.equal(full.active, full.total)
  assert.equal(full.receivers, 7904)
  assert.equal(circuits.observe(nightShift).active, 42774)
  assert.ok(full.skipped > 0)
  assert.ok(full.peak > circuits.observe(nightShift).peak)
  for (const state of [nightShift, all]) {
    const start = circuits.observe(state)
    const off = switchGrid(state, 0)
    assert.deepEqual(circuits.observe(off), { ...start, active: 0, intensity: 0, peak: 0, skipped: 0 })
    assert.deepEqual(circuits.observe(switchGrid(off, 0)), start)
    const zones = [1, 2, 3].map((i) => circuits.observe((state & overtime) | (1 << (i - 1))))
    assert.equal(
      zones.reduce((n, r) => n + r.active, 0),
      start.active,
    )
    assert.ok(Math.abs(zones.reduce((n, r) => n + r.intensity, 0) - start.intensity) < 1e-8)
    for (const key of [1, 2, 3, 4])
      assert.deepEqual(circuits.observe(switchGrid(switchGrid(state, key), key)), start)
  }
  assert.deepEqual(
    [0, 2.5, 5, 7.5, 12.5, 17.5].map((t) => circuits.observe(relight(t)).active),
    [0, 41782, 72538, 102592, 42774, 0],
  )
})

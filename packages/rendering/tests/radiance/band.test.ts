import assert from 'node:assert/strict'
import test from 'node:test'
import { compileBand, type BandLayout } from '@everlight/rendering/radiance'
import * as field from 'everlight-engine/field'

const band = '500-600nm.v1',
  unit = 'W/(m^2*sr)' as const
const wall = { kind: 'wall', position: [0, 0, 0], normal: [0, 0, 1] } as const
const mirror = { ...wall, kind: 'mirror', eye: [1, 0, 4] } as const
function windows(n: number): BandLayout {
  return {
    band,
    panels: Array.from({ length: n }, (_, i) => ({
      id: 'w' + i,
      group: 'office',
      position: [((i + 0.5) * 4) / n - 2, 0, 4],
      direction: [0, 0, -1],
      right: [1, 0, 0],
      width: 4 / n,
      height: 4,
    })),
  }
}
const two = windows(2)
function pixel(left: number, right: number) {
  return {
    kind: 'pixel' as const,
    position: wall.position,
    samples: two.panels.map((p, i) => ({ direction: p.position, weight: i ? right : left })),
  }
}
function near(a: number, b: number) {
  assert.ok(Math.abs(a - b) < 1e-12, `${a} != ${b}`)
}
test('F01 constant band over a hemisphere, compatible partitions and Field units', () => {
  // Enclose a receiver in the lower face of a cube. All five visible sides
  // together cover the hemisphere; each projected solid angle counts once.
  const panels: BandLayout['panels'] = []
  for (const [i, position] of [
    [0, 0, 1],
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
  ].entries()) {
    const [x, y, z] = position
    panels.push({
      id: 'p' + i,
      group: 'sky',
      position: [x, y, z],
      direction: [-x, -y, -z],
      right: x ? [0, 1, 0] : [1, 0, 0],
      width: 2,
      height: 2,
    })
  }
  function sky(band: string, value: number) {
    const scene = compileBand({ band, panels })
    const values = Object.fromEntries(panels.map((p) => [p.id, value]))
    const result = scene.emit({ band, unit, values }).evaluate(scene.observe(wall), 0)
    assert.equal(result.unit, 'W/m^2')
    return result.value
  }
  near(sky(band, 1), Math.PI)
  near(sky('500-540nm', 0.4) + sky('540-600nm', 0.6), Math.PI)
  const light = field.define('incoming', {
    owner: 'office',
    domain: { space: 'world', clock: 'sim', unit: 'm', axes: 'xyz', boundary: 'reject' },
    value: { shape: 'scalar', support: 'point', quantity: 'radiance', unit, band, basis: 'panel.v1' },
  })
  assert(
    field.compile({ fields: [light], outputs: { incident: field.at(light, { x: 0, y: 0, z: 0 }) } }).ok,
  )
})
test('F02 blocked panel disappears from the pixel, wall and reflected ray', () => {
  const scene = compileBand({
    band,
    panels: [two.panels[0], { ...two.panels[1], position: [-0.5, 0, 2] }],
  })
  const snapshot = scene.emit({ band, unit, values: { w0: 10, w1: 0 } })
  for (const q of [wall, mirror, pixel(1, 1)]) near(snapshot.evaluate(scene.observe(q), 0).value, 0)
})
test('F03 two windows share emission across wall, pixel and mirror with an explicit error budget', (t) => {
  const scene = compileBand(two)
  const responses = [pixel(1, 1), wall, mirror, pixel(3, 1)].map(scene.observe)
  const metrics = []
  for (const w0 of [10, 0]) {
    const snapshot = scene.emit({ band, unit, values: { w0, w1: 10 - w0 } })
    const results = responses.map((r) => snapshot.evaluate(r, 0))
    assert.deepEqual(
      results.map((r) => r.method),
      ['group', 'group', 'full', 'full'],
    )
    near(results[0].value, 5)
    const a = 0.5 / Math.sqrt(1.25)
    near(results[1].value, 20 * a * Math.atan(a))
    near(results[2].value, w0)
    near(results[3].value, w0 ? 7.5 : 2.5)
    assert.equal(results[0].unit, unit)
    assert.equal(results[1].unit, 'W/m^2')
    const relaxed = snapshot.evaluate(responses[3], 2.5)
    assert.equal(relaxed.method, 'group')
    near(relaxed.value, 5)
    near(relaxed.bound, 2.5)
    near(Math.abs(relaxed.value - results[3].value), relaxed.bound)
    assert.equal(snapshot.evaluate(responses[3], 2.49).method, 'full')
    for (const [i, r] of responses.entries()) near(snapshot.evaluate(r).value, results[i].value)
    metrics.push({ w0, strict: results.map((r) => r.value), relaxed })
  }
  t.diagnostic(JSON.stringify(metrics))
})
test('F03 group work includes the bound calculation and falls back when visibility changes', (t) => {
  const layout = windows(64),
    scene = compileBand(layout)
  const values = Object.fromEntries(layout.panels.map((p, i) => [p.id, i % 2 ? 0 : 10]))
  const frame = scene.emit({ band, unit, values })
  const samples = layout.panels.map((p) => ({ direction: p.position, weight: 1 }))
  const query = { kind: 'pixel' as const, position: wall.position, samples }
  const pixelResponse = scene.observe(query)
  const full = frame.evaluate(pixelResponse),
    group = frame.evaluate(pixelResponse, 0)
  assert.equal(full.value, 5)
  assert.equal(group.value, full.value)
  assert.equal(full.terms + full.boundTerms, 64)
  assert.equal(group.terms + group.boundTerms, 1)
  const occluded = compileBand({
    ...layout,
    blockers: [{ minimum: [-0.99, -1, 2], maximum: [0, 1, 2] }],
  })
  const visible = occluded.observe(query)
  assert.throws(() => frame.evaluate(visible, 0))
  const changed = occluded.emit({ band, unit, values }).evaluate(visible, 0)
  assert.equal(changed.method, 'full')
  assert.equal(changed.value, 2.5)
  t.diagnostic(JSON.stringify({ full, group, changed }))
})
test('F01/F03 wrong units, unknown band, missing sources and duplicated geometry fail closed', () => {
  const scene = compileBand(two),
    values = { w0: 10, w1: 0 }
  assert.throws(() => scene.emit({ band, unit: 'lx' as typeof unit, values }))
  assert.throws(() => scene.emit({ band: 'infrared', unit, values }))
  assert.throws(() => scene.emit({ band, unit, values: { w0: 1, other: 0 } }))
  assert.throws(() => compileBand({ ...two, panels: [two.panels[0], two.panels[0]] }))
  assert.throws(() => scene.emit({ band, unit, values }).evaluate(scene.observe(wall), -1))
})

test('F03 all 256 on/off states respect multi-group bounds under uneven angular weights', (t) => {
  const layout = windows(8)
  layout.panels.forEach((p, i) => {
    p.group = i < 4 ? 'west' : 'east'
  })
  const scene = compileBand(layout)
  const response = scene.observe({
    kind: 'pixel',
    position: wall.position,
    samples: layout.panels.map((p, i) => ({ direction: p.position, weight: i + 1 })),
  })
  const metrics = []
  for (const tolerance of [0, 0.09, 0.12, 0.14, 0.17]) {
    let selected = 0,
      terms = 0,
      maxError = 0
    for (let mask = 0; mask < 256; mask++) {
      const values = Object.fromEntries(layout.panels.map((p, i) => [p.id, (mask >> i) & 1]))
      const snapshot = scene.emit({ band, unit, values })
      const full = snapshot.evaluate(response)
      const measured = snapshot.evaluate(response, tolerance)
      const expected = layout.panels.reduce((s, p, i) => s + values[p.id] * (i + 1), 0) / 36
      near(full.value, expected)
      const error = Math.abs(measured.value - expected)
      assert(error <= measured.bound + 1e-12 && measured.bound <= tolerance)
      if (measured.method === 'group') selected++
      terms += measured.terms + measured.boundTerms
      maxError = Math.max(maxError, error)
    }
    metrics.push({ tolerance, selected, terms, maxError })
  }
  assert.equal(metrics[0].selected, 4)
  assert.equal(metrics.at(-1)?.selected, 256)
  t.diagnostic(JSON.stringify(metrics))
})

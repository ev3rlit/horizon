// Analytical controls for the existing catalog. Reuse only the declared index samples, never
// the engine's Fresnel evaluator, ray intersections, branch queue or spectral interpolation.
// A re-computation checks the equations for these geometries, not the provenance of a specimen.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { scatterSheet, waxSheet } from '../../../../../examples/rendering/materials/subsurface'
import {
  compileMaterialTransfer,
  type MaterialLightPath,
  type MaterialScatterSite,
} from '@everlight/rendering/material'
import { openCatalogEntry } from '../../../../../examples/rendering/materials/catalog'
import { optics } from '../../../../../examples/rendering/materials/catalog/spectra'

const bands = Array.from({ length: 23 }, (_, i) => 430 + 10 * i)
const degrees = Math.PI / 180
const angles = [0, 15, 30, 45, 60, 75]
const square = (v: number) => v * v
const run = (id: string, state: string) =>
  compileMaterialTransfer(openCatalogEntry(id, state).catalog!.optics!)
function index(key: keyof typeof optics, w: number) {
  const table: readonly (readonly number[])[] = optics[key].points
  const i = table.findIndex((row) => row[0] >= w)
  assert.ok(i >= 0)
  if (!i) return [table[0][1], table[0][2]]
  const a = table[i - 1],
    b = table[i]
  return [1, 2].map((k) => ((b[0] - w) * a[k] + (w - a[0]) * b[k]) / (b[0] - a[0]))
}
function rgb([r, g, b]: number[], w: number) {
  return w <= 550 ? ((550 - w) * b + (w - 430) * g) / 120 : ((650 - w) * g + (w - 550) * r) / 100
}
const ray = (theta: number, x = 0, z = 0) => ({
  originM: [x - (1 - z) * Math.tan(theta), 0, 1] as const,
  direction: [Math.sin(theta), 0, -Math.cos(theta)] as const,
  wavelengthsNm: bands,
  incident: [1, 1, 1] as const,
})
type Result = {
  target: string
  metric: string
  n: number
  p95: number
  max: number
  limit: number
  worst: string
  failed: number
}
const observations = new Map<string, { value: number; at: string; limit: number }[]>()
function check(target: string, metric: string, at: string, value: number, limit = 1e-10) {
  assert.ok(Number.isFinite(value) && value >= 0, [target, metric, at, value].join(' '))
  const key = target + ' ' + metric
  if (!observations.has(key)) observations.set(key, [])
  observations.get(key)!.push({ value, at, limit })
}
const directionError = (v: readonly number[], theta: number) =>
  (2 * Math.asin(Math.min(1, Math.hypot(v[0] - Math.sin(theta), v[1], v[2] + Math.cos(theta)) / 2))) /
  degrees
// Same initial interface can be observed under an anisotropic finish. Compare its
// event, not the final integrated BRDF. Real-variable oblique conductor equation.
for (const [id, state, key] of [
  ['gold', 'mirror', 'Au'],
  ['silver', 'polished', 'Ag'],
  ['copper', 'raw', 'Cu'],
  ['brass', 'satin', 'brass'],
  ['titanium', 'bare', 'Ti'],
] as const) {
  const solve = run(id, state)
  for (const angle of angles) {
    const t = angle * degrees,
      c = Math.cos(t),
      s2 = square(Math.sin(t))
    for (const p of solve(ray(t))) {
      const [n, k] = index(key, p.wavelengthNm)
      const v = n * n - k * k - s2,
        length = Math.sqrt(v * v + 4 * n * n * k * k)
      const a2 = 2 * c * Math.sqrt((length + v) / 2)
      const s = length + c * c,
        q = c * c * length + s2 * s2
      const rs = (s - a2) / (s + a2),
        rp = (rs * (q - a2 * s2)) / (q + a2 * s2)
      assert.equal(p.events.length, 1)
      assert.equal(p.transmitted, 0)
      check(
        id + '~' + state,
        'interface',
        angle + '°/' + p.wavelengthNm,
        Math.abs(p.events[0].reflection - (rs + rp) / 2),
      )
    }
  }
}
// Normal-incidence single-layer characteristic matrix, R = 1 - power into substrate.
// The water index is real at the surface. Its attenuation takes place in the volume.
for (const [id, state, key, f, d] of [
  ['titanium', 'anodized', 'Ti', 2.24, 68],
  ['titanium', 'thick', 'Ti', 2.24, 112],
  ['oil_layer', 'slick', 'Water', 1.475, 225],
  ['oil_layer', 'thin', 'Water', 1.475, 90],
  ['oil_layer', 'bare', 'Water', 1.475, 0],
] as const) {
  for (const p of run(id, state)(ray(0))) {
    const w = p.wavelengthNm,
      [n, loss] = index(key, w),
      k = key === 'Ti' ? loss : 0
    const delta = (2 * Math.PI * f * d) / w,
      c = Math.cos(delta),
      s = Math.sin(delta)
    const ref = 1 - (4 * n) / (square((1 + n) * c + (k * s) / f) + square(k * c - (f + n / f) * s))
    check(id + '~' + state, 'film', String(w), Math.abs(ref - p.events[0].reflection))
  }
}
function loss(
  target: string,
  at: string,
  p: MaterialLightPath,
  ref: number,
  trans: number,
  fraction = 0,
) {
  const energy = 1 - ref - trans
  const error = Math.max(
    Math.abs(p.reflected - ref),
    Math.abs(p.transmitted - trans),
    Math.abs(p.absorbed - energy * (1 - fraction)),
    Math.abs(p.scattered - energy * fraction),
  )
  // A cut branch may carry any of these outcomes. Inspect both the actual
  // discrepancy and the part that cannot be explained by the unresolved budget.
  check(target, 'energy', at, error, 0.03)
  check(target, 'residual', at, p.remaining, 0.005)
  check(target, 'unexplained', at, Math.max(0, error - p.remaining), 1e-10)
}
// Infinite series of incoherent internal returns. s and p are averaged at
// each interface, as required by the unpolarized transport declaration.
const thickness = new Map<string, number>()
for (const [id, state, d, scatter] of [
  ['pane', 'clear', 0.004, 0],
  ['tinted_glass', 'thin', 0.003, 0],
  ['tinted_glass', 'thick', 0.01, 0],
  ['water_layer', 'wet', 0.001, 0],
  ['water_layer', 'draining', 0.00015, 0],
  ['turbid_water', 'clear', 0.5, 0],
  ['turbid_water', 'silt', 0.5, 3.2],
  ['turbid_water', 'opaqueSilt', 0.5, 12],
  ['turbid_water', 'deep', 1.4, 3.2],
] as const) {
  const solve = run(id, state),
    target = id + '~' + state
  for (const angle of angles) {
    const t = angle * degrees
    for (const p of solve(ray(t))) {
      const w = p.wavelengthNm,
        at = angle + '°/' + w
      const [n, k] = id === 'tinted_glass' ? [1.515, 0] : index(id === 'pane' ? 'Crown' : 'Water', w)
      const alpha = id === 'tinted_glass' ? rgb([102, 29, 61], w) : (4e9 * Math.PI * k) / w
      const a = Math.cos(t),
        b = Math.sqrt(1 - square(Math.sin(t) / n))
      const r = (square((a - n * b) / (a + n * b)) + square((n * a - b) / (n * a + b))) / 2
      const e = Math.exp((-(alpha + scatter) * d) / b)
      const trans = (square(1 - r) * e) / (1 - square(r * e)),
        ref = r + r * e * trans
      loss(target, at, p, ref, trans, scatter / (scatter + alpha || 1))
      const direct = p.exits
        .filter((exit) => exit.direction[2] < 0)
        .sort((x, y) => y.weight - x.weight)[0]
      const primary = square(1 - r) * e
      check(target, 'direct', at, Math.abs((direct?.weight ?? 0) - primary), 1e-8)
      if (direct) {
        const x = -(d / 2) * Math.tan(t) + (d * Math.sin(t)) / (n * b)
        const dx = Math.hypot(direct.atM[0] - x, direct.atM[1], direct.atM[2] + d / 2)
        check(target, 'exitM', at, dx)
        check(target, 'degrees', at, directionError(direct.direction, t))
      }
      const key = id + '/' + at
      if (state === 'thin' || state === 'silt') thickness.set(key, primary)
      if (state === 'thick' || state === 'deep' || state === 'opaqueSilt')
        assert.ok((direct?.weight ?? 0) < thickness.get(key)!)
    }
  }
}
// Concentric shells along a diameter reduce to a symmetric stack. Sum from the
// farthest interface toward the eye. A level below the central ray leaves air.
for (const [id, state, ri, filled] of [
  ['bottle', 'empty', 0.038, false],
  ['bottle', 'thick', 0.033, false],
  ['bottle', 'filled', 0.038, true],
  ['liquid_in_glass', 'filled', 0.038, true],
  ['liquid_in_glass', 'low', 0.038, false],
  ['liquid_in_glass', 'empty', 0.038, false],
] as const) {
  const target = id + '~' + state
  for (const p of run(id, state)(ray(0))) {
    const w = p.wavelengthNm,
      cavity = filled ? 'liquid' : 'cavity'
    assert.deepEqual(
      p.events.slice(0, 4).map((e) => [e.from, e.to]),
      [
        ['outside', 'shell'],
        ['shell', cavity],
        [cavity, 'shell'],
        ['shell', 'outside'],
      ],
    )
    const wall = Math.exp(-rgb([1.2, 0.6, 0.9], w) * (0.041 - ri))
    const core = filled ? Math.exp(-rgb([2.6, 14, 34], w) * 2 * ri) : 1
    const n = [1, 1.52, filled ? 1.37 : 1, 1.52, 1],
      attenuation = [wall, core, wall, 1]
    let r = 0,
      t = 1
    for (let i = 3; i >= 0; i--) {
      const F = square((n[i] - n[i + 1]) / (n[i] + n[i + 1])),
        e = attenuation[i]
      const returning = e * e * r
      t = (t * e * (1 - F)) / (1 - F * returning)
      r = F + (square(1 - F) * returning) / (1 - F * returning)
    }
    loss(target, String(w), p, r, t)
  }
}
// Two air-spaced plane-parallel sheets. Trace only the principal transmitted
// ray by displacement along the two plane tangents, in the 2D meridian.
const crossed = run('pane', 'crossed')
for (const angle of [-60, -45, -15, 0, 15, 30, 45, 60]) {
  const t = angle * degrees
  for (const p of crossed(ray(t))) {
    let x = -Math.tan(t),
      z = 1
    const w = p.wavelengthNm,
      at = angle + '°/' + w,
      n = index('Crown', w)[0]
    for (const [center, tilt] of [
      [0.01, 0],
      [-0.01, Math.atan(0.3)],
    ]) {
      const a = Math.sin(tilt),
        b = Math.cos(tilt)
      const h = (a * x + b * (z - center) - 0.002) / Math.cos(t + tilt)
      const u = 0.004 * Math.tan(Math.asin(Math.sin(t + tilt) / n))
      x += h * Math.sin(t) + u * b - 0.004 * a
      z -= h * Math.cos(t) + u * a + 0.004 * b
    }
    // Only the straight-through branch crosses all four boundaries without
    // a mirror event. Looking at the most energetic exit can pick a ghost.
    const v = p.exits.find(
      (exit) => exit.direction[2] < 0 && Math.abs(exit.direction[0] - Math.sin(t)) < 1e-10,
    )
    assert.ok(v, at)
    check('pane~crossed', 'exitM', at, Math.hypot(v.atM[0] - x, v.atM[1], v.atM[2] - z))
    check('pane~crossed', 'degrees', at, directionError(v.direction, t))
  }
}
// A ray enters through the table, meeting one unambiguous right-hand pavilion facet.
// For the cut center-plane this is a triangle problem, needing no mesh traversal.
const gem = []
for (const [state, height] of [
  ['brilliant', 0.011],
  ['shallow', 0.006],
  ['fixedIndex', 0.011],
] as const) {
  const target = 'cut_gem~' + state,
    solve = run('cut_gem', state)
  let tir = 0,
    transmit = 0,
    near = Infinity,
    spread = 0
  const beta = Math.atan(height / 0.012)
  for (const angle of angles) {
    const t = angle * degrees,
      entered = []
    for (const p of solve(ray(t, 0.002, 0.004))) {
      const w = p.wavelengthNm,
        at = angle + '°/' + w,
        n = state === 'fixedIndex' ? 2.42 : index('Diamond', w)[0]
      const a = Math.asin(Math.sin(t) / n)
      const interior =
        (0.012 - 0.002 + (0.004 * 0.012) / height) / (Math.sin(a) + (Math.cos(a) * 0.012) / height)
      const hit = p.events[1]
      assert.ok(p.events[0].transmitted)
      const q = p.events[0].transmitted
      entered.push(Math.atan2(q[0], -q[2]) / degrees)
      check(target, 'entryDegrees', at, directionError(q, a))
      check(target, 'segmentM', at, Math.abs(hit.distanceM - interior))
      const d = n * Math.sin(a - beta)
      near = Math.min(near, Math.abs(Math.abs(a - beta) - Math.asin(1 / n)) / degrees)
      assert.equal(hit.totalInternal, Math.abs(d) > 1, at)
      if (hit.totalInternal) {
        assert.equal(hit.transmitted, null)
        tir++
      } else {
        assert.ok(hit.transmitted)
        check(target, 'exitDegrees', at, directionError(hit.transmitted, beta + Math.asin(d)))
        transmit++
      }
    }
    spread = Math.max(spread, Math.max(...entered) - Math.min(...entered))
  }
  if (state === 'fixedIndex') assert.equal(spread, 0)
  else assert.ok(spread > 0)
  // Bracket the first critical transition; the exact equality is excluded.
  let thresholdCrossings = 0
  for (const w of bands) {
    const n = state === 'fixedIndex' ? 2.42 : index('Diamond', w)[0]
    const threshold = Math.asin(n * Math.sin(beta - Math.asin(1 / n)))
    assert.ok(threshold > 0 && threshold < Math.PI / 2)
    for (const sign of [-1, 1]) {
      const input = ray(threshold + sign * 1e-5 * degrees, 0.002, 0.004)
      const [p] = solve({ ...input, wavelengthsNm: [w] })
      assert.equal(p.events[1].totalInternal, sign < 0)
      thresholdCrossings++
    }
  }
  gem.push({
    state,
    tir,
    transmit,
    minCriticalDistanceDegrees: near,
    maxEntrySpreadDegrees: spread,
    thresholdCrossings,
  })
}
// Compare the normalized planar scattering kernel to its area integral, with
// independent, coincident and hidden receivers deliberately close to the source.
// This tests the approximation itself, not a measured tissue scattering profile.
const examples = [
  ...['balanced', 'dark', 'fair', 'wet', 'dry', 'edge'].map(
    (state) => ['skin~' + state, openCatalogEntry('skin', state).catalog!.optics!] as const,
  ),
  ['silicone~sealed', openCatalogEntry('silicone', 'sealed').catalog!.optics!] as const,
  ['wax~sheet', waxSheet(0.002)] as const,
]
const shells = 256,
  step = 8 / shells
const cumulative = (x: number) => 1 - (1 + x) * Math.exp(-x)
for (const [target, spec] of examples) {
  const layer = spec.layers.find((layer) => layer.kind === 'subsurface')
  assert.ok(layer?.kind === 'subsurface')
  const { radiusM: r, thicknessM: d } = layer
  const base: MaterialScatterSite = {
    island: 'lit',
    areaM2: Math.PI * square((r * step) / 2),
    normal: [0, 0, 1],
    positionM: [0, 0, 0],
    incoming: 1,
  }
  const rings = [base]
  for (let i = 1; i <= shells; i++) {
    const lo = (i - 0.5) * step,
      hi = Math.min(8, (i + 0.5) * step)
    rings.push({
      ...base,
      areaM2: Math.PI * r * r * (hi * hi - lo * lo),
      positionM: [i * step * r, 0, 0],
      incoming: 0,
    })
  }
  const back: MaterialScatterSite = { ...base, incoming: 0, normal: [0, 0, -1], positionM: [0, 0, -d] }
  const sites = [
    ...rings,
    back,
    { ...base, island: 'other', incoming: 0 },
    { ...back, visible: false },
    { ...back, island: 'other' },
  ]
  for (const through of [0, 1])
    for (const c of scatterSheet(spec, sites, through)) {
      const f = c.diffusion,
        total = f.reduce((a, b) => a + b, 0),
        at = through + '/' + c.wavelengthNm
      assert.ok(total > 0)
      check(
        target,
        'unlit',
        at,
        f.slice(rings.length + 1).reduce((a, b) => a + b, 0),
        0.001,
      )
      check(
        target,
        'total',
        at,
        Math.abs(1 - total - c.reflection[0] - c.absorption[0] - c.transmission[0]),
      )
      check(target, 'opposite', at, Math.abs(f[rings.length] / f[0] - through * Math.exp(-d / r)))
      if (through) continue
      let sum = 0
      for (let i = 0; i <= shells; i++) {
        sum += f[i]
        check(
          target,
          'radial',
          at + '/' + i,
          Math.abs(sum / total - cumulative(Math.min(8, (i + 0.5) * step)) / cumulative(8)),
          0.05,
        )
      }
    }
}
const results: Result[] = []
for (const [key, list] of observations) {
  const [target, metric] = key.split(' ')
  list.sort((a, b) => a.value - b.value)
  const { at: worst, value: max, limit } = list.at(-1)!
  const failed = list.filter((e) => e.value > e.limit).length
  results.push({
    target,
    metric,
    n: list.length,
    p95: list[Math.ceil(0.95 * list.length) - 1].value,
    max,
    limit,
    worst,
    failed,
  })
}
const summary = {
  wavelengthsNm: bands,
  angles,
  crossedAngles: [-60, -45, -15, 0, 15, 30, 45, 60],
  targets: new Set(results.map((r) => r.target)).size,
  observations: results.reduce((n, r) => n + r.n, 0),
  failed: results.reduce((n, r) => n + r.failed, 0),
  gem,
  results,
}
const out = new URL('optical-controls.json', import.meta.url)
const bytes = JSON.stringify(summary, null, 2) + '\n'
if (process.argv[2] === 'collect') writeFileSync(out, bytes)
else if (process.argv[2] === 'verify') assert.equal(bytes, readFileSync(out, 'utf8'))
console.log(JSON.stringify({ ...summary, results: results.filter((r) => r.failed) }))

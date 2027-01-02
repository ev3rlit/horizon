/**
 * R01 CPU allocation experiment. One receiver line, direct light only.
 * Equal numbers of first-hit evaluations compare a uniform probe lattice
 * (DDGI-like spatial allocation) with two disjoint distance bands (cascaded
 * allocation). No SH, moment visibility, iterative bounce or temporal reuse.
 * These experiments do not replace the renderer's GI provider.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Vec3 } from '@everlight/rendering/host'
import * as radiance from '@everlight/rendering/radiance'
import { cosineHemisphere } from '../../src/offline/transport/scatter'

const normal: Vec3 = [0, 0, 1]
const point = (x: number): Vec3 => [x, 0, 0]
const face = { direction: [0, 0, -1], right: [1, 0, 0], range: 50 } as const
// No panel overlap in projection for any receiver in [-2,2]. A 1 cm wall
// across the samples masks both panels near the centre of the line.
const lamps = radiance.emit([
  { ...face, id: 'near', position: [-1.8, 0, 2], width: 1, height: 1.3, luminance: [12, 4, 1] },
  { ...face, id: 'far', position: [2.7, 0, 7.5], width: 1.6, height: 1.6, luminance: [1, 8, 42] },
])
const wall = [{ minimum: [-0.45, -4, 0.35], maximum: [0.45, 4, 0.36] }] as const
const receivers = Array.from({ length: 65 }, (_, i) => -2 + i / 16)
const oracle = (geometry: readonly radiance.Blocker[]) =>
  receivers.map((x) => radiance.illuminance({ position: point(x), normal }, lamps, geometry).rgb)

type Band = Readonly<{ sites: number; directions: number; from: number; to: number }>
const allocations = {
  spatial: [{ sites: 16, directions: 512, from: 0, to: Infinity }],
  cascaded: [
    { sites: 32, directions: 128, from: 0, to: 4.5 },
    { sites: 4, directions: 1024, from: 4.5, to: Infinity },
  ],
} as const

function directions(n: number) {
  // Centre both coordinates of the base-2 Hammersley set in their strata.
  assert(Number.isInteger(Math.log2(n)))
  return Array.from({ length: n }, (_, i) => {
    let j = i,
      reverse = 0
    for (let bit = 1; bit < n; bit *= 2) {
      reverse = 2 * reverse + (j & 1)
      j >>>= 1
    }
    return cosineHemisphere(normal, (i + 0.5) / n, (reverse + 0.5) / n)
  })
}

function measure(bands: readonly Band[], geometry: readonly radiance.Blocker[]) {
  let visits = 0
  const lookup = bands.map((band) => {
    const rays = directions(band.directions)
    const samples = Array.from({ length: band.sites }, (_, i) => {
      const p = point((4 * i) / (band.sites - 1) - 2)
      const lux: [number, number, number] = [0, 0, 0]
      for (const d of rays) {
        const hit = radiance.incident(p, d, lamps, geometry)
        visits++
        if (hit.distance === undefined || hit.distance < band.from || hit.distance >= band.to) continue
        // The cosine-weighted PDF cancels cos(theta); each sample carries pi/N.
        for (let k = 0; k < 3; k++) lux[k] += (hit.rgb[k] * Math.PI) / rays.length
      }
      return lux
    })
    return (x: number) => {
      const u = ((x + 2) * (band.sites - 1)) / 4
      const i = Math.min(Math.floor(u), band.sites - 2),
        w = u - i
      return radiance.blend(
        [
          { share: 1 - w, lux: samples[i] },
          { share: w, lux: samples[i + 1] },
        ],
        radiance.black,
      ).lux
    }
  })
  const data = receivers.map((x) => {
    const rgb: [number, number, number] = [0, 0, 0]
    for (const band of lookup) {
      const v = band(x)
      for (let k = 0; k < 3; k++) rgb[k] += v[k]
    }
    return rgb
  })
  return { visits, data }
}

function compare(ref: readonly Vec3[], estimated: readonly Vec3[], open: readonly Vec3[]) {
  let mass = 0,
    loss = 0,
    maxLux = 0,
    closed = 0,
    leaked = 0,
    baseline = 0
  ref.forEach((rgb, i) => {
    const masked = rgb.every((v) => v === 0)
    if (masked) closed++
    for (let k = 0; k < 3; k++) {
      const e = Math.abs(rgb[k] - estimated[i][k])
      mass += rgb[k]
      loss += e
      maxLux = Math.max(maxLux, e)
      if (masked) {
        leaked += estimated[i][k]
        baseline += open[i][k]
      }
    }
  })
  return { relativeL1: loss / mass, maxLux, closed, leak: closed ? leaked / baseline : 0 }
}

test('R01: fixed CPU probe allocations under the same 8192-direction budget, with and without a thin occluder', (t) => {
  const open = oracle([]),
    masked = oracle(wall)
  assert(open.every((v) => v.every((x) => x > 0)))
  assert(masked.some((v) => v.every((x) => x === 0)))
  assert(masked.some((v, i) => v.some((x, k) => x > 0 && x < open[i][k])))
  for (const [method, bands] of Object.entries(allocations)) {
    const a = measure(bands, []),
      b = measure(bands, wall)
    assert.equal(a.visits, 8192)
    assert.equal(b.visits, a.visits)
    const clear = compare(open, a.data, open),
      shadow = compare(masked, b.data, open)
    assert.equal(clear.closed, 0)
    assert(shadow.closed > 0)
    assert(Number.isFinite(shadow.maxLux))
    assert(shadow.relativeL1 > 0 && shadow.relativeL1 < 1)
    const accepted = clear.relativeL1 <= 0.05 && shadow.relativeL1 <= 0.05 && shadow.leak <= 0.01
    t.diagnostic(JSON.stringify({ method, visits: a.visits, clear, shadow, accepted }))
    assert(!accepted, 'A candidate that meets the thresholds requires a fresh review')
  }
})

// Compare the same physical locations before and after a page shift and a change of footprint.
// The fixed probe lies at the center of the first recorded high-zoom window.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import {
  bakeMaterial,
  materialDetailWindow,
  materialMip,
  type MaterialTile,
} from '@everlight/rendering/material'
import { mapsFromTile, type SphereMaps } from '../../../../../examples/rendering/materials/sphere/bake'
import { specimen } from '../../../../../examples/rendering/materials/sphere/specimen'
import { roster } from './large-report.mjs'
import { hash, read } from './reference.mjs'
const url = (name: string) => new URL(name, import.meta.url)
const first = read(url('refinement-webgpu.json')).first
assert.equal(first, read(url('refinement-webgl2.json')).first)
const [x0, y0] = first.split(',').map(Number)
const x = x0 + 248,
  y = y0 + 248
const fixed = (v: number) => +v.toPrecision(7)
const bytes = ['color', 'normal', 'orm'] as const
function height(maps: SphereMaps, i: number) {
  const [low, high] = maps.rangeM
  return low + (high - low) * (maps.height[i] / 255)
}
type Job = ReturnType<typeof roster>[number]
function setup(row: Job) {
  const { original, span, plan } = specimen(row.id, row.variant)
  assert.equal(hash(JSON.stringify(original)), row.key)
  assert.ok(plan && span > 0)
  const extentM = [span, span] as const
  const sample = (size: number, side: number, x: number, y: number, samples: 1 | 4 = 4) =>
    bakeMaterial(plan.surface, {
      width: size,
      height: size,
      samples,
      region: { x, y, width: side, height: side },
      extentM,
    })
  return { sample, span, extentM }
}
function overlap(a: MaterialTile, b: MaterialTile, extentM: readonly [number, number], row: Job) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    side = a.width
  assert.deepEqual([a.height, b.width, b.height], [side, side, side])
  assert.ok(dx >= 0 && dy >= 0 && dx < side && dy < side)
  const core: number[] = [],
    all: number[] = []
  const margin = side * 0.1
  const high = mapsFromTile(a, extentM),
    shift = mapsFromTile(b, extentM)
  let highError = 0
  for (let j = 0; j < side - dy; j++)
    for (let i = 0; i < side - dx; i++) {
      const u = 4 * ((j + dy) * side + i + dx),
        v = 4 * (j * side + i)
      for (let plane = 0; plane < 4; plane++)
        for (let k = 0; k < 4; k++)
          assert.equal(a.planes[plane][u + k], b.planes[plane][v + k], row.name)
      for (const key of bytes)
        for (let k = 0; k < 4; k++) assert.equal(high[key][u + k], shift[key][v + k], row.name)
      const d = Math.abs(height(high, u) - height(shift, v))
      const bound = (high.rangeM[1] - high.rangeM[0] + (shift.rangeM[1] - shift.rangeM[0])) / 510
      assert.ok(d <= bound + 1e-12, row.name)
      highError = Math.max(d, highError)
      all.push(d)
      if (Math.min(i + 0.5, j + 0.5, side - dx - i - 0.5, side - dy - j - 0.5) >= margin) core.push(d)
    }
  return { high, highError, shift, all, core }
}
function pages(row: Job) {
  const { sample, span, extentM } = setup(row)
  function capture(x: number) {
    const w = materialDetailWindow({
      center: [(x + 256) / 8192, (y0 + 256) / 8192],
      pixelsPerTile: [8192, 8192],
      base: 2048,
    })!
    assert.deepEqual(w, { resolution: 8192, region: { x, y: y0, width: 512, height: 512 } })
    return sample(w.resolution, w.region.width, w.region.x, w.region.y)
  }
  const a = capture(x0),
    b = capture(x0 + 256)
  const { high, shift, all, core } = overlap(a, b, extentM, row)
  const stats = (values: number[]) => {
    values.sort((x, y) => x - y)
    return {
      n: values.length,
      medianM: values[Math.ceil(0.5 * values.length) - 1],
      p95M: values[Math.ceil(0.95 * values.length) - 1],
      maxM: values.at(-1),
    }
  }
  return {
    name: row.name,
    key: row.key,
    spanM: span,
    x: x0,
    y: y0,
    offset: 256,
    side: 512,
    resolution: 8192,
    samples: 4,
    rangeM: [high.rangeM, shift.rangeM],
    source: [a, b].map((t) => t.planes.map((p) => hash(p))),
    all: stats(all),
    core: stats(core),
  }
}
function check(row: Job) {
  const { sample, span, extentM } = setup(row)
  const a = sample(8192, 16, x, y)
  const b = sample(8192, 16, x + 8, y + 8)
  const { high, highError } = overlap(a, b, extentM, row)
  // Four subcells in one pass versus one center per cell on a 2x finer grid. Only
  // intermediate f32 rounding may differ. Include a one-texel interpolation margin.
  let maxMip = 0
  function compareMip(coarse: MaterialTile, fine: MaterialTile) {
    const alternate = materialMip(fine)
    assert.deepEqual(
      [coarse.x, coarse.y, coarse.width, coarse.height],
      [alternate.x, alternate.y, alternate.width, alternate.height],
    )
    for (let k = 0; k < 4; k++)
      for (let j = 0; j < coarse.planes[k].length; j++) {
        const u = coarse.planes[k][j],
          v = alternate.planes[k][j]
        const delta = Math.abs(u - v) / Math.max(1, Math.abs(u), Math.abs(v))
        assert.ok(Number.isFinite(delta))
        maxMip = Math.max(maxMip, delta)
      }
  }
  const compare = (scale: 2 | 4) => {
    const side = 16 / scale + 2,
      src = sample(8192 / scale, side, x / scale - 1, y / scale - 1)
    compareMip(src, sample(16384 / scale, side * 2, 2 * src.x, 2 * src.y, 1))
    const base = mapsFromTile(src, extentM)
    let peak = 0,
      pixels = 0
    for (let j = 0; j < 16; j++)
      for (let i = 0; i < 16; i++) {
        const u = (i + 0.5) / scale + 0.5,
          v = (j + 0.5) / scale + 0.5
        const U = Math.floor(u),
          V = Math.floor(v),
          s = u - U,
          t = v - V
        const q = 4 * (V * side + U),
          p = 4 * (j * 16 + i)
        let d = 0
        for (const name of bytes) {
          const source = base[name]
          for (let k = 0; k < (name === 'color' ? 4 : 3); k++) {
            const top = source[q + k] * (1 - s) + source[q + 4 + k] * s
            const low = source[q + 4 * side + k] * (1 - s) + source[q + 4 * side + 4 + k] * s
            d = Math.max(d, Math.abs(high[name][p + k] - (top * (1 - t) + low * t)))
          }
        }
        if (d > 2) pixels++
        peak = Math.max(peak, d)
      }
    return { pixels, peak }
  }
  const low = compare(4),
    medium = compare(2)
  return {
    name: row.name,
    spanM: fixed(span),
    maxMip: fixed(maxMip),
    rangeErrorM: fixed(highError),
    from2kPixels: low.pixels,
    from4kPixels: medium.pixels,
    from2kPeak: low.peak,
    from4kPeak: medium.peak,
  }
}
const cases = roster()
const mode = process.argv[2]
if (mode === 'pages') {
  const names = [
    'concrete_wall_009',
    'rocky_terrain_03',
    'bark_willow_02',
    'moon_track_02',
    'concrete_debris',
    'aerial_rocks_02',
    'brick_wall_11',
  ]
  for (const name of names) console.log(JSON.stringify(pages(cases.find((c) => c.name === name)!)))
  process.exitCode = 0
} else {
  assert.ok(['collect', 'verify', 'probe'].includes(mode))
  const rows = (mode === 'probe' ? cases.filter((_, i) => i % 64 === 0) : cases).map((row, i) => {
    const result = check(row)
    if (i % 100 === 99) console.log(i + 1, row.name)
    return result
  })
  const summary = {
    x,
    y,
    size: 16,
    overlap: 8,
    shiftedPixels: rows.length * 64,
    keys: rows.length,
    compared: rows.length * 256,
    maxMip: Math.max(...rows.map((r) => r.maxMip)),
    maxHeightErrorM: Math.max(...rows.map((r) => r.rangeErrorM)),
    vs2k: {
      any: rows.filter((r) => r.from2kPixels).length,
      pixels: rows.reduce((s, r) => s + r.from2kPixels, 0),
    },
    vs4k: {
      any: rows.filter((r) => r.from4kPixels).length,
      pixels: rows.reduce((s, r) => s + r.from4kPixels, 0),
    },
  }
  const table =
    [Object.keys(rows[0]), ...rows.map((row) => Object.values(row))]
      .map((r) => r.join('\t'))
      .join('\n') + '\n'
  const data = JSON.stringify({ ...summary, sha256: hash(table) }, null, 2) + '\n'
  console.log(summary)
  for (const [name, content] of [
    ['windows.tsv', table],
    ['windows.json', data],
  ]) {
    if (mode === 'verify') assert.equal(readFileSync(url(name), 'utf8'), content, name)
    if (mode === 'collect') writeFileSync(url(name), content)
  }
}

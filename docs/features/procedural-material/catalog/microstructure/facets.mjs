// Distinguish a painted run of several courses from the weaker random
// variation between individual blocks. The winning phase is discarded.
import assert from 'node:assert/strict'
import { fixed, distribution } from '../improvement/structure.mjs'
import { clamp } from './fit.mjs'
const mod = (v) => v - Math.floor(v)
const sum = (vs) => vs.reduce((a, b) => a + b, 0)
const mean = (vs) => sum(vs) / vs.length
const rgb = (cells) => [0, 1, 2].map((c) => fixed(mean(cells.map((a) => a.rgb[c]))))
const root = (v) => Math.sqrt(Math.max(0, v))
const rem = (v, n) => (v + n) % n
const luminosity = (color) => 0.2126 * color[0] + 0.7152 * color[1] + 0.0722 * color[2]

export function paintRuns(cells, count) {
  if (count < 4 || cells.length < count) return null
  const total = sum(cells.map((c) => c.y))
  const variance = sum(cells.map((c) => c.y ** 2)) - total ** 2 / cells.length
  if (variance < 1e-8) return null
  let best = null
  // Every complete cycle must be present at least twice. Row position may
  // explain the variance only when blocks in the same row also agree.
  for (let period = 2; period <= Math.min(12, count / 2); period++) {
    if (count % period !== 0) continue
    const light = Array(period).fill(0)
    const number = Array(period).fill(0)
    for (const c of cells) {
      light[c.row % period] += c.y
      number[c.row % period]++
    }
    for (let i = 0; i < period; i++) {
      let value = 0,
        n = 0
      for (let run = 1; run < period; run++) {
        const j = (i + run - 1) % period
        value += light[j]
        n += number[j]
        if (!n || n === cells.length) continue
        const contrast = value / n - (total - value) / (cells.length - n)
        if (contrast <= Math.max(0.022, (total / cells.length) * 0.23)) continue
        const explained = (contrast ** 2 * n * (1 - n / cells.length)) / variance
        if (explained < 0.78 || (best && explained < best.explained + 0.015)) continue
        best = { explained, period, run, i }
      }
    }
  }
  if (!best) return null
  const inRun = (c) => rem((c.row % best.period) - best.i, best.period) < best.run
  return {
    period: best.period,
    width: best.run,
    bright: rgb(cells.filter(inRun)),
    dark: rgb(cells.filter((c) => !inRun(c))),
    explained: fixed(clamp(best.explained)),
  }
}

export function faceStatistics(set, registration, axis) {
  const { vertical, along, across, count, offset, offsets, cross } = axis
  const { widthM, heightM } = registration.courses
  const length = set.extentM[vertical ? 1 : 0]
  const blocks = Math.abs(length / widthM - cross.cycles) < 0.01 && cross.cycles > 0 ? cross.cycles : 1
  const rows = Array.from({ length: count * blocks }, () => [0, 0, 0, 0, 0])
  // Work in the interior of each piece. The two dimensions are sampled in
  // the same physical frame even when the texture is vertically aligned.
  for (let i = 0; i < across; i++) {
    const v = mod(i / across - offset / count) * count
    const row = Math.floor(v)
    if (mod(v) < 0.19 || mod(v) > 0.81) continue
    for (let j = 0; j < along; j++) {
      const u = blocks === 1 ? 0.5 : mod(j / along - offsets[row] / blocks) * blocks
      if (mod(u) < 0.16 || mod(u) > 0.84) continue
      const sample = rows[row * blocks + Math.floor(u)]
      const p = 3 * (vertical ? j * across + i : i * along + j)
      const red = set.color[p],
        green = set.color[p + 1],
        blue = set.color[p + 2]
      sample[0] += red
      sample[1] += green
      sample[2] += blue
      sample[3] += (0.2126 * red + 0.7152 * green + 0.0722 * blue) ** 2
      sample[4]++
    }
  }
  const cells = rows.flatMap((a, i) => {
    if (!a[4]) return []
    const face = [0, 1, 2].map((k) => a[k] / a[4])
    const y = luminosity(face)
    return [{ y, rgb: face, row: Math.floor(i / blocks), variance: a[3] / a[4] - y * y }]
  })
  assert.ok(cells.length > 0 && heightM > 0)
  const sorted = cells.toSorted((a, b) => a.y - b.y)
  const side = Math.max(1, Math.floor(cells.length / 7))
  const average = rgb(cells)
  const center = luminosity(average)
  return {
    pieces: cells.length,
    low: rgb(sorted.slice(0, side)),
    average,
    high: rgb(sorted.slice(-side)),
    between: fixed(root(mean(cells.map((a) => (a.y - center) ** 2)))),
    within: fixed(root(mean(cells.map((a) => a.variance)))),
    paint: paintRuns(cells, count),
  }
}

// Compare broad changes in brightness and height, retaining only three
// conditional mean colours. This is independent of the fine residual bands.
export function regionStatistics(set) {
  if (!set.heightM) return null
  const brightness = [],
    heights = [],
    colors = [[], [], []]
  const block = Math.max(2, Math.round(Math.min(set.width, set.height) / 64))
  for (let y = 0; y + block <= set.height; y += block) {
    for (let x = 0; x + block <= set.width; x += block) {
      let h = 0,
        r = 0,
        g = 0,
        b = 0
      for (let row = y; row < y + block; row++) {
        const start = row * set.width + x
        for (let p = start; p < start + block; p++) {
          r += set.color[3 * p]
          g += set.color[3 * p + 1]
          b += set.color[3 * p + 2]
          h += set.heightM[p]
        }
      }
      const size = block * block
      heights.push(h / size)
      brightness.push(luminosity([r, g, b]) / size)
      colors[0].push(r / size)
      colors[1].push(g / size)
      colors[2].push(b / size)
    }
  }
  const hc = mean(heights),
    yc = mean(brightness)
  const dh = heights.map((v) => v - hc),
    dy = brightness.map((v) => v - yc)
  const variance = (xs) => mean(xs.map((x) => x * x))
  const stdH = root(variance(dh)),
    stdY = root(variance(dy))
  const correlation = stdH * stdY > 1e-12 ? mean(dh.map((v, i) => v * dy[i])) / (stdH * stdY) : 0
  const ranked = heights.map((h, i) => ({ h, rgb: colors.map((a) => a[i]) })).sort((a, b) => a.h - b.h)
  const k = Math.floor(0.15 * ranked.length)
  assert.ok(k >= 1)
  return {
    correlation: fixed(correlation),
    stdY: fixed(stdY),
    stdH: fixed(stdH),
    low: rgb(ranked.slice(0, k)),
    average: rgb(ranked),
    high: rgb(ranked.slice(-k)),
    heights: distribution(heights, [0.05, 0.2, 0.5, 0.95]),
  }
}

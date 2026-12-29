// Estimate repetition in physical units. No phase, edge position or profile
// is carried into the installed catalog. The row phase is used locally to
// distinguish continuous seams from staggered headers.
import assert from 'node:assert/strict'
import { fixed } from '../improvement/structure.mjs'
const tau = 2 * Math.PI
const sum = (a) => a.reduce((s, x) => s + x, 0)
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
const unit = (x) => x - Math.floor(x)
const phase = (x, y) => unit(Math.atan2(y, x) / tau)
const strength = (x, y) => Math.hypot(x, y)

function trig(n) {
  return {
    n,
    cos: Float64Array.from({ length: n }, (_, i) => Math.cos((tau * i) / n)),
    sin: Float64Array.from({ length: n }, (_, i) => Math.sin((tau * i) / n)),
  }
}
function projection(line, k, { n, cos, sin }) {
  let x = 0,
    y = 0,
    p = 0
  for (let i = 0; i < n; i++) {
    x += line[i] * cos[p]
    y += line[i] * sin[p]
    p += k
    if (p >= n) p -= n
  }
  return [x, y]
}
function peak(values, min = 2) {
  const n = values.length
  let best = 0,
    index = 0
  const amplitude = (k) => values[k] ?? 0
  for (let k = min; k <= Math.floor((n - 1) / 3); k++) {
    if (amplitude(k) < 0.008) continue
    const comb =
      amplitude(k) +
      0.59 * amplitude(2 * k) +
      0.38 * amplitude(3 * k) +
      0.22 * amplitude(4 * k) +
      0.16 * amplitude(5 * k)
    if (comb > best) {
      best = comb
      index = k
    }
  }
  const rest = values.slice(2).filter((v, i) => index === 0 || (i + 2) % index !== 0)
  const noise = sum(rest) / Math.max(1, rest.length)
  return {
    cycles: index,
    fundamental: fixed(amplitude(index)),
    score: fixed(best),
    contrast: fixed(best / Math.max(noise, 0.01)),
  }
}
export function periodicProfile(input) {
  const n = input.length,
    basis = trig(n),
    total = sum(input)
  const response = Array(Math.floor(n / 2) + 1).fill(0)
  for (let k = 1; k < response.length; k++)
    response[k] = strength(...projection(input, k, basis)) / Math.max(1e-12, total)
  const best = peak(response)
  return { ...best, offset: phase(...projection(input, best.cycles, basis)) }
}
function crossed(strips, length) {
  const basis = trig(length)
  const response = Array(Math.floor(length / 2) + 1).fill(0)
  const total = sum(strips.map((v) => sum(v)))
  for (let k = 1; k < response.length; k++) {
    for (const s of strips) response[k] += strength(...projection(s, k, basis)) / Math.max(total, 1e-12)
  }
  const { cycles, ...rest } = peak(response)
  const turns = strips.map((s) => projection(s, cycles, basis))
  let c = 0,
    s = 0,
    weight = 0
  for (let i = 0; i < turns.length - 1; i++) {
    const [x, y] = turns[i],
      [u, v] = turns[i + 1]
    const d = Math.hypot(x, y) * Math.hypot(u, v)
    if (!d) continue
    c += x * u + y * v
    s += x * v - y * u
    weight += d
  }
  const coherence = weight ? strength(c, s) / weight : 0
  const stagger = coherence < 0.38 ? null : Math.abs(Math.atan2(s, c)) / tau
  return {
    ...rest,
    cycles,
    coherence: fixed(coherence),
    stagger: stagger === null ? null : fixed(stagger),
  }
}

function seam(v, hi, level, colors, outer, n, orthogonal) {
  const { offset, cycles } = outer
  if (!cycles) return { width: 0, shade: 0, depthM: null }
  let middle = 0,
    inside = 0,
    ink = 0,
    pale = 0,
    bed = 0,
    top = 0,
    edge = 0,
    power = 0
  const floor = sum(v) / n
  const radius = clamp((1.2 * cycles) / n, 0.014, 0.063)
  for (let i = 0; i < n; i++) {
    const d = Math.abs(unit((i * cycles) / n - offset + 0.5) - 0.5)
    if (d <= radius) {
      middle++
      ink += colors[i]
      bed += level[i]
    } else if (d >= 0.24) {
      inside++
      pale += colors[i]
      top += level[i]
    }
    if (d < 0.23) {
      const extra = Math.max(0, v[i] - floor)
      edge += extra * d
      power += extra
    }
  }
  const mean = pale / Math.max(1, inside)
  const shade = middle && mean > 0 ? 1 - ink / (middle * mean) : 0
  const depthM = hi && middle && inside ? (top / inside - bed / middle) / orthogonal : null
  return {
    width: fixed(power ? (2 * edge) / power : 0),
    shade: fixed(shade),
    depthM: depthM === null ? null : fixed(depthM),
  }
}

/** @param {(axis: object) => void} [inspect] */
export function layout(set, usable = true, inspect) {
  const {
    width: w,
    height: h,
    extentM: [ex, ey],
    color,
    heightM,
    normal,
  } = set
  const n = w * h
  const light = new Float32Array(n)
  for (let i = 0; i < n; i++)
    light[i] = color[3 * i] * 0.2126 + color[3 * i + 1] * 0.7152 + color[3 * i + 2] * 0.0722
  const dx = ex / w,
    dy = ey / h,
    pitch = Math.sqrt(dx * dy)
  const heights = heightM ?? light
  const norm = usable ? normal : undefined
  const xs = new Float32Array(n),
    ys = new Float32Array(n)
  const row = (k) => [new Float64Array(k), new Float64Array(k), new Float64Array(k)]
  const [u, lu, hu] = row(w),
    [v, lv, hv] = row(h)
  let c = 0,
    s = 0,
    energy = 0
  for (let y = 0; y < h; y++) {
    const top = Math.max(0, y - 2) * w,
      bottom = Math.min(y + 2, h - 1) * w
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const l = y * w + Math.max(0, x - 2),
        r = y * w + Math.min(x + 2, w - 1)
      const gx = ((light[r] - light[l]) * pitch) / dx,
        gy = ((light[bottom + x] - light[top + x]) * pitch) / dy
      const hx = heightM ? (heights[r] - heights[l]) / (dx * 4) : 0
      const hy = heightM ? (heights[bottom + x] - heights[top + x]) / (dy * 4) : 0
      // Cauchy weights keep rare bright pixels and invalid extreme relief from
      // deciding the scale. Use an unsigned normal response for repetition.
      const lightWeight = 1 / Math.sqrt(0.0025 + gx * gx + gy * gy)
      const reliefWeight = 1 / Math.sqrt(0.025 + hx * hx + hy * hy)
      const a =
        Math.abs(gx) * lightWeight + Math.abs(hx) * reliefWeight + (norm ? Math.abs(norm[3 * i]) : 0)
      const b =
        Math.abs(gy) * lightWeight + Math.abs(hy) * reliefWeight + (norm ? Math.abs(norm[3 * i + 1]) : 0)
      xs[i] = a
      ys[i] = b
      u[x] += a
      v[y] += b
      lu[x] += light[i]
      lv[y] += light[i]
      hu[x] += heights[i]
      hv[y] += heights[i]
      const k = lightWeight * lightWeight,
        t = reliefWeight * reliefWeight
      c += k * (gx * gx - gy * gy) + t * (hx * hx - hy * hy)
      s += 2 * (gx * gy * k + hx * hy * t)
      energy += k * (gx * gx + gy * gy) + t * (hx * hx + hy * hy)
    }
  }
  const U = periodicProfile(u),
    V = periodicProfile(v)
  const vertical = U.score > V.score
  const best = vertical ? U : V
  const along = vertical ? h : w,
    across = vertical ? w : h
  const count = Math.max(1, best.cycles)
  const strips = Array.from({ length: count }, () => new Float64Array(along))
  for (let i = 0; i < across; i++) {
    const p = unit((i * count) / across - best.offset)
    if (p < 0.16 || p > 0.84) continue
    const strip = strips[Math.floor(unit(i / across - best.offset / count) * count)]
    for (let k = 0; k < along; k++) strip[k] += vertical ? ys[k * w + i] : xs[i * w + k]
  }
  const cross = crossed(strips, along)
  // The optional observer sees row boundaries in this stack frame only.
  // Neither the fitted graph nor the layout record stores phases or strips.
  if (inspect && best.cycles) {
    const t = trig(along)
    inspect({
      vertical,
      along,
      across,
      count,
      offset: best.offset,
      offsets: strips.map((values) => phase(...projection(values, cross.cycles, t))),
      cross,
      light,
    })
  }
  const dimension = vertical ? ex : ey,
    length = vertical ? ey : ex
  const rowShape = vertical ? seam(u, !!heightM, hu, lu, U, w, h) : seam(v, !!heightM, hv, lv, V, h, w)
  const { offset: offX, ...x } = U,
    { offset: offY, ...y } = V
  assert.ok(Number.isFinite(energy))
  return {
    axis: vertical ? 'x' : 'y',
    x,
    y,
    angle: fixed(Math.atan2(s, c) * 0.5),
    coherence: fixed(energy ? strength(c, s) / energy : 0),
    cross,
    ...rowShape,
    heightM: best.cycles ? fixed(dimension / best.cycles) : null,
    widthM: cross.cycles ? fixed(length / cross.cycles) : null,
  }
}

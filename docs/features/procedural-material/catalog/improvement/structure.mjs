// Descriptor extraction on a registered, top-row-first physical grid. No source coordinates
// survive in these summaries. Unresolved features have null measurements, never a guessed period.
import assert from 'node:assert/strict'
export const fixed = (x) => (Number.isFinite(x) ? Number(x.toPrecision(7)) : null)
export const distribution = (a, ps = [0.1, 0.5, 0.9]) => {
  if (!a.length) return null
  const sorted = Float64Array.from(a).sort()
  return ps.map((p) => fixed(sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]))
}
export function components(mask, w, h, dx, dy, lines = false) {
  assert.equal(mask.length, w * h)
  const seen = new Uint8Array(mask.length),
    queue = new Int32Array(mask.length)
  const values = []
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || seen[i]) continue
    let n = 1,
      weight = 0
    queue[0] = i
    seen[i] = 1
    for (let k = 0; k < n; k++) {
      const p = queue[k],
        x = p % w,
        y = Math.floor(p / w)
      for (let b = -1; b <= 1; b++)
        for (let a = -1; a <= 1; a++) {
          if ((!a && !b) || x + a < 0 || x + a >= w || y + b < 0 || y + b >= h) continue
          const j = p + a + b * w
          if (!mask[j]) continue
          if (lines && j > p && (!a || !b || (!mask[p + a] && !mask[p + b * w])))
            weight += Math.hypot(a * dx, b * dy)
          if (!seen[j]) {
            seen[j] = 1
            queue[n++] = j
          }
        }
    }
    values.push(lines ? weight : 2 * Math.sqrt((n * dx * dy) / Math.PI))
  }
  return values
}
// Two-pass Zhang–Suen thinning on a zero-padded mask. Count connected junctions once.
export function network(mask, w, h, dx, dy) {
  const width = w + 2,
    height = h + 2,
    a = new Uint8Array(width * height)
  for (let i = 0; i < w * h; i++) a[width * (1 + Math.floor(i / w)) + 1 + (i % w)] = mask[i]
  const directions = [-width, 1 - width, 1, width + 1, width, width - 1, -1, -width - 1]
  function transitions(p) {
    let kind = 0,
      edges = 0,
      prev = a[p + directions[7]]
    for (let k = 0; k < 8; k++) {
      const f = a[p + directions[k]]
      edges += f
      if (!prev && f) kind++
      prev = f
    }
    return edges * 10 + kind
  }
  let changed = true
  while (changed) {
    changed = false
    for (let phase = 0; phase < 2; phase++) {
      const remove = []
      for (let p = width + 1; p < a.length - width - 1; p++)
        if (a[p]) {
          const e = transitions(p)
          if (e < 20 || e > 69 || e % 10 !== 1) continue
          const n = a[p - width],
            r = a[p + 1],
            s = a[p + width],
            l = a[p - 1]
          if (!(phase ? n * r * l || n * s * l : n * r * s || r * s * l)) remove.push(p)
        }
      if (remove.length) changed = true
      for (const p of remove) a[p] = 0
    }
  }
  const forks = new Uint8Array(a.length)
  for (let p = width + 1; p < a.length - width - 1; p++)
    if (a[p] && transitions(p) % 10 >= 3) forks[p] = 1
  const lengths = components(a, width, height, dx, dy, true)
  const total = lengths.reduce((s, x) => s + x, 0)
  const branches = components(forks, width, height, dx, dy).length
  return {
    branches,
    branchesM2: fixed(branches / (w * h * dx * dy)),
    lengthM: fixed(total),
    largest: total ? fixed(Math.max(...lengths) / total) : null,
  }
}
function correlation(values, w, h, x, y) {
  let sum = 0,
    left = 0,
    right = 0,
    aa = 0,
    bb = 0,
    n = 0
  for (let j = 0; j < h - y; j++)
    for (let i = Math.max(0, -x); i < w - Math.max(0, x); i++) {
      const a = values[j * w + i],
        b = values[(j + y) * w + i + x]
      left += a
      right += b
      aa += a * a
      bb += b * b
      sum += a * b
      n++
    }
  const denom = Math.sqrt(Math.max(0, aa - (left * left) / n) * Math.max(0, bb - (right * right) / n))
  return denom > 1e-12 ? (sum - (left * right) / n) / denom : 0
}
export function periodicity(values, w, h, dx, dy) {
  function period(horizontal) {
    const count = Math.floor((horizontal ? w : h) / 2)
    let low = 1,
      last = 1,
      previous = 1
    for (let k = 1; k <= count; k++) {
      const c = correlation(values, w, h, horizontal ? k : 0, horizontal ? 0 : k)
      if (k >= 4 && last > previous && last >= c && last >= 0.22 && last - low >= 0.12) return k - 1
      low = Math.min(low, c)
      previous = last
      last = c
    }
    return null
  }
  const u = period(true),
    v = period(false)
  let shift = null
  if (u && v) {
    let best = 0.22
    for (let i = -Math.floor(u / 2); i <= Math.floor(u / 2); i++) {
      const strength = correlation(values, w, h, i, v)
      if (strength > best) {
        best = strength
        shift = fixed(i / u)
      }
    }
  }
  return { pitchM: [u ? fixed(u * dx) : null, v ? fixed(v * dy) : null], rowShift: shift }
}
export function orientation(values, w, h, dx, dy) {
  const hist = new Float64Array(12)
  let sum = 0,
    c = 0,
    s = 0
  for (let j = 1; j < h - 1; j++)
    for (let i = 1; i < w - 1; i++) {
      const k = j * w + i,
        x = (values[k + 1] - values[k - 1]) / (2 * dx),
        y = (values[k - w] - values[k + w]) / (2 * dy)
      const mass = Math.hypot(x, y)
      if (!mass) continue
      // Orientation of the tangent, modulo pi. Interpolate into adjacent circular bins.
      const angle = (Math.atan2(y, x) + 1.5 * Math.PI) % Math.PI
      const q = (angle * 12) / Math.PI,
        bin = Math.floor(q)
      hist[bin % 12] += mass * (bin + 1 - q)
      hist[(bin + 1) % 12] += mass * (q - bin)
      s += mass * Math.sin(2 * angle)
      c += mass * Math.cos(2 * angle)
      sum += mass
    }
  const coherence = sum ? Math.hypot(s, c) / sum : 0
  return {
    bins: sum ? Array.from(hist, (x) => fixed(x / sum)) : null,
    coherence: fixed(coherence),
    axis: coherence >= 0.15 ? fixed((Math.atan2(s, c) / 2 + Math.PI) % Math.PI) : null,
  }
}
export function morphology(set, field, level) {
  const { width: w, height: h, extentM, roughness } = set
  const dx = extentM[0] / w,
    dy = extentM[1] / h
  assert.ok(field.length === w * h && dx > 0 && dy > 0)
  const [lo, hi] = distribution(field, [0.05, 0.95])
  const threshold = level ?? lo + 0.25 * (hi - lo)
  const mask = Uint8Array.from(field, (x) => Number(x < threshold))
  const diameter = components(mask, w, h, dx, dy)
  let low = 0,
    rest = 0,
    n = 0
  for (let i = 0; i < field.length; i++) {
    if (mask[i]) {
      low += roughness[i]
      n++
    } else rest += roughness[i]
  }
  const center = field.length - n
  return {
    threshold: fixed(threshold),
    span: fixed(hi - lo),
    count: diameter.length,
    sizeM: distribution(diameter),
    area: fixed(n / field.length),
    finishDelta: n && center ? fixed(low / n - rest / center) : null,
    ...orientation(field, w, h, dx, dy),
    ...periodicity(field, w, h, dx, dy),
    ...network(mask, w, h, dx, dy),
  }
}

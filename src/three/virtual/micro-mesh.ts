export type RockSurface = {
  position: Float32Array
  normal: Float32Array
  uv: Float32Array
  index: Uint16Array | Uint32Array
}
export type MicroLevel = RockSurface & {
  target: Float32Array
  targetNormal: Float32Array
}
type Work = MicroLevel & { surface: Float32Array; weld: Uint32Array }
export const microEdge = 0.036
export const maxMicroLevel = 3

// A ridged height field defined in object space. No lookup crosses a UV
// chart. Each octave is bounded and the coarse levels suppress frequencies
// their larger triangles cannot represent.
export function rockHeight(x: number, y: number, z: number, seed: number, level: number) {
  const warp = Math.sin(9 * x + 5 * y - 4 * z + seed) * 0.8 + Math.sin(8 * z - 7 * y) * 0.64
  const rib = 37 * x + 16 * y - 23 * z + warp + seed * 3.71
  const seam = 19 * x - 43 * y - 32 * z + warp * 1.7 - seed
  const ridge = (a: number) => 1 - 2 * Math.abs(Math.sin(a))
  const large = 0.35 * ridge(rib) + 0.21 * Math.sin(seam)
  const medium = 0.19 * ridge(seam * 1.62 + Math.sin(rib)) + 0.1 * Math.sin(81 * x + 49 * z + warp)
  const fine = 0.09 * ridge(151 * z - 78 * x + 114 * y + seed) + 0.06 * Math.sin(rib * 4.8 + seam)
  return large + (level > 1 ? medium : 0) + (level > 2 ? fine : 0)
}

function initial(surface: RockSurface): Work {
  const p = surface.position,
    ids = new Map<number, number>()
  const weld = Uint32Array.from({ length: p.length / 3 }, (_, i) => {
    let k = 0
    for (let j = 0; j < 3; j++) k = k * 65536 + Math.round((p[i * 3 + j] + 0.5) * 65535)
    if (!ids.has(k)) ids.set(k, i)
    return ids.get(k)!
  })
  return { ...surface, surface: p, weld, target: p, targetNormal: surface.normal }
}

function normals(position: Float32Array, index: Uint32Array, weld: Uint32Array, base: Float32Array) {
  const n = new Float32Array(position.length)
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i] * 3,
      b = index[i + 1] * 3,
      c = index[i + 2] * 3
    const x = position[b] - position[a],
      y = position[b + 1] - position[a + 1],
      z = position[b + 2] - position[a + 2]
    const u = position[c] - position[a],
      v = position[c + 1] - position[a + 1],
      w = position[c + 2] - position[a + 2]
    const nx = y * w - z * v,
      ny = z * u - x * w,
      nz = x * v - y * u
    for (let j = 0; j < 3; j++) {
      const k = 3 * weld[index[i + j]]
      n[k] += nx
      n[k + 1] += ny
      n[k + 2] += nz
    }
  }
  for (let i = 0; i < weld.length; i++) {
    const k = i * 3,
      j = weld[i] * 3
    if (j === k) {
      let length = Math.hypot(n[k], n[k + 1], n[k + 2])
      if (length <= 1e-12) {
        for (let a = 0; a < 3; a++) n[k + a] = base[k + a]
        length = Math.hypot(n[k], n[k + 1], n[k + 2])
        if (length <= 1e-12) {
          n[k + 1] = 1
          length = 1
        }
      }
      for (let a = 0; a < 3; a++) n[k + a] /= length
    } else {
      for (let a = 0; a < 3; a++) n[k + a] = n[j + a]
    }
  }
  return n
}

// The oriented area vector of a linearly morphed triangle is a quadratic
// Bezier curve. Keeping all three control vectors on the positive side
// of the old face prevents flips at *every* weight, including between
// samples. Attenuate only offending one-rings, across all UV copies.
function limitFolds(p: Float32Array, t: Float32Array, faces: Uint32Array, weld: Uint32Array) {
  const dirty = new Uint8Array(weld.length)
  for (let pass = 0; ; pass++) {
    let folded = false
    for (let i = 0; i < faces.length; i += 3) {
      const a = 3 * faces[i],
        b = 3 * faces[i + 1],
        c = 3 * faces[i + 2]
      const x = p[b] - p[a],
        y = p[b + 1] - p[a + 1],
        z = p[b + 2] - p[a + 2]
      const u = p[c] - p[a],
        v = p[c + 1] - p[a + 1],
        w = p[c + 2] - p[a + 2]
      const nx = y * w - z * v,
        ny = z * u - x * w,
        nz = x * v - y * u
      const X = t[b] - t[a],
        Y = t[b + 1] - t[a + 1],
        Z = t[b + 2] - t[a + 2]
      const U = t[c] - t[a],
        V = t[c + 1] - t[a + 1],
        W = t[c + 2] - t[a + 2]
      const end = nx * (Y * W - Z * V) + ny * (Z * U - X * W) + nz * (X * V - Y * U)
      const mid =
        nx * (Y * w - Z * v + y * W - z * V) +
        ny * (Z * u - X * w + z * U - x * W) +
        nz * (X * v - Y * u + x * V - y * U)
      const minimum = 0.125 * (nx * nx + ny * ny + nz * nz)
      if (end >= minimum && mid >= 2 * minimum) continue
      for (let j = 0; j < 3; j++) dirty[weld[faces[i + j]]] = 1
      folded = true
    }
    if (!folded) return
    for (let i = 0; i < weld.length; i++) {
      if (!dirty[weld[i]]) continue
      for (let k = i * 3; k < i * 3 + 3; k++) t[k] = pass >= 9 ? p[k] : (t[k] + p[k]) * 0.5
    }
    dirty.fill(0)
  }
}
function refine(prev: Work, seed: number, amplitude: number, level: number): Work {
  const n = prev.weld.length,
    index = prev.index
  // The original render vertices can differ across a UV seam. Share
  // positions and displacement normals by welded topology, UVs by corner.
  const capacity = n + index.length
  const surface = new Float32Array(3 * capacity),
    uv = new Float32Array(2 * capacity)
  const position = new Float32Array(surface.length),
    normal = new Float32Array(surface.length)
  const weld = new Uint32Array(capacity)
  surface.set(prev.surface)
  uv.set(prev.uv)
  weld.set(prev.weld)
  position.set(prev.target)
  normal.set(prev.targetNormal)
  const splits = new Map<number, number>(),
    shared = new Map<number, number>()
  const threshold = (microEdge / 2 ** (level - 1)) ** 2
  let count = n
  function edge(a: number, b: number) {
    const key = Math.min(a, b) * n + Math.max(a, b)
    const saved = splits.get(key)
    if (saved !== undefined) return saved
    if (distance2(a, b) <= threshold) return -1
    const i = count++
    splits.set(key, i)
    const u = weld[a],
      v = weld[b],
      k = Math.min(u, v) * n + Math.max(u, v)
    if (!shared.has(k)) shared.set(k, i)
    weld[i] = shared.get(k)!
    for (let j = 0; j < 3; j++) {
      const s = a * 3 + j,
        t = b * 3 + j
      position[i * 3 + j] = (position[s] + position[t]) * 0.5
      normal[i * 3 + j] = (normal[s] + normal[t]) * 0.5
      surface[i * 3 + j] = (surface[s] + surface[t]) * 0.5
    }
    for (let j = 0; j < 2; j++) uv[i * 2 + j] = (uv[a * 2 + j] + uv[b * 2 + j]) * 0.5
    return i
  }
  const faces = new Uint32Array(index.length * 4)
  let cursor = 0
  function tri(a: number, b: number, c: number) {
    faces[cursor++] = a
    faces[cursor++] = b
    faces[cursor++] = c
  }
  function distance2(a: number, b: number) {
    const x = surface[a * 3] - surface[b * 3],
      y = surface[a * 3 + 1] - surface[b * 3 + 1],
      z = surface[a * 3 + 2] - surface[b * 3 + 2]
    return x * x + y * y + z * z
  }
  function two(a: number, b: number, c: number, d: number, e: number) {
    tri(d, b, e)
    // Some scans contain opposite copies of a thin face. Their quads must
    // use the very same diagonal, independent of winding and UV indexing.
    const left = distance2(d, c),
      right = distance2(a, e)
    if (left < right || (left === right && weld[a] < weld[c])) {
      tri(a, d, c)
      tri(d, e, c)
    } else {
      tri(a, d, e)
      tri(a, e, c)
    }
  }
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i],
      b = index[i + 1],
      c = index[i + 2]
    const d = edge(a, b),
      e = edge(b, c),
      f = edge(c, a)
    // One or two long edges produce a conforming green split on the
    // adjacent triangle. A three-edge red split creates four descendants.
    if (d >= 0 && e >= 0 && f >= 0) {
      tri(a, d, f)
      tri(d, b, e)
      tri(f, e, c)
      tri(d, e, f)
    } else if (d >= 0 && e >= 0) two(a, b, c, d, e)
    else if (e >= 0 && f >= 0) two(b, c, a, e, f)
    else if (f >= 0 && d >= 0) two(c, a, b, f, d)
    else if (d >= 0) {
      tri(a, d, c)
      tri(d, b, c)
    } else if (e >= 0) {
      tri(b, e, a)
      tri(e, c, a)
    } else if (f >= 0) {
      tri(c, f, b)
      tri(f, a, b)
    } else tri(a, b, c)
  }
  const target = new Float32Array(3 * count)
  for (let i = 0; i < target.length; i += 3) {
    const x = surface[i],
      y = surface[i + 1],
      z = surface[i + 2]
    // Continuous radial directions avoid displacement discontinuities at
    // hard normals. The softened denominator also handles a concave centre.
    const factor = 1 + (rockHeight(x, y, z, seed, level) * amplitude) / Math.hypot(x, y, z, 0.12)
    target[i] = x * factor
    target[i + 1] = y * factor
    target[i + 2] = z * factor
  }
  const cut = faces.slice(0, cursor),
    ids = weld.slice(0, count)
  if (amplitude) limitFolds(position, target, cut, ids)
  const targetNormal = normals(target, cut, ids, normal)
  return {
    weld: ids,
    surface: surface.slice(0, 3 * count),
    uv: uv.slice(0, 2 * count),
    position: position.slice(0, 3 * count),
    normal: normal.slice(0, 3 * count),
    index: cut,
    target,
    targetNormal,
  }
}

export function microLevels(base: RockSurface, seed: number, amplitude: number) {
  const levels: MicroLevel[] = []
  let current = initial(base)
  for (let i = 1; i <= maxMicroLevel; i++) {
    current = refine(current, seed, amplitude, i)
    const { position, normal, uv, index, target, targetNormal } = current
    levels.push({ position, normal, uv, index, target, targetNormal })
  }
  return levels
}

// A narrow dead band around each integral boundary keeps topology fixed
// during subpixel camera motion. Both sides of it describe the identical
// surface. Away from the plateau the GPU interpolates positions and normals.
export function microDetail(pixels: number, pixelError: number, last = 0) {
  const value = 1 + Math.log2((pixels * microEdge) / (2 * pixelError))
  let level = Math.max(0, Math.min(maxMicroLevel, Math.ceil(value)))
  if (Math.abs(level - last) === 1 && Math.abs(value - Math.min(level, last)) < 0.06) level = last
  const u = Math.min(1, Math.max(0, (value - level + 0.9) / 0.8))
  return { level, weight: level ? u * u * (3 - 2 * u) : 0 }
}

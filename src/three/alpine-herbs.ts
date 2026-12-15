import * as T from 'three/webgpu'
import { hash } from '../engine/terrain'

// A stand of fescue, a low rosette and a single five-petal flower share
// an anchor. The shader selects their individual growth using the cushion
// under this point. UV.x carries the species and tone, UV.y the leaf age.
export const leafCurveDistance = 4.25

export function alpineHerbs(flower = false, curves = false) {
  type Sample = (t: number, side: number) => [number, number, number]
  const samples: { t: number; side: number; profile: Sample }[] = []
  function blade(t: number, side: number, profile: Sample, tone: number) {
    samples.push({ t, side, profile })
    return put(...profile(t, side), tone, Math.max(0, t), side)
  }
  const xyz: number[] = [],
    tex: number[] = [],
    faces: number[] = []
  function put(x: number, y: number, z: number, t: number, s: number, edge = 0) {
    xyz.push(x, y, z)
    tex.push(t, s, edge)
    return xyz.length / 3 - 1
  }
  function strip(a: number, b: number) {
    faces.push(a, a + 1, b, b, a + 1, b + 1)
  }
  if (!flower) {
    for (let i = 0; i < 14; i++) {
      const rng = (k: number) => hash(i, k, 8831)
      const angle = i * 2.399963 + 0.56 * rng(0)
      const xx = Math.cos(angle),
        zz = Math.sin(angle)
      const radius = 0.032 + 0.283 * Math.sqrt(rng(1))
      const len = (1.125 - radius) * (0.47 + 0.83 * rng(2))
      const bow = 0.136 + 0.526 * rng(3)
      const width = 0.0067 + 0.0106 * rng(4)
      const tone = 0.072 + 0.77 * rng(5)
      const curl = rng(6) * 2.7
      const fold = rng(7) * 0.59 + 0.43
      function profile(t: number, side: number): [number, number, number] {
        const v = Math.max(0, t)
        const reach = radius + bow * v * v
        const x = reach * xx + 0.087 * v * v,
          z = reach * zz + 0.016 * v
        const y = len * (t * (1.24 - v * 0.21) - v * v * v * bow * fold)
        const taper = Math.min(1, Math.sqrt(Math.max(0, 1 - v) / 0.295))
        const w = width * (1 - 0.47 * v) * side * taper
        return [x + Math.cos(angle + curl + t) * w, y, z + Math.sin(angle + curl + t) * w]
      }
      let last = -1
      for (const t of [-0.243, 0.32, 0.705, 1]) {
        if (t === 1) {
          faces.push(last, last + 1, blade(t, 0, profile, tone + 0.04))
          break
        }
        const row = blade(t, -1, profile, tone)
        blade(t, 1, profile, tone + 0.082)
        if (last >= 0) strip(last, row)
        last = row
      }
    }
    // Broad leaves have a shallow channel along their midrib. Their bases
    // are buried in the same cushion rather than converging on a visible star.
    for (let i = 0; i < 6; i++) {
      const rnd = (k: number) => hash(i, k, 5774)
      const a = i * 2.399963 + 0.49 * rnd(3)
      const dx = Math.cos(a),
        dz = Math.sin(a)
      const l = 0.212 + 0.303 * rnd(4)
      const h = 0.112 + 0.273 * rnd(5)
      const w = l * (0.131 + 0.103 * rnd(6))
      const tone = 2.037 + 0.677 * rnd(7)
      const offset = 0.075 + 0.074 * rnd(8)
      const camber = 0.086 + 0.19 * rnd(9),
        twist = 0.36 * (rnd(11) - 0.5)
      // The midrib rises faster than the tip. The side veins fold back
      // towards it. Each new row follows a slight independent twist.
      const rows = [
        [-0.23, 0],
        [0.2, 0.42],
        [0.54, 0.98],
        [0.81, 0.739],
        [1, 0],
      ]
      function leaf(t: number, side: number): [number, number, number] {
        const i = Math.max(
          1,
          rows.findIndex((row) => row[0] >= t),
        )
        const [s, base] = rows[i - 1],
          [end, tip] = rows[i]
        const u = (t - s) / (end - s)
        // A curved shoulder holds the width through the last folds.
        const v = base + (tip - base) * u + [0, -0.06, 0.136, 0.409, 0.59][i] * u * (1 - u)
        const profile = v * (side > 0 ? 0.885 + rnd(12) * 0.203 : 1)
        const along = offset + l * t
        const across = w * (profile * side + 0.41 * (rnd(10) - 0.5) * t * t)
        const arch = 4 * t * (1 - t)
        const rise =
          h * (t + arch * camber) + profile * w * (0.29 * Math.abs(side) + side * twist * (2 * t - 1))
        return [dx * along - dz * across, rise, dz * along + dx * across]
      }
      const start = blade(-0.23, 0, leaf, tone - 0.23 * 0.08)
      for (const [j, [t]] of rows.slice(1, -1).entries()) {
        const k = blade(t, -1, leaf, tone + 0.08 * t)
        blade(t, 0, leaf, tone + 0.08 * t)
        blade(t, 1, leaf, tone + 0.08 * t)
        if (!j) faces.push(start, k, k + 1, start, k + 1, k + 2)
        else {
          strip(k - 3, k)
          strip(k - 2, k + 1)
        }
      }
      const f = blade(1, 0, leaf, tone + 0.08)
      faces.push(f - 3, f, f - 2, f - 2, f, f - 1)
    }
  } else {
    // The stem and corolla share a bend, including during a gust.
    for (let k = 0; k < 2; k++) {
      const x = 0.008 * (1 - k),
        z = 0.008 * k
      const a = put(-x, -0.11, -z, 3.05, 0)
      put(x, -0.11, z, 3.14, 0)
      put(0.118 - x, 0.877, 0.02 - z, 3.16, 1)
      put(0.118 + x, 0.877, 0.02 + z, 3.12, 1)
      strip(a, a + 2)
    }
    // A shallow cup of overlapping petals, with a curled outer rim. The
    // flower faces a little to one side of its own stem, not the camera.
    const face = (x: number, z: number, y: number, tone: number, edge = 0) =>
      put(0.118 + x, 0.877 + y + 0.32 * x - 0.16 * z, 0.02 + z, tone, 1, edge)
    for (let k = 0; k < 5; k++) {
      const a = k * Math.PI * 0.4 + 0.081 * hash(k, 7, 848)
      const dx = Math.cos(a),
        dz = Math.sin(a)
      const length = 0.054 + 0.014 * hash(k, 8, 848)
      const width = 0.024 + 0.009 * hash(k, 9, 848)
      const cup = 0.009 + 0.014 * hash(k, 11, 848)
      function petal(row: number, v: number, side: number) {
        const u = row * length,
          r = v * width * side
        return face(
          dx * u - dz * r,
          dz * u + dx * r,
          cup * row + 0.0037 * v * side * side + 0.003 * side * row,
          3.514 + 0.387 * row + 0.027 * side,
          side,
        )
      }
      const start = petal(0.068, 0, 0)
      for (const [j, [depth, r]] of [
        [0.31, 0.492],
        [0.67, 0.973],
        [0.896, 0.792],
        [0.981, 0.407],
      ].entries()) {
        const i = petal(depth, r, -1)
        petal(depth, 0, 0)
        petal(depth, r, 1)
        if (j === 0) faces.push(start, i, i + 1, start, i + 1, i + 2)
        else {
          strip(i - 3, i)
          strip(i - 2, i + 1)
        }
      }
      const tip = petal(1.036, 0, 0)
      faces.push(tip - 3, tip, tip - 2, tip - 2, tip, tip - 1)
    }
    const centre = face(0, 0, 0.016, 4.39)
    for (let k = 0; k < 12; k++) {
      const a = (k * Math.PI) / 6,
        dx = Math.cos(a),
        dz = Math.sin(a)
      const rim = face(dx * 0.017, dz * 0.017, 0.007, 4.06)
      const bloom = face(dx * 0.011, dz * 0.011, 0.016 + 0.008 * hash(k, 16, 281), 4.77)
      face(0.013 * dx - 0.003 * dz, 0.013 * dz + 0.003 * dx, 0.007, 4.3)
      faces.push(centre, rim, centre + 1 + 3 * ((k + 1) % 12), rim, bloom, bloom + 1)
    }
  }
  const g = new T.BufferGeometry()
  const delta: number[] = []
  if (curves && !flower) {
    // Midpoints start exactly on the coarser *animated* triangle. The
    // fourth component preserves the average gust response of its ends.
    // At close range interpolate onto the analytic centre line and edge.
    const split = new Map<number, number>()
    const n = samples.length
    const gust = (i: number) => Math.max(xyz[i * 3 + 1], 0) ** 2
    for (let i = 0; i < n; i++) delta.push(0, 0, 0, gust(i))
    function midpoint(i: number, j: number) {
      const id = Math.min(i, j) * n + Math.max(i, j)
      const seen = split.get(id)
      if (seen !== undefined) return seen
      const a = samples[i],
        b = samples[j]
      const tip = (t: number) => t === 1 || t === -0.23
      const side = tip(a.t) ? b.side : tip(b.t) ? a.side : (a.side + b.side) * 0.5
      const target = a.profile((a.t + b.t) * 0.5, side)
      const v = xyz.length / 3
      for (let k = 0; k < 3; k++) {
        const p = (xyz[i * 3 + k] + xyz[j * 3 + k]) * 0.5
        xyz.push(p)
        tex.push((tex[i * 3 + k] + tex[j * 3 + k]) * 0.5)
        delta.push(target[k] - p)
      }
      delta.push((gust(i) + gust(j)) * 0.5)
      split.set(id, v)
      return v
    }
    const old = faces.splice(0)
    for (let k = 0; k < old.length; k += 3) {
      const [a, b, c] = old.slice(k, k + 3)
      const ab = midpoint(a, b),
        bc = midpoint(b, c),
        ca = midpoint(c, a)
      faces.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca)
    }
  }
  g.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
  // Leaf coordinates share a single GPU vertex buffer. The remaining
  // bindings fit WebGPU's minimum eight, including both growth attributes.
  const packed = delta.length ? new Float32Array((xyz.length / 3) * 7) : new Float32Array(tex)
  if (delta.length)
    for (let i = 0; i < xyz.length / 3; i++) {
      for (let k = 0; k < 3; k++) packed[i * 7 + k] = tex[3 * i + k]
      for (let k = 0; k < 4; k++) packed[i * 7 + 3 + k] = delta[4 * i + k]
    }
  const coordinates = new T.InterleavedBuffer(packed, delta.length ? 7 : 3)
  if (delta.length) g.setAttribute('leafCurve', new T.InterleavedBufferAttribute(coordinates, 4, 3))
  g.setAttribute('uv', new T.InterleavedBufferAttribute(coordinates, 2, 0))
  g.setAttribute('leafEdge', new T.InterleavedBufferAttribute(coordinates, 1, 2))
  g.setIndex(faces)
  g.computeVertexNormals()
  return g
}

// Beyond the individual fescue, a fan represents a small stand. Every
// silhouette is a tapered ribbon in 3D. Its tip can bow independently of
// its neighbours. A raised base would expose a row of evenly spaced cards.
export function alpineStand(remote: boolean) {
  const xyz: number[] = [],
    tex: number[] = [],
    faces: number[] = []
  const clusters = remote ? 5 : 6
  const leaves = 3
  for (let j = 0; j < clusters; j++) {
    const base = j * 2.399963 + 0.35 * hash(j, 0, 559403)
    const radius = 0.093 + 1.47 * Math.sqrt((j + 0.28) / clusters)
    const ox = Math.cos(base) * radius,
      oz = Math.sin(base) * radius
    const high = 0.79 + 0.307 * hash(j, 4, 93565) - radius * 0.112
    const green = 0.118 + 0.613 * hash(j, 6, 9362)
    for (let i = 0; i < leaves; i++) {
      const rand = (n: number) => hash(n, j * leaves + i, 190571)
      const a = base + i * 2.4 + 0.74 * rand(0)
      const x = Math.cos(a),
        z = Math.sin(a)
      const angle = a + rand(1) * 1.724
      const arch = 0.14 + 0.467 * rand(2)
      const tall = high * (0.689 + 0.604 * rand(3))
      const w = (0.052 + 0.071 * rand(4)) * (remote ? 1.865 : 1.186)
      const tone = green + 0.18 * rand(5)
      let last = -1
      for (const s of remote ? [-0.34, 1] : [-0.31, 0.542, 1]) {
        const u = Math.max(0, s),
          r = 0.065 + u * u * arch
        const cx = ox + x * r + 0.066 * u,
          cz = oz + z * r + 0.016 * u
        const y = s * tall * (1.16 - 0.18 * u) - 0.13 * u * u * arch
        const v = xyz.length / 3
        if (s === 1) {
          xyz.push(cx, y, cz)
          tex.push(tone, 1)
          faces.push(last, last + 1, v)
          break
        }
        const dx = w * Math.cos(angle + u * 0.74),
          dz = w * Math.sin(angle + u * 0.74)
        xyz.push(cx - dx, y, cz - dz, cx + dx, y, cz + dz)
        tex.push(tone - 0.079, u, tone + 0.091, u)
        if (last >= 0) faces.push(last, last + 1, v, v, last + 1, v + 1)
        last = v
      }
    }
  }
  const shape = new T.BufferGeometry()
  shape.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
  shape.setAttribute('uv', new T.Float32BufferAttribute(tex, 2))
  shape.setIndex(faces)
  return shape
}

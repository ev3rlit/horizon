import { noise } from './deposits'

// A field of sculpted windrows on the open plain. The surface is built
// once in local metres. Each patch is re-used with a different prevailing
// wind, fetch, width and accumulation. Keep the CPU collision sampler on
// the same diagonal as the GPU triangles, even at the sharp leeward edge.
const spanX = 58,
  spanZ = 46
const subdivision = 5
const nx = 48 * subdivision,
  nz = 16 * subdivision
const length = 40,
  width = 9
const pitch = nx + 1
const variants = 17
const packed: number[] = [],
  indices: number[] = [],
  targets: number[] = []
const profiles = Array.from({ length: variants }, (_, variant) => {
  const seed = variant * 51.704
  const map = new Float32Array((nx + 1) * (nz + 1))
  const vertices: number[] = []
  const coarse = new Float32Array(4 * map.length)
  const size = 0.97 + 0.7 * noise(seed + 0.9, 218)
  const secondary = noise(4, 54.8 + seed) > 0.29
  const sign = variant % 2 === 0 ? 1 : -1
  for (let i = 0; i <= nx; i++) {
    const x = length * (i / nx - 0.5)
    const end = Math.min(1, (nx - i) / (11 * subdivision), i / (4.7 * subdivision))
    const drift = noise(0.092 * x, seed + 0.689) - 0.5
    const corrugation = noise(x * 0.417, seed) - 0.5
    const center = drift * 1.67 + corrugation * 0.69 - 0.63 * sign
    const fetch = noise(0.193 * x, seed + 11.71)
    const amount = 0.073 + 0.406 * Math.max(0, Math.min(1, (fetch + 0.41 * drift - 0.12) * 1.43))
    for (let j = 0; j <= nz; j++) {
      const z = width * (j / nz - 0.5)
      const jag = noise(x * 0.74 + seed, z * 1.4)
      const lip = noise(x * 1.32 + seed, z * 2.71)
      const q = (z - center + (jag - 0.5) * 0.4) / size
      const bank = Math.max(0, 1 - Math.abs(q) * (q < 0 ? 0.547 : 1.21))
      const tail = secondary
        ? Math.max(0, 1 - Math.abs(z - center - sign * (2.85 + jag * 0.47)) * 1.16)
        : 0
      const crust = noise(x * 3.2 + seed, z * 6.3)
      const pack = Math.max(0.17, 0.432 + 0.62 * jag + 0.392 * (lip - 0.3) + 0.17 * (crust - 0.5))
      const rise =
        amount * bank ** 1.47 +
        (0.043 + 0.315 * (1 - fetch)) * tail ** 1.3 +
        0.041 * (crust - 0.5) * bank
      const envelope = end * Math.min(1, j / (2 * subdivision), (nz - j) / (2 * subdivision))
      map[i + j * pitch] = rise * pack * envelope - 0.047
    }
  }

  // Relax tall spikes in the loose salt. The limit also bounds the height
  // change over a walking sub-step for the narrowest instance transform.
  for (let k = 0; k < map.length; k++) {
    if (k % pitch) map[k] = Math.min(map[k], map[k - 1] + 0.062)
    if (k >= pitch) map[k] = Math.min(map[k], map[k - pitch] + 0.049)
  }
  for (let k = map.length - 1; k >= 0; k--) {
    if (k % pitch < nx) map[k] = Math.min(map[k], map[k + 1] + 0.062)
    if (k < map.length - pitch) map[k] = Math.min(map[k], map[k + pitch] + 0.049)
  }
  for (let j = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++) {
      const k = j * pitch + i
      const dx = ((map[k - Number(i > 0)] - map[k + Number(i < nx)]) * nx) / (2 * length)
      const dz = ((map[k - (j > 0 ? pitch : 0)] - map[k + (j < nz ? pitch : 0)]) * nz) / (2 * width)
      const r = 1 / Math.hypot(dx, 1, dz)
      vertices.push((i / nx - 0.5) * length, map[k], (j / nz - 0.5) * width, dx * r, r, dz * r, 97)
    }
  }
  // Extend only the buried edge under the neighbouring powder before
  // computing the far triangle. The morph stays affine at the last step.
  for (let k = 0; k < map.length; k++) {
    if (map[k] < -0.004) map[k] += 5 * (map[k] + 0.004)
    vertices[k * 7 + 1] = map[k]
  }
  // Each fine vertex collapses directly onto the corresponding triangle
  // of the far mesh. Store the barycentric normal and height, including
  // the diagonal. The caster pass reads the same displacement as the eye.
  const d = subdivision
  for (let j = 0; j <= nz; j++)
    for (let i = 0; i <= nx; i++) {
      const ix = Math.min(i - (i % d), nx - d),
        iz = Math.min(j - (j % d), nz - d)
      const bx = (i - ix) / d,
        bz = (j - iz) / d,
        flip = bx + bz > 1
      const a = iz * pitch + ix
      const b = flip ? a + d + d * pitch : a
      const u = flip ? 1 - bx : bx,
        v = flip ? 1 - bz : bz
      const c = flip ? b - d : b + d,
        e = flip ? b - d * pitch : b + d * pitch
      const dst = 4 * (j * pitch + i)
      for (let l = 0; l < 4; l++) {
        const offset = l === 3 ? 1 : l + 3
        coarse[dst + l] =
          vertices[7 * b + offset] * (1 - u - v) +
          vertices[7 * c + offset] * u +
          vertices[7 * e + offset] * v
      }
    }
  // Cells below the salt never make it to the GPU. Remap both index
  // ranges through one table, so coarse and fine share their corners.
  const remap = new Int32Array(map.length).fill(-1)
  const vertex = (k: number) => {
    if (remap[k] !== -1) return remap[k]
    remap[k] = packed.length / 7
    for (let i = 0; i < 7; i++) packed.push(vertices[7 * k + i])
    for (let i = 0; i < 4; i++) targets.push(coarse[4 * k + i])
    return remap[k]
  }
  const level = (k: number) => Math.max(map[k], coarse[4 * k + 3])
  const ranges = [1, d].map((step) => {
    const first = indices.length
    for (let j = 0; j < nz; j += step)
      for (let i = 0; i < nx; i += step) {
        const a = j * pitch + i,
          b = a + step * pitch
        if (Math.max(level(a), level(b), level(a + step), level(b + step)) < -0.118) continue
        indices.push(
          vertex(a),
          vertex(b),
          vertex(a + step),
          vertex(b),
          vertex(b + step),
          vertex(a + step),
        )
      }
    return { first, count: indices.length - first }
  })
  return { ranges, map }
})
export const windMesh = {
  vertices: new Float32Array(packed),
  indices: new Uint32Array(indices),
  coarse: new Float32Array(targets),
}
// Release the temporary number arrays after staging the typed data.
packed.length = indices.length = targets.length = 0
type Patch = {
  x: number
  z: number
  c: number
  s: number
  sx: number
  sy: number
  sz: number
  variant: number
}
function patch(i: number, j: number): Patch | undefined {
  // Hash integer cells independently. An empty cell is as useful as a crest.
  let seed = Math.imul(i, 0x877b352d) ^ Math.imul(j, 0x9e3779b9) ^ 0x5ef13869
  const random = () => {
    seed = Math.imul(seed ^ (seed >>> 16), 0x21f0aaad)
    seed = Math.imul(seed ^ (seed >>> 15), 0x735a2d97)
    return ((seed ^ (seed >>> 15)) >>> 0) / 4294967296
  }
  if (random() < 0.279) return
  const x = (i + 0.11 + 0.78 * random()) * spanX,
    z = (j + 0.14 + 0.72 * random()) * spanZ
  if (x > -48 && x < 151 && z > -33 && z < 158) return
  const a = -0.074 + 0.49 * (random() - 0.5) + 0.23 * (noise(x * 0.0028, z * 0.0028) - 0.5)
  const sx = 0.52 + 0.758 * random(),
    sz = 0.64 + 0.71 * random()
  const sy = 0.43 + 0.773 * random()
  return { x, z, c: Math.cos(a), s: Math.sin(a), sx, sz, sy, variant: Math.floor(random() * variants) }
}

export function windHeight(x: number, z: number) {
  const i = Math.floor(x / spanX),
    j = Math.floor(z / spanZ)
  let y = 0
  for (let row = j - 1; row <= j + 1; row++)
    for (let col = i - 1; col <= i + 1; col++) {
      const p = patch(col, row)
      if (!p) continue
      const dx = x - p.x,
        dz = z - p.z
      const u = nx * (0.5 + (dx * p.c + dz * p.s) / (length * p.sx))
      const v = nz * (0.5 + (dz * p.c - dx * p.s) / (width * p.sz))
      if (u < 0 || v < 0 || u >= nx || v >= nz) continue
      const a = Math.floor(u),
        b = Math.floor(v),
        k = a + b * pitch
      const s = u - a,
        t = v - b
      const h = profiles[p.variant].map
      const level =
        s + t < 1
          ? h[k] * (1 - s - t) + h[k + 1] * s + h[k + pitch] * t
          : h[k + pitch + 1] * (s + t - 1) + h[k + pitch] * (1 - s) + h[k + 1] * (1 - t)
      y = Math.max(y, level * p.sy)
    }
  return y
}

// Rebuild only when crossing a cell. Cull instanced surfaces against the
// main camera or a shadow window and compact each variant into one draw.
const xCount = 12,
  zCount = 16
const capacity = (2 * xCount + 1) * (2 * zCount + 1)
export function windField() {
  const records = new Float32Array(8 * capacity * 5)
  const groups = profiles.map(() => [] as Patch[])
  let lastX = NaN,
    lastZ = NaN
  let cursor = 0
  function begin(x: number, z: number) {
    cursor = 0
    const i = Math.floor(x / spanX),
      j = Math.floor(z / spanZ)
    if (i === lastX && j === lastZ) return
    lastX = i
    lastZ = j
    for (const g of groups) g.length = 0
    for (let v = j - zCount; v <= j + zCount; v++)
      for (let u = i - xCount; u <= i + xCount; u++) {
        const p = patch(u, v)
        if (p) groups[p.variant].push(p)
      }
  }
  function emit(
    cam: Float32Array,
    light: number,
    layer: number,
    all: boolean,
    draw: (first: number, count: number, instances: number, offset: number) => void,
  ) {
    // Beyond the 780 m window a whole drift is smaller than a shadow texel.
    if (layer >= 4) return 0
    const win = light + 8 + layer * 4
    const bound = cam[win + 2] / 2 + 30
    let submitted = 0
    for (let res = 0; res < 2; res++)
      for (let v = 0; v < groups.length; v++) {
        const start = cursor
        for (const p of groups[v]) {
          const dx = p.x - cam[0],
            dz = p.z - cam[2]
          const distance = dx * dx + dz * dz
          if (distance > 650 ** 2 || Number(distance >= 82 ** 2) !== res) continue
          if (!all) {
            if (layer < 0) {
              const axis = (n: number) => cam[n] * dx - cam[n + 1] * cam[1] + cam[n + 2] * dz
              const f = axis(12)
              if (
                Math.abs(axis(4)) > f * cam[7] + 32 * Math.hypot(1, cam[7]) ||
                Math.abs(axis(8)) > f * cam[11] + 32 * Math.hypot(1, cam[11])
              )
                continue
            } else {
              if (
                Math.abs(cam[light] * p.x + cam[light + 2] * p.z - cam[win]) > bound ||
                Math.abs(cam[light + 4] * p.x + cam[light + 6] * p.z - cam[win + 1]) > bound
              )
                continue
            }
          }
          const k = cursor++ * 8
          records[k] = p.x
          records[k + 1] = p.z
          records[k + 2] = p.c
          records[k + 3] = p.s
          records[k + 4] = p.sx
          records[k + 5] = p.sy
          records[k + 6] = p.sz
          records[k + 7] = layer
        }
        const count = cursor - start
        if (count) {
          const range = profiles[v].ranges[res]
          draw(range.first, range.count, count, start)
          submitted += (count * range.count) / 3
        }
      }
    return submitted
  }
  return {
    begin,
    emit,
    records,
    get data() {
      return records.subarray(0, 8 * cursor)
    },
  }
}

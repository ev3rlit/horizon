import { materialMap } from './material-sources'
import * as T from 'three/webgpu'
import { hash } from '../../packages/engine/src/terrain'
import { clamp } from '../../packages/engine/src/time'
import { alpineTuft } from './foliage'

// Orthographically project the very same blade triangles used at eye level.
// R is leaf height, G is blade tone, B is orientation and A is projected
// coverage. Empty texels contain no light. Linear mips filter all four
// moments together. No sky colour, soil pigment or sunlight is baked in.
function project(shapes: T.BufferGeometry[], overhead: boolean, side: number) {
  const pixels = new Uint8Array(side * side * 4)
  const depth = new Float32Array(side * side).fill(-Infinity)
  const columns = overhead ? 24 : 6
  const rows = overhead ? 24 : 5
  const span = overhead ? 7.6 : 3.98
  for (let i = 0; i < columns * rows; i++) {
    const random = (k: number) => hash(i, k, 8651)
    const a = random(2) * Math.PI * 2,
      co = Math.cos(a),
      si = Math.sin(a)
    const ox = (((i % columns) + 0.22 + 0.56 * random(3)) / columns) * span
    const oz = ((Math.floor(i / columns) + 0.07 + 0.86 * random(5)) / rows) * span
    const size = 0.72 + 0.46 * random(1)
    const shape = shapes[i % shapes.length]
    const v = shape.getAttribute('position'),
      uv = shape.getAttribute('uv'),
      faces = shape.index!.array
    const points = Array.from({ length: v.count }, (_, n) => {
      const x = ox + size * (co * v.getX(n) - si * v.getZ(n))
      const z = oz + size * (si * v.getX(n) + co * v.getZ(n))
      const y = size * v.getY(n)
      return {
        x: (x * side) / span,
        y: overhead ? (z * side) / span : ((y + 0.11) * side) / 1.57,
        z: overhead ? y : z,
        tone: uv.getX(n),
        h: uv.getY(n),
      }
    })
    for (let j = 0; j < faces.length; j += 3) {
      const a = points[faces[j]],
        b = points[faces[j + 1]],
        c = points[faces[j + 2]]
      if (a.tone >= 1 || b.tone >= 1 || c.tone >= 1) continue
      const dx = b.x - a.x,
        dy = b.y - a.y,
        ex = c.x - a.x,
        ey = c.y - a.y
      const cross = dx * ey - dy * ex
      if (Math.abs(cross) < 1e-6) continue
      const left = Math.ceil(Math.min(a.x, b.x, c.x)),
        right = Math.floor(Math.max(a.x, b.x, c.x))
      const top = Math.ceil(Math.min(a.y, b.y, c.y)),
        bottom = Math.floor(Math.max(a.y, b.y, c.y))
      const lean = (a.x + b.x - 2 * c.x) * 0.5
      for (let y = top; y <= bottom; y++)
        for (let x = left; x <= right; x++) {
          const u = ((x - a.x) * ey - (y - a.y) * ex) / cross
          const v = ((y - a.y) * dx - (x - a.x) * dy) / cross
          if (u < 0 || v < 0 || u + v > 1 || (!overhead && (x < 0 || x >= side || y < 0 || y >= side)))
            continue
          const p = ((x + side) % side) + ((y + side) % side) * side,
            w = 1 - u - v
          const z = a.z * w + b.z * u + c.z * v
          if (z < depth[p]) continue
          depth[p] = z
          pixels[4 * p] = Math.round(clamp(w * a.h + u * b.h + v * c.h) * 255)
          pixels[4 * p + 1] = Math.round(clamp(w * a.tone + u * b.tone + v * c.tone) * 255)
          pixels[4 * p + 2] = Math.round((0.5 + 0.5 * Math.tanh(((lean * span) / side) * 3)) * 255)
          pixels[4 * p + 3] = 255
        }
    }
  }
  return pixels
}

export function bladeViews(side = 512) {
  const shapes = Array.from({ length: 4 }, (_, i) => alpineTuft(i))
  const top = project(shapes, true, side)
  const cluster = project(shapes, false, side)
  shapes.forEach((s) => s.dispose())
  return { top, cluster }
}

// Patch relief survives after the individual blades fall below a pixel.
// Rasterise crowns into a periodic height field in metres. RG store the
// horizontal surface normal, B the relative plant height and A the gaps.
// Both the instance scale and the integrated lighting read this same field.
export const patchSpan = 29
export function crownField(size = 512) {
  const height = new Float32Array(size * size)
  const step = patchSpan / size
  for (let i = 0; i < 4700; i++) {
    const random = (k: number) => hash(i, k, 12242)
    const x = random(1) * size,
      y = random(2) * size
    const a = 1.64 + random(3) * 1.99
    const co = Math.cos(a),
      si = Math.sin(a)
    const r = (0.145 + 0.39 * random(4) ** 2) / step
    const minor = r * (0.47 + 0.45 * random(5))
    const h = 0.35 + 0.63 * random(6)
    for (let j = Math.ceil(y - r); j <= y + r; j++)
      for (let k = Math.ceil(x - r); k <= x + r; k++) {
        const dx = k - x,
          dy = j - y
        const u = (dx * co + dy * si) / r,
          v = (dy * co - dx * si) / minor
        const w = 1 - u * u - v * v
        if (w <= 0) continue
        const index = ((k + size) % size) + ((j + size) % size) * size
        height[index] = Math.max(height[index], h * w * (1.71 - 0.71 * w))
      }
  }
  const packed = new Uint8Array(size * size * 4)
  const at = (x: number, y: number) => height[((x + size) % size) + ((y + size) % size) * size]
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const k = (j * size + i) * 4
      const h = at(i, j)
      const dx = ((at(i - 1, j) - at(i + 1, j)) * 0.075) / step
      const dz = ((at(i, j - 1) - at(i, j + 1)) * 0.075) / step
      const scale = 127 / Math.sqrt(dx * dx + dz * dz + 1)
      packed[k] = Math.round(127.5 + dx * scale)
      packed[k + 1] = Math.round(127.5 + dz * scale)
      packed[k + 2] = Math.round(h * 255)
      packed[k + 3] = Math.round(clamp(h * 2.4) * 255)
    }
  return packed
}

export function grassAtlas() {
  const side = 512
  const { top, cluster } = bladeViews(side)
  function map(data: Uint8Array, repeat: boolean) {
    const t = new T.DataTexture(data, side, side, T.RGBAFormat)
    t.generateMipmaps = true
    t.magFilter = T.LinearFilter
    t.minFilter = T.LinearMipmapLinearFilter
    if (repeat) t.wrapS = t.wrapT = T.RepeatWrapping
    t.anisotropy = 4
    t.needsUpdate = true
    return materialMap(t)
  }
  const mat = map(top, true)
  const fin = map(cluster, false)
  const patch = map(crownField(side), true)
  return {
    mat,
    fin,
    patch,
    dispose() {
      mat.dispose()
      fin.dispose()
      patch.dispose()
    },
  }
}

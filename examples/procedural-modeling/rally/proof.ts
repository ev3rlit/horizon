// Independent CPU diagnostic for a machine without an available graphics device.
// Project actual artifact triangles with a reciprocal depth buffer. Never a GPU acceptance image.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { Matrix3, Vector3, Quaternion } from 'three'
import { matrix, base, type State, type Car } from './parts'
import { buildCar } from './car'
import { paint, textures } from './paint'
import { camera, type Shot } from './camera'

export function proof(car: Car, s: State, shot: Shot, width = 1280, height = 720) {
  const png = new PNG({ width, height }),
    depth = new Float32Array(width * height),
    pane = depth.slice()
  const eye = camera(shot)
  const q = new Quaternion(...eye.rotation).invert(),
    origin = new Vector3(...eye.position)
  const f = (0.5 * height) / Math.tan(eye.fov / 2)
  const out = png.data
  const key = new Vector3(-0.4, 1, 0.3).normalize(),
    normal = new Vector3(),
    light = new Vector3(),
    ray = new Vector3()
  const color = (d: number) => Math.min(255, Math.round(270 * Math.sqrt(d / (1 + d * 0.8))))
  for (let i = 0; i < depth.length; i++) {
    const x = (i % width) / width - 0.5,
      y = Math.floor(i / width) / height
    const tone = 190 - 42 * y - 89 * Math.exp(-10 * x * x - 110 * (y - 0.72) ** 2)
    out[4 * i] = tone
    out[4 * i + 1] = tone + 2
    out[4 * i + 2] = tone + 5
    out[4 * i + 3] = 255
  }
  const number = textures()[0]
  const objects = car
    .artifact(s)
    .instances.map((i) => ({ item: i, p: paint(i, s) }))
    .sort((a, b) => Number(a.p.program === 'glass') - Number(b.p.program === 'glass'))
  for (const { item, p } of objects) {
    const { indices, positions, normals, uvs } = item.mesh
    const glass = p.program === 'glass'
    const m = matrix(item.matrix),
      nm = new Matrix3().getNormalMatrix(m)
    const points = Array.from({ length: positions.length / 3 }, (_, i) => {
      const v = new Vector3()
        .fromArray(positions, i * 3)
        .applyMatrix4(m)
        .sub(origin)
        .applyQuaternion(q)
      const iz = -1 / v.z
      return {
        x: width * 0.5 + f * v.x * iz,
        y: height * 0.5 - f * v.y * iz,
        iz,
        n: new Vector3()
          .fromArray(normals, 3 * i)
          .applyMatrix3(nm)
          .normalize(),
        u: uvs?.[i * 2] ?? 0,
        v: uvs?.[i * 2 + 1] ?? 0,
      }
    })
    for (let k = 0; k < indices.length; k += 3) {
      const a = points[indices[k]],
        b = points[indices[k + 1]],
        c = points[indices[k + 2]]
      if (Math.min(a.iz, b.iz, c.iz) <= 0 || Math.max(a.iz, b.iz, c.iz) > 50) continue
      const dx = b.x - a.x,
        dy = b.y - a.y,
        ex = c.x - a.x,
        ey = c.y - a.y,
        det = dx * ey - dy * ex
      if (!det) continue
      const left = Math.max(0, Math.ceil(Math.min(a.x, b.x, c.x))),
        right = Math.min(width - 1, Math.max(a.x, b.x, c.x))
      const bottom = Math.min(height - 1, Math.max(a.y, b.y, c.y))
      for (let y = Math.max(0, Math.ceil(Math.min(a.y, b.y, c.y))); y <= bottom; y++)
        for (let x = left; x <= right; x++) {
          let v = ((x - a.x) * ey - (y - a.y) * ex) / det,
            w = ((y - a.y) * dx - (x - a.x) * dy) / det,
            u = 1 - v - w
          if (u < 0 || v < 0 || w < 0) continue
          const h = y * width + x,
            z = a.iz * u + b.iz * v + c.iz * w
          if (z <= depth[h] || (glass && pane[h] >= z)) continue
          if (glass) pane[h] = z
          else depth[h] = z
          u *= a.iz / z
          v *= b.iz / z
          w *= c.iz / z
          normal.copy(a.n).multiplyScalar(u).addScaledVector(b.n, v).addScaledVector(c.n, w).normalize()
          ray
            .set(x - width / 2, height / 2 - y, -f)
            .normalize()
            .applyQuaternion(new Quaternion(...eye.rotation))
          if (normal.dot(ray) > 0) normal.negate()
          light.copy(ray).reflect(normal)
          const edge = (1 + normal.dot(ray)) ** 4
          const d = 0.4 + 0.96 * Math.max(0, normal.dot(key)) + 0.12 * normal.y
          const r = p.roughness ?? 0.5,
            metal = p.metallic ?? 0
          const window = (a: number, b: number, k: number) =>
            Math.max(0, Math.min(1, 0.5 + (b - Math.abs(a)) / (r * r * k + 0.02)))
          const shine =
            0.045 +
            0.46 * Math.max(0, light.y) +
            window(light.x - 0.24, 0.19, 1) * Math.max(0, light.y) * 3 +
            window(light.y - 0.23, 0.065, 1) * Math.abs(light.x) * 2 +
            window(light.y - 0.47, 0.13, 1) * Math.abs(light.z) * 2
          const t =
            4 *
            (Math.max(0, Math.min(511, Math.floor((u * a.u + v * b.u + w * c.u) * 512))) +
              512 * Math.max(0, Math.min(511, Math.floor((u * a.v + v * b.v + w * c.v) * 512))))
          for (let j = 0; j < 3; j++) {
            const albedo = p.textures ? (number.pixels[t + j] / 255) ** 2.2 : p.baseColor![j]
            const value =
              albedo * (d * (1 - metal) + metal * shine) + (0.036 + edge * 0.26) * shine * (1 - r) ** 2
            const o = h * 4 + j
            out[o] = glass
              ? Math.min(255, out[o] * 0.68 + color(0.027 * shine + edge * 0.13))
              : color(value)
          }
        }
    }
  }
  return PNG.sync.write(png)
}
if (import.meta.main) {
  const car = buildCar()
  for (const shot of ['Bfront', 'Brear', 'Dseat', 'Dlamp', 'Dtire'] as const)
    writeFileSync(
      join(process.argv[2], shot + '.png'),
      proof(car, { ...base, door: shot === 'Dseat' ? 65 : 0 }, shot),
    )
}

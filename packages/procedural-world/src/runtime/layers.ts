import { geometry, type Geometry, type Vector } from 'everlight-engine/geometry'
import { attempt, type Result } from 'everlight-engine/result'
import type { DriveGround, Support } from './vehicle.js'
import { reject } from './stream.js'

type Patch = { mesh: Geometry; surface: string }
type Face = { mesh: Geometry; surface: string; normal: Vector }
type Layers = Required<Pick<DriveGround, 'layers' | 'wheelSamples'>>
const cell = (v: number) => Math.floor(v / 16)
const cross = (x: number, z: number, u: number, v: number) => x * v - z * u

/** Index sparse world-space approach ramps or bridge decks. The generated terrain has
 * its own height queries. Every ray hit retains the original geometry and face keys. */
export function meshLayers(patches: readonly Patch[]): Result<Layers> {
  return attempt(
    () => {
      const index = new Map<string, Face[]>()
      let cells = 0
      function region(x0: number, z0: number, x1: number, z1: number, each: (key: string) => void) {
        if (![x0, z0, x1, z1].every((v) => Number.isFinite(v) && Math.abs(v) <= 8192))
          reject('contact', 'bounds')
        for (let i = cell(x0); i <= cell(x1); i++)
          for (let j = cell(z0); j <= cell(z1); j++) each(i + ',' + j)
      }
      const keys = new Set<string>()
      for (const { mesh: g, surface } of patches) {
        if (!surface || keys.has(g.key)) reject('contact', 'mesh')
        keys.add(g.key)
        for (let i = 0; i < g.faceKeys.length; i++) {
          const source = geometry.triangle(g, i)
          const { a, b, c, pointKeys, cornerKeys, face } = source
          const mesh = geometry.create({
            key: g.key,
            topology: g.topology,
            revision: g.revision,
            space: g.space,
            positions: [a, b, c],
            corners: [0, 1, 2],
            pointKeys,
            cornerKeys,
            faceKeys: [face],
          })
          const { normal } = geometry.follow(geometry.anchor(0, [1, 0, 0], 0, mesh), mesh)
          if (normal[1] * g.winding[i] <= 1e-9) continue
          const record = { mesh, surface, normal: normal.map((v) => v * g.winding[i]) }
          const { min, max } = mesh.bounds
          region(min[0], min[2], max[0], max[2], (key) => {
            if (++cells > 262144) reject('budget', 'support')
            let bucket = index.get(key)
            if (!bucket) index.set(key, (bucket = []))
            bucket.push(record)
          })
        }
      }
      const layers: Layers['layers'] = (x, z) => {
        const found: Support[] = []
        const candidates = index.get(cell(x) + ',' + cell(z))
        if (!candidates) return found
        for (const { mesh, surface, normal } of candidates) {
          const { min, max } = mesh.bounds
          if (x < min[0] || x > max[0] || z < min[2] || z > max[2]) continue
          const hit = geometry.raycast([x, max[1] + 1, z], [0, -1, 0], mesh)
          if (hit)
            found.push({
              height: hit.position[1],
              normal: [normal[0], normal[1], normal[2]],
              surface,
              key: [mesh.key, hit.face],
              anchor: hit.anchor,
            })
        }
        return found
      }
      const wheelSamples: Layers['wheelSamples'] = (x, z, fx, fz, r) => {
        const samples = new Set<number>(),
          candidates = new Set<Face>()
        const h = r / 2
        region(x - h, z - h, x + h, z + h, (key) =>
          index.get(key)?.forEach((face) => candidates.add(face)),
        )
        for (const { mesh, normal: n } of candidates) {
          const { min, max } = mesh.bounds
          if (x + h < min[0] || x - h > max[0] || z + h < min[2] || z - h > max[2]) continue
          const gradient = -(n[0] * fx + n[2] * fz) / n[1]
          const tangent = (r * gradient) / Math.hypot(1, gradient)
          if (Math.abs(tangent) < h) samples.add(tangent)
          for (let j = 0; j < 3; j++) {
            const a = mesh.positions[j],
              b = mesh.positions[(j + 1) % 3]
            const dx = b[0] - a[0],
              dz = b[2] - a[2]
            const det = cross(fx, fz, dx, dz)
            if (Math.abs(det) < 1e-12) continue
            const u = cross(a[0] - x, a[2] - z, fx, fz) / det
            const distance = cross(a[0] - x, a[2] - z, dx, dz) / det
            if (u < 0 || u > 1 || Math.abs(distance) > h) continue
            // Probe both sides too. Rounding at a shared edge can put the ray on either face.
            samples.add(distance)
            if (distance < h - 1e-8) samples.add(distance + 1e-8)
            if (distance > 1e-8 - h) samples.add(distance - 1e-8)
          }
        }
        return [...samples]
      }
      return { layers, wheelSamples }
    },
    'compile',
    'pw.contact',
  )
}

import * as T from 'three/webgpu'
import { float, mix, smoothstep, texture, vec2 } from 'three/tsl'
import type { V2 } from './light'

// A planar slice through the actual arch, stacks and pinned scan hulls.
// This prevents camera-facing depth edges from becoming the only white
// water, and lets a breaking wave travel around the far side of a rock.
const pitch = 0.375,
  nx = 1024,
  nz = 1536,
  xmax = (nx * pitch) / 2,
  zmax = 49
const zmin = zmax - nz * pitch,
  range = 16
export function breakerMap(level: number) {
  const bytes = new Uint8Array(nx * nz).fill(255)
  const data = new T.DataTexture(bytes, nx, nz, T.RedFormat)
  data.name = 'Metres from surf line'
  data.minFilter = data.magFilter = T.LinearFilter
  let count = 0
  const contacts: number[] = []
  const a = new T.Vector3(),
    b = new T.Vector3(),
    c = new T.Vector3()
  const p = new T.Vector3(),
    q = new T.Vector3()
  function between(u: T.Vector3, v: T.Vector3, out: T.Vector3) {
    return out.lerpVectors(u, v, (level - u.y) / (v.y - u.y))
  }
  function edge(u: T.Vector3, v: T.Vector3, w: T.Vector3) {
    between(u, v, p)
    between(u, w, q)
    const steps = Math.max(
      1,
      Math.ceil((Math.max(Math.abs(q.x - p.x), Math.abs(q.z - p.z)) * 2) / pitch),
    )
    for (let i = 0; i <= steps; i++) {
      const f = i / steps
      const x = Math.floor((p.x + (q.x - p.x) * f + xmax) / pitch)
      const z = Math.floor((p.z + (q.z - p.z) * f - zmin) / pitch)
      if (x < 0 || x >= nx || z < 0 || z >= nz) continue
      if (bytes[z * nx + x]) {
        const at = z * nx + x
        count++
        bytes[at] = 0
        contacts.push(at)
      }
    }
  }
  function include(g: T.BufferGeometry, transform?: T.Matrix4) {
    const points = g.attributes.position,
      index = g.index?.array
    const n = index?.length ?? points.count
    const read = (point: T.Vector3, i: number) => {
      point.fromBufferAttribute(points, index ? index[i] : i)
      if (transform) point.applyMatrix4(transform)
      return point.y < level
    }
    for (let i = 0; i < n; i += 3) {
      const A = read(a, i),
        B = read(b, i + 1),
        C = read(c, i + 2)
      if (A === B && B === C) continue
      if (B === C) edge(a, b, c)
      else if (A === C) edge(b, a, c)
      else edge(c, a, b)
    }
  }
  function bake() {
    // Two bounded chamfer sweeps. The shader modulates breaker width
    // by local wave energy in metres. No screen-space edge tracing.
    const d = Math.round((pitch * 255) / range),
      diag = Math.round(d * Math.SQRT2)
    for (const s of [1, -1]) {
      for (let z = s === 1 ? 1 : nz - 2; z >= 1 && z < nz - 1; z += s)
        for (let x = s === 1 ? 1 : nx - 2; x >= 1 && x < nx - 1; x += s) {
          const p = z * nx + x,
            f = p - s * nx
          bytes[p] = Math.min(
            bytes[p],
            bytes[p - s] + d,
            bytes[f] + d,
            bytes[f - 1] + diag,
            bytes[f + 1] + diag,
          )
        }
    }
    data.needsUpdate = true
  }
  return {
    include,
    bake,
    get count() {
      return count
    },
    forEachImpact(visit: (x: number, z: number) => void) {
      for (const at of contacts) {
        // Skip sheltered interstices between projections of neighbouring
        // stones, which have no fetch in the incident wave direction.
        if (bytes[at - nx * 3] < 10) continue
        visit(((at % nx) + 0.5) * pitch - xmax, (Math.floor(at / nx) + 0.5) * pitch + zmin)
      }
    },
    sample(xz: V2) {
      const uv = xz.sub(vec2(-xmax, zmin)).div(vec2(nx * pitch, nz * pitch))
      const edge = uv.sub(0.5).abs()
      return mix(
        texture(data, uv).r.mul(range),
        float(range),
        smoothstep(0.46, 0.498, edge.x.max(edge.y)),
      )
    },
    dispose() {
      data.dispose()
    },
  }
}
export type BreakerMap = ReturnType<typeof breakerMap>

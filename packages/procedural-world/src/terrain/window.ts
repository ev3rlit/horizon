import { axis, compileField, lattice, scalarField, space } from 'everlight-engine/field'
import {
  createRaster,
  moveGroundWindow,
  planGround,
  sampleRaster,
  type GroundWindow,
  type Raster,
} from '@everlight/rendering/features'
import { clamp, read, fail } from './roads.js'
import type { Graded } from './grade.js'

export function detailWindows(surface: Graded, spec: GroundWindow) {
  const domain = space(spec.space, 'm')
  const { raster, visible } = surface
  const window = (x: number, z: number, revision = 1) => moveGroundWindow(spec, x, z, revision)
  let previous: Raster | undefined
  function detail(x: number, z: number, revision = 1) {
    const location = window(x, z, revision)
    const {
      centerXZ: [cx, cz],
      cells,
      stepM,
    } = location
    const n = cells + 1,
      ox = cx - (cells * stepM) / 2,
      oz = cz - (cells * stepM) / 2
    const residual = (x: number, z: number, base: number) => {
      const delta = visible(x, z) - base
      if (!Number.isFinite(delta)) fail('contact', 'invalid residual', 'terrain')
      return clamp(delta, -1, 1)
    }
    if (previous) {
      const dx = (ox - previous.origin[0]) / stepM,
        dz = (oz - previous.origin[1]) / stepM
      if (!dx && !dz) return previous
      // Each lattice sample depends on the world position and this immutable
      // surface alone. Never copy the renderer's view-dependent border fade.
      if (Number.isInteger(dx) && Number.isInteger(dz) && Math.abs(dx) < n && Math.abs(dz) < n) {
        const data = new Float32Array(n * n)
        const l = Math.max(0, -dx),
          r = Math.min(n, n - dx)
        for (let j = 0; j < n; j++) {
          const from = j + dz,
            z = oz + j * stepM
          const overlaps = from >= 0 && from < n
          if (overlaps) data.set(previous.data.subarray(from * n + l + dx, from * n + r + dx), j * n + l)
          for (let i = 0; i < n; i++) {
            if (overlaps && i === l) {
              i = r - 1
              continue
            }
            const x = ox + i * stepM,
              base = sampleRaster(raster, x, z)
            data[j * n + i] = base + residual(x, z, base) - base
          }
        }
        return (previous = createRaster({ columns: n, rows: n, spacing: stepM, origin: [ox, oz] }, data))
      }
    }
    const crop = (c: number, k: number) =>
      clamp(
        Math.round(c / 128) * 128,
        raster.origin[k] + 128,
        raster.origin[k] + raster.spacing * (raster.columns - 1) - 128,
      )
    const grid = (cx: number, cz: number, n: number, step: number, fine: boolean) => {
      const line = (c: number) => axis(c - (n * step) / 2, c + (n * step) / 2, n + 1)
      const values = Array.from({ length: (n + 1) ** 2 }, (_, k) => {
        const x = cx + ((k % (n + 1)) - n / 2) * step,
          z = cz + (Math.floor(k / (n + 1)) - n / 2) * step
        const base = sampleRaster(raster, x, z)
        if (!fine) return base
        // A separate engineered surface carries vertical discontinuities.
        return base + residual(x, z, base)
      })
      return compileField(
        scalarField(lattice(domain, line(cx), line(cz)), 'm', values, { edge: 'clamp' }),
      )
    }
    const base = grid(crop(cx, 0), crop(cz, 1), 64, raster.spacing, false)
    const fine = grid(cx, cz, cells, stepM, true)
    const cut = read(planGround({ base, fine, window: location, relief: 1 }))
    return (previous = createRaster(
      { columns: cells + 1, rows: cells + 1, spacing: stepM, origin: cut.originXZ },
      Float32Array.from(cut.detail.ir.values),
    ))
  }
  return { window, detail }
}

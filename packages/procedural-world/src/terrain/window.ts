import { axis, compileField, lattice, scalarField, space } from 'everlight-engine/field'
import {
  createRaster,
  moveGroundWindow,
  planGround,
  sampleRaster,
  type GroundWindow,
} from '@everlight/rendering/features'
import { clamp, read, fail } from './roads.js'
import type { Graded } from './grade.js'

export function detailWindows(surface: Graded, spec: GroundWindow) {
  const domain = space(spec.space, 'm')
  const { raster, visible } = surface
  const window = (x: number, z: number, revision = 1) => moveGroundWindow(spec, x, z, revision)
  function detail(x: number, z: number, revision = 1) {
    const location = window(x, z, revision)
    const {
      centerXZ: [cx, cz],
      cells,
      stepM,
    } = location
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
        const delta = visible(x, z) - base
        if (!Number.isFinite(delta)) fail('contact', 'invalid residual', 'terrain')
        return base + clamp(delta, -1, 1)
      })
      return compileField(
        scalarField(lattice(domain, line(cx), line(cz)), 'm', values, { edge: 'clamp' }),
      )
    }
    const base = grid(crop(cx, 0), crop(cz, 1), 64, raster.spacing, false)
    const fine = grid(cx, cz, cells, stepM, true)
    const cut = read(planGround({ base, fine, window: location, relief: 1 }))
    return createRaster(
      { columns: cells + 1, rows: cells + 1, spacing: stepM, origin: cut.originXZ },
      Float32Array.from(cut.detail.ir.values),
    )
  }
  return { window, detail }
}

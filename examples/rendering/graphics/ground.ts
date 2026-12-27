import { axis, compileField, lattice, scalarField, space, type FieldPlan } from 'everlight-engine/field'
import type { Result } from 'everlight-engine/result'
import * as f from '@everlight/rendering/features'
import {
  color,
  field,
  layer,
  mapping,
  mask,
  point,
  surface,
  texture,
  defineMaterial,
} from '@everlight/rendering/material'
import { route } from './route'

export function take<T>(result: Result<T>) {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}

const ground = space('road', 'm')
const fine: f.GroundWindow = {
  space: 'road',
  revision: 1,
  centerXZ: [0, 0],
  cells: 64,
  stepM: 0.25,
  edgeCells: 4,
  protectedRadiusM: 6.8,
}
const size = [129, 129] as const
function heights(
  x: number,
  z: number,
  count: number,
  step: number,
  at: (x: number, z: number) => number,
) {
  const line = (c: number) => axis(c, c + (count - 1) * step, count)
  const samples = Array.from({ length: count * count }, (_, i) =>
    at(x + (i % count) * step, z + Math.floor(i / count) * step),
  )
  return compileField(scalarField(lattice(ground, line(x), line(z)), 'm', samples, { edge: 'clamp' }))
}
function raster({
  ir: {
    lattice: { x, z },
    values,
  },
}: FieldPlan) {
  return f.createRaster(
    {
      columns: x.count,
      rows: z.count,
      origin: [x.min, z.min],
      spacing: (x.max - x.min) / (x.count - 1),
    },
    Float32Array.from(values),
  )
}

const bedAt = (x: number, z: number) =>
  Math.max(0, Math.abs(x) - 6) *
  (0.33 + 0.18 * Math.sin(x * 0.19 + z * 0.12) + 0.12 * Math.cos(z * 0.34 - x * 0.13))
function crest(x: number, z: number) {
  const distance = Math.abs(x)
  if (distance < 2.75) return 0
  if (distance <= 4.5) return Math.min(1, (distance - 2.75) * 2) / 16
  return 0.045 * Math.sin(z * 5) * Math.cos(x * 4)
}

/** Reuse each published pair. The input tape is prepared outside GPU timing. */
export function groundTape() {
  const base = heights(-128, -176, 129, 2, bedAt)
  const bed = raster(base)
  const original = f.groundOf(bed, { filter: 'linear' })
  const masks = take(
    f.deriveGroundMasks(
      {
        bed,
        moisture: f.createRaster(
          bed,
          bed.data.map((_, i) => 0.55 + 0.38 * Math.sin((i % 129) * 0.66 + Math.floor(i / 129) * 0.43)),
        ),
      },
      { slope: [0, 0.9], curvature: [-0.12, 0.12], wetness: [0, 4] },
    ),
  )
  const rule = take(
    f.compileScatter({
      id: 'gravel',
      mesh: 'box',
      surface: 'granite',
      seed: route.seed,
      revision: 1,
      spacing: 1.05,
      density: 0.42,
      minDistance: 0.45,
    }),
  )
  const gravel = take(rule.place({ minX: -9, maxX: 9, minZ: -116, maxZ: 8 }, { ground: original }))
    .filter((item) => Math.abs(item.position![0]) > 5)
    .map((item, i) => ({
      ...item,
      scale: [0.18 + (i % 4) * 0.06, 0.16 + (i % 5) * 0.038, 0.3] as const,
    }))
  let window = fine
  let offset: f.Raster
  function advance(z: number, seq: number) {
    if (seq) window = f.moveGroundWindow(window, 0, z, seq + 1)
    const center = window.centerXZ[1]
    const detail = heights(-8, center - 8, 65, 0.25, (x, z) => original.height(x, z) + crest(x, z))
    const cut = take(f.planGround({ base, fine: detail, window, relief: 0.1 }))
    offset = raster(cut.detail)
    if (cut.maxOffsetM < 0.062499 || cut.maxOffsetM > 0.063) throw Error('Invalid detail field')
    return { center, revision: cut.revision }
  }
  const rasters = { 'terrain.heights': bed, 'ground.offset': () => offset, 'ground.masks': masks }
  return { gravel, advance, rasters }
}

export function road() {
  const at = point.world()
  const grain = field.fbm({ at, size: 0.42, octaves: 4, seed: route.seed })
  const sand = surface.of({
    color: color.ramp(grain, [
      [-0.55, color.hex('#201e20')],
      [0.55, color.hex('#63584a')],
    ]),
    roughness: 0.84,
  })
  const taps = mapping.triplanar({ size: 1.2, sharpness: 5 })
  const rock = surface.of({
    color: color.hex('#4b5056'),
    roughness: texture.channel('metallicRoughness', 'g', taps, 0.66),
  })
  const dry = surface.layers(
    sand,
    layer(rock, mask.slot('ground.slope')),
    layer(sand, mask.multiply(mask.slope(), mask.slot('ground.curvature'))),
  )
  return [
    f.groundDocument({ size, quads: 16, refinement: 3, filter: 'linear', relief: 0.1 }, fine),
    f.groundMaskDocument(size),
    f.terrainMaterial(defineMaterial('soil', surface.wet(dry, mask.slot('environment.wetness')))),
    f.terrainShadows({ cascades: 2 }),
  ] as const
}

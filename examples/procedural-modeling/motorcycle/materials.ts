import { color, defineMaterial, field, point, slope, surface } from '@everlight/rendering/material'

// Metres in the part's own frame. The dye and the roughness follow the same creases.
const at = point.object({ shared: true })
const dye = field.fbm({ at, size: 0.029, seed: 81, octaves: 4 })
const hide = point.stretch(at, [0.84, 1, 1.14])
const pebbles = field.cells({ at: hide, size: 0.00285, seed: 17 })
const crown = field.smooth(pebbles.edge, 0, 0.18)
const grain = field.fbm({ at: hide, size: 0.0016, seed: 97, octaves: 3 })
const wear = field.clamp(field.add(0.38, field.multiply(0.31, dye), field.multiply(0.22, crown)))
export const saddle = surface.detail(
  surface.of({
    color: color.scale(
      color.mix(color.hex('#67301c'), color.hex('#b56a43'), wear),
      field.add(0.92, field.multiply(0.15, pebbles.random()), field.multiply(0.12, grain)),
    ),
    roughness: field.clamp(
      field.add(0.63, field.multiply(-0.25, wear), field.multiply(0.11, grain)),
      0.32,
      0.78,
    ),
  }),
  slope.over(slope.of(crown, 0.000085), slope.of(grain, 0.000065)),
)

export const welt = surface.detail(
  surface.of({
    color: color.mix(color.hex('#25110c'), color.hex('#512412'), wear),
    roughness: field.add(0.36, field.multiply(0.08, dye)),
  }),
  slope.of(grain, 0.000052),
)
const fibre = field.fbm({ at: point.stretch(at, [1, 1, 0.42]), size: 0.0011, seed: 9, octaves: 2 })
export const thread = surface.detail(
  surface.of({
    color: color.scale(color.hex('#e7c390'), field.add(0.95, field.multiply(0.23, fibre))),
    roughness: 0.77,
  }),
  slope.of(fibre, 0.00007),
)
export const upholstery = { saddle: 'emberSaddle', leather: 'emberWelt', thread: 'emberThread' } as const
export const upholsteryMaterials = [
  defineMaterial(upholstery.saddle, saddle, { doubleSided: true }),
  defineMaterial(upholstery.leather, welt, { doubleSided: true }),
  defineMaterial(upholstery.thread, thread, { doubleSided: true }),
] as const

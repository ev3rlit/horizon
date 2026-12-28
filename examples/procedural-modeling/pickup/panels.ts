import { ease, mix } from './forming'
import type { Layout } from './parameters'

export const outer = ['sill', 'half', 'radius', 'archGap', 'crown', 'flare'] as const
type Skin = Pick<Layout, 'half' | 'sill' | 'crown'>
export type Arch = Pick<Layout, 'radius' | 'archGap' | 'flare'>
export function flareWidth(d: Arch) {
  return d.radius + d.archGap * 0.52 + 52
}
const bell = (v: number) => Math.exp(-v * v)
// Both the regular side pressing and the corner tool sample this same transverse
// section. Distance to the axle is local, independent of the length of the bed.
export function skinWidth(
  d: Skin,
  y: number,
  station: number,
  upper: number,
  waist: number,
  corner: number,
  bed: boolean,
  arch: Arch | undefined,
) {
  const h = y - d.sill
  let muscle = 0
  if (arch) {
    const dy = h / (arch.radius * 2 + arch.archGap + 52 - d.sill),
      dz = station / flareWidth(arch)
    const distance = (Math.abs(dz) ** 2.65 + Math.abs(dy) ** 2.65) ** (1 / 2.65)
    muscle = (arch.flare + 9) * (1 - ease((distance - 0.97) / 0.53)) * (1 - ease((y - waist + 90) / 100))
  }
  const relief =
    d.crown *
    (0.58 * bell((y - waist + 30) / 147) - 0.47 * bell((h - 129) / 76) + 0.21 * bell((h - 65) / 23))
  const lower = d.half - 6 + relief + muscle - 29 * (1 - ease(h / 60)) - corner
  const crease = 9 * bell((y - waist) / 24) - 7 * bell((y - waist + 45) / 32)
  return mix(
    lower + crease,
    d.half - (bed ? 19 : 63) - corner,
    ease((y - upper + (bed ? 59 : 86)) / (bed ? 59 : 86)),
  )
}

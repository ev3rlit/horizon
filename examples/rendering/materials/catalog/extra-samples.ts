import { optics } from './spectra'
import { materialOpticalMedium, type MaterialTransfer } from '@everlight/rendering/material'
import type { RGB } from './types'

type Region = MaterialTransfer['regions'][number]
type Medium = Region['material']
type Layer = MaterialTransfer['layers'][number]
type Treatment = {
  name: string
  op: string
  sizeM: number
  amount: number
  options: Record<string, unknown>
}
export type Sample = {
  color: RGB
  speck: RGB
  accent: RGB
  pitch: [number, number]
  depthM: number
  roughness: number
  accentRoughness: number
  metal?: number
  accentMetal?: number
  detail?: number
  finish?: number
  angle?: number
  secondAngle?: number
  treatments?: Treatment[]
  layers?: Layer[]
  regions?: Region[]
  motion?: MaterialTransfer['motion']
}
type Experiment = { base: Sample; states: Record<string, Partial<Sample>> }
const rgb = (hex: string): RGB => {
  const c = (i: number) => {
    const s = parseInt(hex.slice(i, i + 2), 16) / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return [c(0), c(2), c(4)]
}
const trio = (x: number): RGB => [x, x, x]
function surface(
  color: string,
  speck: string,
  accent: string,
  roughness: number,
  accentRoughness: number,
  aMm: number,
  bMm: number,
  depthUm: number,
): Sample {
  return {
    color: rgb(color),
    speck: rgb(speck),
    accent: rgb(accent),
    roughness,
    accentRoughness,
    pitch: [aMm / 1000, bMm / 1000],
    depthM: depthUm / 1e6,
  }
}
const treatment = (
  op: string,
  name: string,
  mm: number,
  amount: number,
  options: Record<string, unknown> = {},
): Treatment => ({ op, name, sizeM: mm / 1000, amount, options })
const conductor = (metal: 'Au' | 'Ag' | 'Cu' | 'brass' | 'Ti', oxideNm = 0): Medium => ({
  ...materialOpticalMedium(optics[metal]),
  ...(oxideNm ? { film: { thicknessNm: oxideNm, ior: 2.24 } } : {}),
})
const axis = (angle: number, roughness = 0.26): Layer => ({
  kind: 'anisotropic',
  weight: 0.64,
  roughness,
  axis: [Math.cos(angle), Math.sin(angle)],
})
const coat = (weight: number, roughness = 0.18): Layer => ({ kind: 'coat', weight, roughness })
const diffusion = (radiusMm: number, thicknessMm: number, weight = 0.65): Layer => ({
  kind: 'subsurface',
  weight,
  radiusM: radiusMm / 1000,
  thicknessM: thicknessMm / 1000,
})
const crown: Medium = materialOpticalMedium(optics.Crown)
const glass: Medium = { ior: trio(1.52), absorptionPerM: [1.2, 0.6, 0.9] }
const tint: Medium = { ior: trio(1.515), absorptionPerM: [102, 29, 61] }
const water: Medium = materialOpticalMedium(optics.Water)
const liquid: Medium = { ior: trio(1.37), absorptionPerM: [2.6, 14, 34] }
const acrylic: Medium = { ior: trio(1.49), absorptionPerM: [0.58, 0.37, 0.64] }
const diamond: Medium = materialOpticalMedium(optics.Diamond)
const sphere = (
  id: string,
  radiusM: number,
  material: Medium,
  centerM: RGB = [0, 0, 0],
  levelM?: number,
): Region => ({
  id,
  material,
  centerM,
  shape: { kind: 'sphere', radiusM, ...(levelM === undefined ? {} : { levelM }) },
})
const slab = (
  id: string,
  thicknessM: number,
  material: Medium,
  z = 0,
  normal: RGB = [0, 0, 1],
): Region => ({
  id,
  material,
  centerM: [0, 0, z],
  shape: { kind: 'slab', normal, thicknessM },
})
const sheet = (d: number, m: Medium) => [slab('sheet', d, m)]
const facets = (material: Medium, pavilionM = 0.011): Region[] => [
  {
    id: 'crystal',
    centerM: [0, 0, 0],
    shape: { kind: 'facets', radiusM: 0.012, table: 0.54, crownM: 0.004, pavilionM, sides: 8 },
    material,
  },
]
const quartz = (z: number) => [
  sphere('quartz', 0.017, { ior: trio(1.55) }),
  sphere('inclusion', 0.002, { ior: trio(1.7), absorptionPerM: [120, 360, 940] }, [0.001, 0, z]),
]
function bottle(innerM = 0.038, levelM?: number) {
  return [
    sphere('shell', 0.041, glass),
    sphere('cavity', innerM, { ior: trio(1) }),
    ...(levelM === undefined ? [] : [sphere('liquid', innerM, liquid, [0, 0, 0], levelM)]),
  ]
}
const brass = conductor('brass')
const titanium = (nm: number) => sheet(0.006, conductor('Ti', nm))
const patina = (amount: number) =>
  treatment('oxidation', 'oxide', 27, amount, { color: '#4f9784', roughness: 0.78 })
const contact = (amount: number) =>
  treatment('fingerprint', 'contact', 21, amount, { color: '#efbf69', roughness: 0.08 })
const finger = treatment('fingerprint', 'prints', 21, 0.37, { roughness: 0.38, color: '#c7cec9' })
const frost = treatment('pore', 'etch', 0.25, 0.24, { color: '#dededa', depthM: 0.000003 })
const pores = treatment('pore', 'pores', 0.39, 0.51, {
  depthM: 0.000056,
  color: '#713825',
  roughness: 0.69,
})
const creases = treatment('crack', 'creases', 7, 0.25, {
  widthM: 0.00006,
  depthM: 0.000046,
  color: '#773d31',
  roughness: 0.61,
})
const oil = (nm: number) => sheet(0.04, { ...water, film: { ior: 1.475, thicknessNm: nm } })
const waves = (depthM: number, turbidity = 0) =>
  sheet(depthM, { ...water, scatteringPerM: trio(turbidity), asymmetry: 0.6 })
const scratch = treatment('microScratch', 'scratches', 0.76, 0.64, {
  color: '#e2bc57',
  depthM: 0.000007,
})
const mold = treatment('fiber', 'mouldLine', 1.3, 0.31, { depthM: 0.000014, color: '#5d8790' })
const resinCrack = treatment('fracture', 'cracks', 26, 0.7, {
  widthM: 0.00034,
  color: '#3e180e',
  depthM: 0.00012,
})
// The table-backed media pin n and k. Layer thicknesses, the remaining media and
// artistic controls are authored values. A pane is a crown-glass coupon, not a bottle.
export const samples: Readonly<Record<string, Experiment>> = {
  gold: {
    base: {
      ...surface('f4c353', 'ffda79', 'e9af4c', 0.24, 0.1, 1.22, 0.31, 36),
      metal: 1,
      regions: sheet(0.005, conductor('Au')),
    },
    states: {
      cast: {},
      mirror: { roughness: 0.055, depthM: 0.000001, finish: 0.08 },
      scratched: { treatments: [scratch] },
      yellowPaint: { metal: 0, regions: [] },
    },
  },
  silver: {
    base: {
      ...surface('e2e1de', 'fcfaf4', 'c7c5c2', 0.096, 0.26, 0.27, 43, 3),
      metal: 1,
      layers: [axis(0)],
      regions: sheet(0.004, conductor('Ag')),
    },
    states: {
      polished: {},
      brushed: { roughness: 0.23, treatments: [treatment('brushing', 'grooves', 0.32, 0.71)] },
      rotated: { angle: Math.PI / 2, layers: [axis(Math.PI / 2)] },
      tarnished: { treatments: [treatment('oxidation', 'tarnish', 39, 0.74, { color: '#554936' })] },
    },
  },
  copper: {
    base: {
      ...surface('c77751', 'eda57b', '438674', 0.29, 0.74, 0.81, 29, 19),
      metal: 1,
      accentMetal: 0,
      regions: sheet(0.003, conductor('Cu')),
    },
    states: {
      raw: { finish: 0 },
      oxidized: {
        finish: 0.2,
        treatments: [treatment('oxidation', 'oxide', 32, 0.86, { color: '#813b2d' })],
      },
      patinated: { finish: 1, treatments: [patina(0.8)] },
      worn: { finish: 0.16, treatments: [patina(0.15)] },
    },
  },
  brass: {
    base: {
      ...surface('c38d41', 'e6bf6f', '6d8960', 0.34, 0.65, 0.32, 33, 23),
      metal: 1,
      accentMetal: 0,
      layers: [axis(0)],
      regions: sheet(0.006, brass),
      treatments: [patina(0.31), contact(0.56)],
    },
    states: {
      satin: {},
      handle: { finish: 0.16, treatments: [patina(0.25), contact(1)] },
      recess: { finish: 0.66, treatments: [patina(0.84), contact(0)] },
      crossGrain: { angle: Math.PI / 2, layers: [axis(Math.PI / 2)] },
    },
  },
  titanium: {
    base: {
      ...surface('90929c', 'bcc0c4', 'c7c8ce', 0.26, 0.48, 0.44, 0.14, 7),
      metal: 1,
      layers: [axis(0)],
      regions: titanium(68),
    },
    states: {
      anodized: {},
      bare: { regions: titanium(0) },
      thick: { regions: titanium(112) },
      rotated: { angle: Math.PI / 2, layers: [axis(Math.PI / 2)] },
    },
  },
  pane: {
    base: {
      ...surface('f6faf8', 'f7faf9', 'eaf6f3', 0.02, 0.13, 92, 0.21, 0.43),
      regions: sheet(0.004, crown),
    },
    states: {
      clear: {},
      crossed: {
        regions: [slab('front', 0.004, crown, 0.01), slab('rear', 0.004, crown, -0.01, [0.3, 0, 1])],
      },
      handled: { treatments: [finger] },
    },
  },
  tinted_glass: {
    base: {
      ...surface('d2e9d8', 'def0e4', 'c7ddd4', 0.035, 0.08, 48, 1.3, 1.1),
      regions: sheet(0.003, tint),
    },
    states: { thin: {}, thick: { regions: sheet(0.01, tint) } },
  },
  frosted_glass: {
    base: {
      ...surface('b8ccca', 'e4edeb', 'f8f8fa', 0.58, 0.47, 0.16, 0.58, 12),
      regions: sheet(0.004, glass),
      treatments: [frost],
    },
    states: { etched: {}, smooth: { roughness: 0.04 }, handled: { treatments: [frost, finger] } },
  },
  bottle: {
    base: { ...surface('bdd4ba', 'd4e8ce', '98b395', 0.07, 0.21, 4, 27, 6), regions: bottle() },
    states: { empty: {}, thick: { regions: bottle(0.033) }, filled: { regions: bottle(0.038, 0.028) } },
  },
  rough_stone: {
    base: {
      ...surface('675559', '4f4142', 'e5dfca', 0.83, 0.35, 7.8, 11.4, 620),
      treatments: [treatment('mineralVein', 'veins', 12, 0.76, { widthM: 0.00052, depthM: 0.00022 })],
    },
    states: {
      veined: {},
      bare: { finish: 0, treatments: [] },
      split: {
        treatments: [treatment('crack', 'cleavage', 8, 0.9, { depthM: 0.001, widthM: 0.00053 })],
      },
    },
  },
  cut_gem: {
    base: {
      ...surface('e8f1f9', 'd7e5eb', 'c7d6f2', 0.024, 0.054, 6, 0.32, 0.9),
      regions: facets(diamond),
    },
    states: {
      brilliant: {},
      fixedIndex: { regions: facets({ ior: trio(2.42) }) },
      shallow: { regions: facets(diamond, 0.006) },
    },
  },
  colored_gem: {
    base: {
      ...surface('a94060', 'bf5a62', '7a1e45', 0.074, 0.16, 5, 2.4, 3),
      regions: facets({ ior: trio(1.76), absorptionPerM: [2, 96, 48] }),
    },
    states: {
      ruby: {},
      clear: { regions: facets({ ior: trio(1.76) }) },
      deep: { regions: facets({ ior: trio(1.76), absorptionPerM: [4, 192, 96] }) },
    },
  },
  included_quartz: {
    base: {
      ...surface('e5ddd1', 'd8cbb2', 'a8947c', 0.095, 0.33, 1.4, 9.3, 4.7),
      regions: quartz(0.007),
    },
    states: { near: {}, far: { regions: quartz(-0.007) }, clear: { regions: quartz(0).slice(0, 1) } },
  },
  jade: {
    base: {
      ...surface('34865e', '81bd89', 'dde1ac', 0.23, 0.43, 13.4, 1.4, 8.1),
      layers: [diffusion(2, 4)],
    },
    states: {
      carved: {},
      thin: { layers: [diffusion(2, 0.6)] },
      cloudy: { layers: [diffusion(4, 4)], finish: 0.84 },
      polished: { roughness: 0.08 },
    },
  },
  water_layer: {
    base: {
      ...surface('756754', 'b5a488', '8a8f83', 0.53, 0.07, 54, 192, 280),
      motion: 'density',
      regions: sheet(0.001, water),
    },
    states: {
      wet: { treatments: [treatment('wetness', 'residue', 192, 0.89)] },
      dry: { regions: [], finish: 0 },
      draining: { regions: sheet(0.00015, water), treatments: [treatment('drying', 'loss', 192, 0.57)] },
    },
  },
  ripples: {
    base: {
      ...surface('669099', '9bbebe', 'cbd7d8', 0.037, 0.087, 87, 31, 3800),
      angle: 0.35,
      secondAngle: 2.21,
      motion: 'wave',
      regions: waves(0.27),
    },
    states: { shallow: {}, deep: { regions: waves(1.22) }, calm: { depthM: 0.00023 } },
  },
  turbid_water: {
    base: {
      ...surface('53673b', '7c8657', 'aba879', 0.086, 0.15, 205, 89, 1200),
      motion: 'wave',
      regions: waves(0.5, 3.2),
    },
    states: {
      silt: {},
      clear: { regions: waves(0.5) },
      opaqueSilt: { regions: waves(0.5, 12) },
      deep: { regions: waves(1.4, 3.2) },
    },
  },
  oil_layer: {
    base: { ...surface('637466', '8a8970', 'b2ab7e', 0.061, 0.13, 92, 47, 21), regions: oil(225) },
    states: { slick: {}, thin: { regions: oil(90) }, bare: { regions: oil(0) } },
  },
  liquid_in_glass: {
    base: {
      ...surface('cb7939', 'eeb461', 'ffc886', 0.09, 0.21, 16, 179, 580),
      motion: 'level',
      regions: bottle(0.038, 0.015),
    },
    states: {
      filled: {},
      low: { regions: bottle(0.038, -0.012) },
      empty: { regions: bottle() },
      liquidOnly: { regions: [sphere('liquid', 0.038, liquid, [0, 0, 0], 0.015)] },
    },
  },
  molded: {
    base: { ...surface('225265', '497686', '5e868b', 0.37, 0.45, 0.47, 1.27, 34), treatments: [mold] },
    states: {
      injected: {},
      pigmented: { color: rgb('ad4521'), speck: rgb('d35432') },
      worn: {
        treatments: [
          mold,
          treatment('fiber', 'scuffs', 0.2, 0.44, { depthM: 0.00002, color: '#afc1cf' }),
        ],
      },
    },
  },
  acrylic: {
    base: {
      ...surface('def0ff', 'e2f2ff', 'adc8e6', 0.085, 0.23, 17, 0.59, 2.4),
      regions: sheet(0.015, acrylic),
    },
    states: {
      clear: {},
      smoked: { regions: sheet(0.015, { ...acrylic, absorptionPerM: [35, 32, 33] }) },
      glassControl: { regions: sheet(0.015, glass) },
    },
  },
  silicone: {
    base: {
      ...surface('bf9287', 'e8c3b7', 'fcddc6', 0.49, 0.24, 0.4, 21, 26),
      layers: [coat(0.42), diffusion(1.4, 3)],
    },
    states: {
      sealed: {},
      reversed: { layers: [diffusion(1.4, 3), coat(0.42)] },
      edge: { layers: [coat(0.42), diffusion(1.4, 0.43)] },
    },
  },
  elastomer: {
    base: { ...surface('1b2027', '35383b', '0d0d11', 0.71, 0.83, 0.83, 13, 142) },
    states: {
      relaxed: {},
      compressed: { pitch: [0.00061, 0.0095], roughness: 0.49 },
      cracked: {
        treatments: [
          treatment('crack', 'crazing', 9, 0.83, { widthM: 0.00019, depthM: 0.00028, color: '#111111' }),
        ],
      },
    },
  },
  coated_resin: {
    base: { ...surface('832916', 'b74e26', 'e57c32', 0.48, 0.21, 1.2, 16, 27), layers: [coat(1)] },
    states: { sealed: {}, bare: { layers: [coat(0)] }, cracked: { treatments: [resinCrack] } },
  },
  skin: {
    base: {
      ...surface('b3694e', '854936', 'd68356', 0.54, 0.37, 3.7, 0.26, 97),
      treatments: [pores, creases],
      layers: [coat(0.33), diffusion(1.3, 2.4, 0.49)],
    },
    states: {
      balanced: {},
      dark: { color: rgb('582f22'), speck: rgb('44251d'), accent: rgb('864833') },
      fair: { color: rgb('e3b49c'), speck: rgb('b57661'), accent: rgb('f3c1a6') },
      dry: { roughness: 0.73, layers: [coat(0.05), diffusion(1.3, 2.4, 0.49)] },
      wet: { roughness: 0.26, layers: [coat(0.75, 0.12), diffusion(1.3, 2.4, 0.49)] },
      edge: { layers: [coat(0.33), diffusion(1.3, 0.46, 0.49)] },
      smooth: { treatments: [pores] },
      wrinkled: { treatments: [creases] },
    },
  },
}

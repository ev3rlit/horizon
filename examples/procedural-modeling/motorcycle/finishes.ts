import {
  color,
  defineMaterial,
  field as f,
  point,
  shading,
  slope,
  surface,
  type Field,
  type Point,
} from '@everlight/rendering/material'
import { indicator, lens } from './optics'

// Distances are metres in each part's coordinate system, including a wheel's own axle.
const at = point.object({ shared: true })
const x = f.coordinate('x', at)
const y = f.coordinate('y', at)
const z = f.coordinate('z', at)
const grain = (size: number, seed: number, where: Point = at) =>
  f.fbm({ at: where, size, octaves: 3, seed })
const vary = (base: number, amount: number, texture: Field) => f.add(base, f.multiply(amount, texture))

// An orange-peel clear layer over a metallic base. Flake brightness and polish vary together.
const peel = grain(0.0048, 42)
const flake = f.cells({ at, size: 0.00087, seed: 35 })
const glint = f.smooth(flake.random(), 0.66, 0.98)
// The pinstripes are separate sheets, but the clear layer and its microrelief
// run across both pigments. The black filler seal shares tank_ink above the stripes.
const clear = (weight: Field | number = 1) => shading.clearCoat(f.multiply(0.72, weight), 0.165)
const orangePeel = slope.of(peel, 0.000026)
const band = f.invert(f.smooth(y, 0.9, 0.94))
const stripe = surface.detail(
  surface.of({
    color: color.surface(),
    metallic: 0.12,
    roughness: vary(0.5, -0.2, band),
    shading: clear(band),
  }),
  slope.scale(orangePeel, band),
)
const lacquer = surface.detail(
  surface.of({
    color: color.mix(color.hex('#f2591a'), color.hex('#ff9843'), f.multiply(0.32, glint)),
    metallic: 0.4,
    roughness: vary(0.3, -0.09, glint),
    shading: clear(),
  }),
  slope.over(orangePeel, slope.of(flake.facet(), 0.000008)),
)

const casting = grain(0.00185, 14)
const graphite = surface.detail(
  surface.of({
    color: color.scale(color.hex('#4c4c4e'), vary(1, 0.33, casting)),
    metallic: 0.48,
    roughness: vary(0.51, 0.105, casting),
  }),
  slope.of(casting, 0.000071),
)

// Heat tint follows the bend away from the cylinders. The lower pipe and rear bands stay silver.
const heat = f.add(y, f.multiply(0.026, grain(0.034, 13)))
const steel = color.hex('#d8d2c8')
const tint = color.ramp(heat, [
  [0.21, steel],
  [0.32, color.hex('#e8bb77')],
  [0.395, color.hex('#ac6c4b')],
  [0.433, color.hex('#7c526d')],
  [0.483, color.hex('#526e9d')],
  [0.545, color.hex('#af957c')],
])
const polish = grain(0.0016, 73, point.stretch(at, [1, 1, 0.08]))
const header = surface.detail(
  surface.of({
    color: color.mix(steel, tint, f.multiply(0.72, f.invert(f.smooth(z, -0.24, -0.12)))),
    metallic: 0.95,
    roughness: vary(0.334, 0.085, polish),
  }),
  slope.of(polish, 0.000012),
)

// Align the brush grain and the two diagonals of the weave with the silencer's rise.
const tube = point.warp(at, [0, f.multiply(-0.18, z), 0])
const brush = grain(0.0015, 23, point.stretch(tube, [1, 1, 0.075]))
const silencer = surface.detail(
  surface.of({
    color: color.scale(color.hex('#b2ada6'), vary(1, 0.22, brush)),
    metallic: 0.95,
    roughness: vary(0.34, 0.12, brush),
  }),
  slope.of(brush, 0.000042),
)
const strand = (direction: number) => f.waves({ at: tube, direction: [0, 1, direction], length: 0.0042 })
const twill = f.multiply(strand(1), strand(-1))
const weave = surface.detail(
  surface.of({
    color: color.scale(color.hex('#393b40'), vary(1, 0.62, twill)),
    metallic: 0.32,
    roughness: vary(0.36, 0.105, twill),
    shading: shading.clearCoat(0.55, 0.21),
  }),
  slope.of(twill, 0.000043),
)

const lengthOf = (a: Field, b: Field) => f.power(f.add(f.multiply(a, a), f.multiply(b, b)), 0.5)
const radius = lengthOf(y, z)
const radial = point.warp(at, [f.subtract(radius, x), 0, 0])
const rings = (length: number) => f.waves({ at: radial, direction: [1, 0, 0], length })
const tool = f.add(f.multiply(0.58, rings(0.0028)), f.multiply(0.42, rings(0.009)))
const rotor = surface.detail(
  surface.of({
    color: color.scale(color.hex('#c2c1ba'), vary(1, 0.24, tool)),
    metallic: 0.94,
    roughness: vary(0.34, 0.11, tool),
  }),
  slope.of(tool, 0.000022),
)

// Repeated reflections give a continuous distance to equally spaced rays, without a UV seam.
// The wheel uses 32 sectors. The dial uses the same folds for its long and short ticks.
function sectors(a: Field, b: Field) {
  let u = f.absolute(a),
    v = f.absolute(b)
  const distances: Field[] = []
  for (const n of [4, 8, 16, 32]) {
    const c = Math.cos(Math.PI / n),
      s = Math.sin(Math.PI / n)
    const along = f.add(f.multiply(c, u), f.multiply(s, v))
    v = f.absolute(f.subtract(f.multiply(c, v), f.multiply(s, u)))
    u = along
    distances.push(v)
  }
  return distances
}
const sector = sectors(y, z)[3]
const rubber = grain(0.0022, 19)
function tyre(halfWidth: number, outer: number, channel: number) {
  const across = f.absolute(x)
  const crown = f.smooth(radius, outer - 0.036, outer - 0.021)
  const chevron = f.subtract(sector, vary(0.002, 0.027 / halfWidth, across))
  const slash = f.multiply(f.line(chevron, 0.005, 0.001), f.smooth(across, 0.003, channel))
  const grooves = f.multiply(crown, f.maximum(slash, f.line(f.subtract(across, channel), 0.0038, 0.001)))
  const wear = f.multiply(crown, f.invert(f.smooth(across, 0.18 * halfWidth, 0.89 * halfWidth)))
  const skin = color.mix(color.hex('#2a292a'), color.hex('#464440'), wear)
  return surface.detail(
    surface.of({
      color: color.mix(color.scale(skin, vary(1, 0.32, rubber)), color.hex('#100f11'), grooves),
      roughness: f.add(
        0.73,
        f.multiply(-0.16, wear),
        f.multiply(0.14, grooves),
        f.multiply(0.08, rubber),
      ),
    }),
    slope.over(slope.of(f.invert(grooves), 0.00185), slope.of(rubber, 0.000075)),
  )
}

// Coordinates in the tilted faces of the two clocks in fixtures.ts. Static needles show the bike at rest.
function instruments() {
  const right = f.smooth(x, -0.003, 0.003)
  const u = f.subtract(x, vary(-0.056, 0.112, right))
  const v = f.subtract(
    f.multiply(Math.sin(0.49), f.subtract(y, 0.965)),
    f.multiply(Math.cos(0.49), f.add(z, 0.497)),
  )
  const r = lengthOf(u, v)
  const marks = sectors(u, v)
  const ticks = (distance: Field, start: number, width: number) =>
    f.multiply(f.smooth(r, start, start + 0.0004), f.invert(f.smooth(distance, width, width + 0.00025)))
  const fine = f.minimum(f.absolute(u), f.absolute(v), ...marks)
  const major = f.minimum(f.absolute(u), f.absolute(v), marks[0], marks[1])
  const scale = f.multiply(
    f.smooth(f.add(v, f.multiply(0.74, r)), -0.0003, 0.0003),
    f.invert(f.smooth(r, 0.0402, 0.0406)),
    f.maximum(ticks(fine, 0.036, 0.00032), ticks(major, 0.031, 0.00095)),
  )
  const ivory = color.hex('#ffe9b6')
  const redline = f.multiply(right, f.smooth(u, 0.019, 0.021), f.invert(f.smooth(v, 0.009, 0.011)))
  const graduations = color.mix(ivory, color.hex('#ff5524'), redline)
  const edge = f.line(f.subtract(r, 0.0414), 0.00055)
  // Repeat the three-bar badge from the crankcase. The small jewels sit below the spindle.
  const bars = [-1, 0, 1].map((i) =>
    f.multiply(
      f.line(f.subtract(v, vary(0.016 + i * 0.0025, 0.19, u)), 0.0011),
      f.invert(f.smooth(f.absolute(u), 0.008 - Math.abs(i) * 0.002, 0.0083 - Math.abs(i) * 0.002)),
    ),
  )
  const jewel = lengthOf(f.subtract(f.absolute(u), 0.0062), f.add(v, 0.019))
  const rim = f.line(f.subtract(jewel, 0.0028), 0.00042)
  const print = color.mix(color.hex('#14191f'), graduations, f.maximum(scale, edge, rim, ...bars))
  const lights = color.mix(color.hex('#409575'), color.hex('#dc6527'), f.smooth(u, -0.001, 0.001))
  const face = color.mix(print, lights, f.invert(f.smooth(jewel, 0.0021, 0.0024)))
  const needle = f.multiply(
    f.line(f.subtract(v, f.multiply(u, 0.707)), 0.00165),
    f.invert(f.smooth(u, 0.005, 0.0054)),
    f.invert(f.smooth(r, 0.033, 0.034)),
  )
  const hand = color.mix(face, color.hex('#ff521d'), needle)
  const hub = f.invert(f.smooth(r, 0.0039, 0.0042))
  return surface.of({
    color: color.mix(hand, ivory, hub),
    metallic: 0.14,
    roughness: 0.36,
    shading: shading.clearCoat(0.56, 0.12),
  })
}

// Eight recessed screw heads in the brushed filler ring, around its vertical axis.
function fillerRing() {
  const along = f.add(z, 0.213)
  const r = lengthOf(x, along)
  const screw = lengthOf(f.subtract(r, 0.041), sectors(x, along)[1])
  const recess = f.maximum(
    f.line(f.subtract(screw, 0.0031), 0.00065),
    f.invert(f.smooth(screw, 0.0013, 0.0017)),
  )
  const turn = f.waves({
    at: point.warp(at, [f.subtract(r, x), 0, 0]),
    direction: [1, 0, 0],
    length: 0.0014,
  })
  return surface.detail(
    surface.of({
      color: color.mix(color.hex('#d6d2c9'), color.hex('#252427'), recess),
      metallic: 0.91,
      roughness: vary(0.33, 0.09, turn),
    }),
    slope.add(slope.of(turn, 0.000012), slope.of(f.invert(recess), 0.00039)),
  )
}

const satin = grain(0.0012, 11, point.stretch(at, [0.22, 1, 0.22]))
const anodised = surface.detail(
  surface.of({
    color: color.scale(color.hex('#efa344'), vary(1, 0.17, satin)),
    metallic: 0.87,
    roughness: vary(0.284, 0.095, satin),
  }),
  slope.of(satin, 0.000021),
)
export const finishes = {
  emberFiller: fillerRing(),
  emberAnodised: anodised,
  emberDials: instruments(),
  emberIndicator: indicator,
  emberLacquer: lacquer,
  emberStripe: stripe,
  emberCasting: graphite,
  emberHeader: header,
  emberSilencer: silencer,
  emberWeave: weave,
  emberRotor: rotor,
  emberFrontTyre: tyre(0.054, 0.318, 0.012),
  emberRearTyre: tyre(0.076, 0.328, 0.017),
  emberLens: lens,
}
export const finishMaterials = Object.entries(finishes).map(([id, value]) =>
  defineMaterial(id, value, { doubleSided: true }),
)

// A reflector shares the disc's alloy and footrests share the tyre rubber, but not their machining.
const byMesh: Readonly<Record<string, keyof typeof finishes | undefined>> = {
  frontBrake_rotor: 'emberRotor',
  rearBrake_rotor: 'emberRotor',
  frontTyre_rubber: 'emberFrontTyre',
  rearTyre_rubber: 'emberRearTyre',
  motor_dark: 'emberCasting',
  motor_grille: 'emberCasting',
  cylinders_grille: 'emberCasting',
  cylinders_dark: 'emberCasting',
  exhaust_alloy: 'emberHeader',
  exhaust_steel: 'emberSilencer',
  exhaust_grille: 'emberWeave',
  sideCovers_dark: 'emberWeave',
  tank_ivory: 'emberStripe',
  tank_ink: 'emberStripe',
  tank_flute: 'emberFiller',
  lamp_bulb: 'emberLens',
  lamp_amber: 'emberIndicator',
  handlebar_instrument: 'emberDials',
  fork_gold: 'emberAnodised',
  shocks_gold: 'emberAnodised',
}
export function finishProgram(mesh: string, role: string): keyof typeof finishes | undefined {
  return role === 'body' ? 'emberLacquer' : byMesh[mesh]
}

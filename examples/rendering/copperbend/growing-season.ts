import { axis, compileField, lattice, scalarField, space } from 'everlight-engine/field'
import { grid, saturate, fade } from './terrain'

// Art-directed October conditions. Ratios describe a rain shadow across the
// basin, evaluated in metres rather than in the warped survey index space.
const valley = space('Copperbend', 'm')
export const rainfall = scalarField(
  lattice(valley, axis(-2900, 2900, 4), axis(-1160, 4640, 3)),
  'ratio',
  [1.12, 1.27, 0.86, 0.55, 0.82, 1.05, 0.75, 0.68, 1.18, 0.93, 1.24, 1.35],
  { edge: 'clamp' },
)
export const autumn = {
  stage: 0, // m above the original river
  rain: 2, // reference mm/day
  wind: 1, // multiplier for the prevailing wind
  open: false,
}
export const succession = {
  gapRadius: 24,
  coniferDays: 6,
  broadleafDays: 12,
  fieldCapacity: 0.66,
  infiltration: 18,
  surfaceLimit: 24,
}
export function precipitation(coords: Float32Array) {
  const plan = compileField(rainfall)
  const s = new Float32Array(coords.length)
  const factor = new Float32Array(coords.length ** 2)
  for (let j = 0; j < coords.length; j++) {
    const row = plan.readMany(valley, coords, s.fill(coords[j] + grid.center))
    if (!row.ok) throw Error(row.error.code)
    factor.set(row.value.values, j * coords.length)
  }
  return factor
}

export function lightAt(sun: number, crown: number) {
  return sun * (1 - 0.85 * crown)
}
// A sheltered valley, exposed ridges and a separate canopy windbreak.
// Cloud shadows do not influence exposure to the prevailing wind.
export const shelter = { valley: 0.76, ridge: 350, canopy: 0.72 }
export function exposure(height: number, crown: number) {
  const free = shelter.valley + (1 - shelter.valley) * fade(0, shelter.ridge, height)
  return free * (1 - shelter.canopy * crown)
}

/** Vertical water budget for a single day, in mm per unit projected area.
 * The river supplies a bounded exchange, not the entire water column.
 * Excess and drainage leave the column. No downhill routing is implied. */
export function waterDay(
  soil: number,
  surface: number,
  capacity: number,
  precipitation: number,
  flooded: boolean,
  light: number,
  wind: number,
  crown: number,
) {
  const river = flooded ? succession.surfaceLimit : 0
  const available = surface + precipitation + river
  const soak = Math.min(capacity - soil, available, succession.infiltration)
  const drainage = Math.max(0, soil + soak - capacity * succession.fieldCapacity) * 0.28
  const loss = Math.min(soil + soak - drainage, 0.58 + 2.35 * light + 0.93 * wind + 2.35 * crown)
  const retained = Math.min(succession.surfaceLimit, available - soak)
  return {
    soil: soil + soak - drainage - loss,
    surface: retained,
    river,
    loss,
    drainage,
    runoff: available - soak - retained,
  }
}

/** Shallow roots can hold slopes that cannot support a mature tree.
 * Water, exposed rock and the alpine boundary still break up the sward. */
export function herbHabitat(height: number, slope: number) {
  return fade(0.14, 0.95, height) * (1 - fade(0.4, 1.13, slope)) * (1 - fade(475, 735, height))
}

// A moist understory supports low, shade-tolerant growth. Both the
// initial stand and the daily recovery use the same response to light.
function herbViability(wet: number, light: number) {
  return saturate((wet - 0.06) * 3.6) * (0.56 + 0.44 * saturate(light * 1.85))
}

export function herbCover(support: number, wet: number, light: number, flooded: boolean) {
  return flooded ? 0 : support * (0.2 + 0.8 * herbViability(wet, light))
}

/** Seed supply is evaluated against yesterday's population. A dark clearing
 * does not turn into a meadow in the instant the canopy is removed. */
export function herbDay(previous: number, seeds: number, wet: number, light: number, flooded: boolean) {
  if (flooded) return previous * 0.69
  const viability = herbViability(wet, light)
  const birth = Math.min(1, seeds * 2) * viability * 0.34 * (1 - previous)
  const stress = (1 - viability) * previous * 0.23
  return saturate(previous + birth - stress)
}

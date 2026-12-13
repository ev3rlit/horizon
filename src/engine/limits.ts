// The file schema and the Studio widgets consume the same numeric bounds.
// 'step' is a preferred authoring increment. Only whole numbers are enforced.
export type Range = { min: number; max: number; step: number; whole: boolean }
export const maxDetailSites = 8
function range(min: number, max: number, step = 1, whole = false): Range {
  return { min, max, step, whole }
}
export const limits = {
  seed: range(0, 0xffffffff, 1, true),
  length: range(0.01, 50000, 0.01),
  fov: range(10, 110),
  azimuth: range(-360, 360),
  elevation: range(1, 80),
  haze: range(0, 3, 0.01),
  mistHeight: range(-500, 3000),
  mistRadius: range(10, 900),
  mistDensity: range(0, 6, 0.01),
  currentSpeed: range(0, 15, 0.01),
  ripples: range(0, 2, 0.01),
  shoreDepth: range(0, 0.3, 0.01),
  sediment: range(0, 3, 0.01),
  clouds: range(0, 1, 0.01),
  cloudBase: range(-500, 6000),
  ridgeDetail: range(0, 2, 0.01),
  focus: range(-14500, 14500),
  lineRadius: range(128, 2048),
  incision: range(0, 60, 0.5),
  duneHeight: range(0, 5, 0.05),
  snowDrift: range(0, 1, 0.01),
  snowLine: range(-50000, 50000),
  dip: range(-80, 80, 0.1),
  period: range(5, 2000),
  mineral: range(0, 1, 0.01),
  cover: range(0, 1, 0.01),
  wetness: range(0, 1, 0.01),
  wind: range(-100, 100),
  exposure: range(0.1, 4, 0.01),
  bloom: range(0, 1, 0.01),
  resolution: range(0.4, 2, 0.05),
  spans: range(2, 160, 1, true),
  segments: range(12, 320, 1, true),
  repeatCount: range(2, 48, 1, true),
  variation: range(0, 0.75, 0.01),
  radius: range(1, 8000),
  clumps: range(1, 18000, 1, true),
  bladeHeight: range(0.05, 2, 0.01),
  stones: range(1, 4000, 1, true),
  terrainCells: range(64, 640, 1, true),
}

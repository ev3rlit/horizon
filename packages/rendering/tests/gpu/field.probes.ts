/** Fields that use every operator, for the CPU and both GPU backends to evaluate. */
import {
  createRaster,
  defineFieldOperator,
  fieldNode,
  fields,
  gridOf,
  rasterizeField,
  toFieldList,
  type Raster,
  type SpatialField,
} from './field.kit'

export const probeSize = 48
/** Far enough that 32-bit world coordinates would be wrong by half a metre. */
export const probeEye = [6_291_456 + 700.25, 612.5, -4_194_304 - 311.125] as const
/** Place of a texel relative to the camera, m. It crosses the border of a cell of 1024 m. */
export const probeOffset = (x: number, y: number) =>
  [x * 13.37 - 40.11, (x - y) * 3.3, y * 11.93 - 220.7] as const

const near: readonly [number, number] = [probeEye[0] + 250, probeEye[2] + 60]
/** Terrain-like numbers in two channels, coarser than the probes. */
export const probeRaster: Raster = (() => {
  const grid = gridOf({ size: [640, 600], spacing: 16, center: near })
  const heights = rasterizeField(fields.fbm({ size: 180, octaves: 4, seed: 9 }), grid)
  const data = new Float32Array(heights.data.length * 2)
  heights.data.forEach((value, i) => {
    data[2 * i] = value * 40
    data[2 * i + 1] = 1 - Math.abs(value)
  })
  return createRaster(grid, data)
})()

const base = fields.noise({ size: 90, seed: 2 })
const other = fields.noise({ size: 130, seed: 3, turn: 1 })
const cells = fields.cells({ size: 60, jitter: 0.8, seed: 5, turn: 2 })
const path = fields.path([
  [near[0] - 300, near[1] - 200],
  [near[0] - 50, near[1] - 90],
  [near[0] + 20, near[1] + 40],
  [near[0] + 280, near[1] + 190],
])
/** An operator from outside of the engine. */
defineFieldOperator({
  id: 'test.waves',
  uses: ['spatial.point'],
  print: ({ args }) => `(sin(${args[0]} * 3.0) * 0.5)`,
  run:
    () =>
    ([value]) =>
      Math.sin((value as number) * 3) * 0.5,
})
const volume = (seed: number) => fields.noise({ size: 110, space: 'volume', seed })
const potential = fields.join(volume(1), volume(2), volume(3)) as SpatialField<3>

export const probes: Readonly<Record<string, SpatialField>> = {
  gradient: fields.noise({ size: 40, seed: 7 }),
  turned: fields.noise({ size: 40, seed: 7, turn: 3 }),
  value: fields.noise({ size: 40, seed: 7, basis: 'value' }),
  volume: fields.noise({ size: 40, seed: 7, space: 'volume', turn: 1 }),
  volumeValue: fields.noise({ size: 40, seed: 7, space: 'volume', basis: 'value' }),
  huge: fields.noise({ size: 5000, seed: 4 }),
  small: fields.noise({ size: 1.5, seed: 4 }),
  fbm: fields.fbm({ size: 400, octaves: 7 }),
  ridged: fields.ridged({ size: 300, octaves: 5, seed: 40 }),
  billow: fields.billow({ size: 300, octaves: 5, gain: 0.6, lacunarity: 2.1 }),
  cells: fields.join(cells.distance, cells.edge, cells.random, cells.other),
  path: fields.multiply(fields.join(path.side, path.along), 0.01),
  distance: fields.multiply(fields.distance(near[0], near[1]), 0.01),
  altitude: fields.multiply(fields.altitude(), 0.001),
  raster: fields.raster('probe.map', { width: 2 }),
  rasterNearest: fields.raster('probe.map', { channel: 1, filter: 'nearest' }),
  rasterCubic: fields.raster('probe.map', { filter: 'cubic' }),
  rasterGradient: fields.rasterGradient('probe.map'),
  shifted: fields.shift(base, fields.multiply(fields.join(other, base), 50)),
  moved: fields.shift(volume(4), fields.multiply(fields.time(), [3, 0, -2])),
  draped: fields.drape(fields.noise({ size: 50, space: 'volume' }), fields.multiply(base, 100)),
  slope: fields.multiply(fields.gradient(base, 4), 50),
  curvature: fields.multiply(fields.curvature(base, 6), 500),
  curl: fields.multiply(fields.curl(potential, 5), 40),
  arithmetic: fields.divide(fields.subtract(fields.multiply(base, other), 0.3), fields.add(other, 3)),
  extremes: fields.maximum(fields.minimum(base, other), -0.2),
  soft: fields.smoothMinimum(base, other, 0.4),
  softVector: fields.smoothMinimum(fields.join(base, other), 0.1, 0.4),
  rounded: fields.join(
    fields.absolute(base),
    fields.multiply(fields.floor(fields.multiply(cells.random, 10)), 0.1),
    fields.fract(fields.multiply(base, 0.3)),
  ),
  transcendent: fields.join(
    fields.exponential(base),
    fields.logarithm(fields.add(base, 2)),
    fields.sine(other),
    fields.power(fields.add(other, 1.5), 1.7),
  ),
  shares: fields.join(
    fields.clamp(base, -0.1, 0.2),
    fields.mix(base, 2, fields.smooth(other, 0.4, -0.3)),
    fields.step(cells.random, 0.4),
    fields.remap(base, [-0.5, 0.5], [3, 1]),
  ),
  curve: fields.curve(base, [
    [-0.8, 0.2],
    [-0.2, 0.9],
    [0.1, 0.4],
    [0.7, 1.1],
  ]),
  weights: fields.weights(fields.smooth(base, -0.2, 0.2), cells.random, 0.1 as never),
  directions: fields.normalize(fields.join(base, other, 0.3)),
  dot: fields.dot(fields.join(base, other), fields.join(other, base)),
  slot: fields.slot('probe.input'),
  host: fields.join(fields.input('probe.wind', 3), fields.input('weather.rain')),
  custom: fieldNode('test.waves', 1, [base]),
}
/** Numbers that the host supplies. */
export const probeInputs = {
  'probe.wind': [1.5, -2, 0.25],
  'weather.rain': 0.75,
  'time.seconds': 2 / 60,
}
export const probeInput = fields.fbm({ size: 77, octaves: 2, seed: 12 })
export const names = toFieldList(probes)

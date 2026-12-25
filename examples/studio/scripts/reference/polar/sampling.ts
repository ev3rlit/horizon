// Paired-seed comparison at fixed pixel locations in the full camera frame.
// Exclude directly visible emitters and the sky, which do not involve choosing
// a light. Include the environment after a bounce in both estimates.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pinhole } from '../../../../../packages/reference/src/camera'
import { counters, trace } from '../../../../../packages/reference/src/integrator'
import { stationIndex } from '../../../polar-relay/reference/index'
import { frame, polarRelay } from '../../../polar-relay/reference/station'
import { sampleKey, uniform } from '../../../../../packages/reference/src/sampler'
import { spatialLights, type LightTable } from '../../../../../packages/reference/src/spatial'
import { interval, luminance, mean } from '../../../../../scripts/reference/metrics'
import { seeds } from '../../../../../scripts/reference/protocol'
import { out, snapshot } from './render'

const station = polarRelay()
const scene = station.scene
const camera = pinhole(scene.data.camera, frame.width, frame.height)
const index = stationIndex(station)
const spatial = spatialLights(scene)
const spp = 64
const regions = {
  facade: [518, 406, 105, 91],
  deck: [560, 556, 129, 41],
  relay: [963, 449, 382, 170],
  frame: [0, 0, frame.width, frame.height],
}
const grid = 32

function sample(region: number[], table?: LightTable) {
  const [x0, y0, w, h] = region
  const totals = seeds.map(() => 0)
  let noise = 0
  const stats = counters()
  const start = performance.now()
  for (let j = 0; j < grid; j++)
    for (let i = 0; i < grid; i++) {
      const x = x0 + Math.floor(((i + 0.5) * w) / grid)
      const y = y0 + Math.floor(((j + 0.5) * h) / grid)
      const values = seeds.map((seed, k) => {
        let sum = 0
        for (let s = 0; s < spp; s++) {
          const key = sampleKey(seed, y * frame.width + x, s)
          const ray = camera(x, y, uniform(key, 0), uniform(key, 1))
          const { direct: a, indirect: b } = trace(scene, index, ray, key, 'path', stats, table)
          sum += luminance(a[0] + b[0], a[1] + b[1], a[2] + b[2])
        }
        const value = sum / spp
        totals[k] += value
        return value
      })
      const avg = mean(values)
      noise += values.reduce((v, k) => v + (k - avg) ** 2, 0) / (seeds.length - 1)
    }
  const count = grid * grid
  return {
    ...interval(totals.map((v) => v / count)),
    variance: noise / count,
    rays: stats,
    ms: performance.now() - start,
  }
}

const patches = Object.entries(regions).map(([name, rect], i) => {
  const a = sample(rect, i % 2 ? spatial : undefined),
    b = sample(rect, i % 2 ? undefined : spatial)
  const [uniform, weighted] = i % 2 ? [b, a] : [a, b]
  const difference = weighted.samples.map((v, k) => v - uniform.samples[k])
  const average = mean(difference)
  const half95 = 2.3646242516 * Math.sqrt(difference.reduce((s, d) => s + (d - average) ** 2, 0) / 7 / 8)
  const maxRelativeChange95 = (Math.abs(average) + half95) / uniform.mean
  const ratio = weighted.variance / uniform.variance
  const pass = maxRelativeChange95 <= 0.05 && ratio < 1 && uniform.rays.bounce === weighted.rays.bounce
  console.log(name, { pass, ratio, average, half95, maxRelativeChange95 })
  return {
    name,
    rect,
    uniform,
    spatial: weighted,
    varianceRatio: ratio,
    paired: { average, half95, maxRelativeChange95 },
    pass,
  }
})
const { scene: hash, tracer, geometry } = snapshot(station)
const report = {
  scene: hash,
  tracer,
  geometry,
  seeds,
  spp,
  grid,
  patches,
  pass: patches.every((p) => p.pass),
}
mkdirSync(out, { recursive: true })
writeFileSync(join(out, 'sampling.json'), JSON.stringify(report, null, 2) + '\n')
if (!report.pass) throw new Error('Light-selection check failed')

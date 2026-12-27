// CPU-only diagnostic. Distances and sampling come exclusively from the A comparison.
import datum from '../../../docs/features/procedural-modeling/verification/v3/design/datum.json' with { type: 'json' }
import { buildCar } from './car.js'
import { compareMasks } from './compare.js'
import type { Car } from './parts.js'

type Axis = keyof typeof datum.axesUV
type Peak = { samples: number; max: number; at: [number, number] }
type Band = {
  axis: Axis
  start: number
  region: 'lower' | 'upper' | 'left' | 'right'
  actual?: Peak
  required?: Peak
}

const { width, height, bodyPixels, sideTargetHeight } = datum.camera
const mm = datum.vehicle.length / bodyPixels

// Only two vehicle coordinates are observable. Report (station, transverse) in mm,
// never infer depth from a silhouette. The side split keeps arches below the roof.
export function station(axis: Axis, x: number, y: number): [number, number] {
  const u = (x - width / 2) * mm
  const v = (height / 2 - y) * mm
  switch (axis) {
    case 'side':
      return [-u, v + sideTargetHeight]
    case 'plan':
      return [-u, -v]
    case 'front':
      return [v + sideTargetHeight, u]
    case 'rear':
      return [v + sideTargetHeight, -u]
  }
}

export function residuals(car: Car, step = 100) {
  if (!Number.isSafeInteger(step) || step < 1)
    throw Error('Expected a positive integer band width in mm')
  const bands = new Map<string, Band>()
  const summary = compareMasks(car, undefined, (axis, source, x, y, distance) => {
    const at = station(axis, x, y)
    const start = Math.floor(at[0] / step) * step
    const region = axis === 'side' ? (at[1] < 750 ? 'lower' : 'upper') : at[1] < 0 ? 'left' : 'right'
    const key = [axis, start, region].join('/')
    const band: Band = bands.get(key) ?? { axis, start, region }
    const peak = band[source]
    if (!peak || distance > peak.max)
      band[source] = { samples: (peak?.samples ?? 0) + 1, max: distance, at }
    else peak.samples++
    bands.set(key, band)
  })
  return {
    summary,
    bands: [...bands.values()].sort((a, b) => a.start - b.start || a.region.localeCompare(b.region)),
  }
}

if (import.meta.main) {
  const [view = 'all', width = '100', threshold = '2'] = process.argv.slice(2)
  const step = Number(width),
    min = Number(threshold)
  if ((view !== 'all' && !Object.hasOwn(datum.axesUV, view)) || !Number.isFinite(min) || min < 0)
    throw Error('Usage: residuals.ts [side|plan|front|rear|all] [band mm] [minimum px]')
  const { summary, bands } = residuals(buildCar(), step)
  const show = (p?: Peak) =>
    p ? p.max.toFixed(2) + '@(' + p.at.map((v) => v.toFixed(1)).join(',') + ')' : '-'
  for (const [axis, { p95, max, pass }] of Object.entries(summary)) {
    if (view !== 'all' && axis !== view) continue
    const pair = axis === 'side' ? 'Z,Y' : axis === 'plan' ? 'Z,X' : 'Y,X'
    console.log(axis, pass ? 'PASS' : 'FAIL', 'p95', p95.toFixed(2), 'max', max.toFixed(2), 'px')
    console.log('range mm | region | mesh→drawing | drawing→mesh   px@(' + pair + ') mm')
    for (const b of bands) {
      if (b.axis !== axis || Math.max(b.actual?.max ?? 0, b.required?.max ?? 0) < min) continue
      console.log(
        '[' + b.start + ',' + (b.start + step) + ')',
        b.region,
        show(b.actual),
        show(b.required),
      )
    }
  }
}

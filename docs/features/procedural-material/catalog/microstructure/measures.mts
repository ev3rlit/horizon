// Offline statistics only. No positions or sampled maps leave the observer.
import {
  energy,
  tangent,
} from '../../../../../packages/rendering/src/features/material/research-metrics'
import { luminance } from '../../../../../packages/rendering/src/features/material/research-samples'
import type { MaterialSampleSet } from '@everlight/rendering/material'
import { fixed, distribution } from '../improvement/structure.mjs'

export function bands(set: MaterialSampleSet, usable: boolean) {
  return {
    luma: energy(set, luminance(set.color)),
    normal: usable && set.normal ? energy(set, tangent(set.normal)) : null,
  }
}
export function describe(set: MaterialSampleSet) {
  const { color, heightM } = set
  const light = luminance(color)
  const n = light.length
  const mean = [0, 0, 0],
    covariance = [0, 0, 0]
  let y = 0,
    yy = 0
  for (let i = 0; i < n; i++) {
    y += light[i]
    yy += light[i] * light[i]
    for (let j = 0; j < 3; j++) {
      mean[j] += color[3 * i + j]
      covariance[j] += color[3 * i + j] * light[i]
    }
  }
  y /= n
  const variance = Math.max(0, yy / n - y * y)
  return {
    mean: mean.map((x) => fixed(x / n)),
    slope: covariance.map((v, i) => fixed((v / n - (y * mean[i]) / n) / Math.max(1e-12, variance))),
    rms: fixed(Math.sqrt(variance)),
    light: distribution(light, [0.01, 0.1, 0.5, 0.9, 0.99]),
    heightM: heightM ? distribution(heightM, [0.05, 0.2, 0.5, 0.95]) : null,
  }
}

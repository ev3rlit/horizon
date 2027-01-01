import { EngineFault, issue } from '../../result.js'

/** Count two fixed bins in packed words (0, 1 or excluded 2). Other values are invalid. */
export function binaryCounts(values: Uint32Array) {
  let count = 0,
    ones = 0
  for (let i = 0; i < values.length; i++) {
    const value = values[i]
    if (value > 2)
      throw new EngineFault(issue('analysis.binary', { path: ['values', i], kind: 'rejection' }))
    if (value !== 2) {
      count++
      ones += value
    }
  }
  return { count, bins: [count - ones, ones] as const }
}

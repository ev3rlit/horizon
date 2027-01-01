import { attempt, EngineFault, issue, type Result } from '../result.js'

function reject(code: string, context: Record<string, number> = {}): never {
  throw new EngineFault(issue('field.' + code, { kind: 'rejection', context }))
}

/** Count logical particles without allocating the underlying population. */
export function distribution(population: number, representatives: number) {
  return attempt(
    () => {
      if (
        !Number.isSafeInteger(population) ||
        !Number.isSafeInteger(representatives) ||
        representatives < 1 ||
        representatives > population
      )
        reject('capacity')
      const per = Math.floor(population / representatives),
        remainder = population % representatives
      return Object.freeze({
        population,
        representatives,
        weight(index: number) {
          if (!Number.isInteger(index) || index < 0 || index >= representatives) reject('support')
          return per + Number(index < remainder)
        },
      })
    },
    'runtime',
    'field.capacity',
  )
}

/** Plan explicit xyz, mass, velocity and lifetime records. Check both buffers before allocation. */
export function particleStorage(
  count: number,
  budgetBytes: number,
): Result<Readonly<{ count: number; singleBytes: number; peakBytes: number }>> {
  return attempt(() => {
    const singleBytes = 32 * count,
      peakBytes = 2 * singleBytes
    if (
      !Number.isSafeInteger(count) ||
      count < 1 ||
      !Number.isSafeInteger(budgetBytes) ||
      budgetBytes < 0 ||
      !Number.isSafeInteger(peakBytes)
    )
      reject('capacity')
    if (peakBytes > budgetBytes) reject('capacity', { required: peakBytes, available: budgetBytes })
    return { count, singleBytes, peakBytes }
  })
}

/** Read an immutable state, update only the target. Layout is xyz, mass, velocity xyz, age. */
export function moveParticles(
  source: Float32Array,
  target: Float32Array,
  sideM: number,
  seconds: number,
): Result<Float32Array> {
  return attempt(
    () => {
      if (
        !source.length ||
        source.length % 8 ||
        source.length !== target.length ||
        source.buffer === target.buffer ||
        !Number.isFinite(sideM) ||
        sideM <= 0 ||
        !Number.isFinite(seconds) ||
        seconds < 0
      )
        reject('support')
      for (let i = 0; i < source.length; i += 8) {
        const age = source[i + 7] + seconds
        if (
          !(source[i + 3] >= 0) ||
          !Number.isFinite(source[i + 3]) ||
          source[i + 7] < 0 ||
          !Number.isFinite(Math.fround(age))
        )
          reject('schema')
        target[i + 3] = source[i + 3]
        target[i + 7] = age
        for (let a = 0; a < 3; a++) {
          const v = source[i + a + 4],
            x = source[i + a] + v * seconds
          // Most positions remain in the same periodic cell. Keep the original
          // reduction at both endpoints (including signed zero) and on crossings.
          const y = Math.fround(x > 0 && x < sideM ? x : x - sideM * Math.floor(x / sideM))
          if (!Number.isFinite(y) || y < 0 || y > sideM) reject('schema')
          target[i + a] = y === sideM ? 0 : y
          target[i + a + 4] = v
        }
      }
      return target
    },
    'runtime',
    'field.schema',
  )
}

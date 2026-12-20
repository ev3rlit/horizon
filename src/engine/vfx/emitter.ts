import { checkTree, freeze } from '../declarations.js'
import { normalized3 } from '../direction.js'
import { interpolateWithin, canonical } from '../interval.js'
import { nextStream, sampleStream, startStream } from '../random.js'
import { EngineFault, issue } from '../result.js'
import { emissionSchema, type Emission, type Vector } from './schema.js'
import type { Batch } from './plan.js'

function basis(normal: Vector) {
  const axis = normalized3(normal)
  if (!axis) throw new EngineFault(issue('vfx.normal', { kind: 'rejection', path: ['normal'] }))
  const [x, y, z] = axis
  const tangent = normalized3(Math.abs(y) < 0.9 ? [z, 0, -x] : [-y, x, 0])!
  const [a, b, c] = tangent
  const across: Vector = [y * c - z * b, z * a - x * c, x * b - y * a]
  const direction: Vector = [canonical(x), canonical(y), canonical(z)]
  return { direction, tangent, across }
}

/** Key a private stream by layer ID. No query touches this stream and
 * expanding an emitter appends to its existing sequence. */
export function emit(input: Emission, batches: readonly Batch[], capacity: number) {
  checkTree(input)
  const data = freeze(emissionSchema.parse(input))
  const { direction, tangent, across } = basis(data.normal)
  const initial = new Float64Array(capacity * 3)
  for (const { id, motion, offset, count } of batches) {
    if (!motion) continue
    const { min, max, halfSine } = motion
    let state = startStream(data.seed, 'vfx:' + id)
    const sample = () => sampleStream((state = nextStream(state)))
    for (let i = offset; i < offset + count; i++) {
      // A uniform spherical cap has uniform cos(theta). Use sin(theta/2)
      // instead of 1 - cos(spread) to avoid cancellation in narrow jets.
      const s = Math.sqrt(sample()) * halfSine
      const along = 1 - 2 * s * s
      const radial = 2 * s * Math.sqrt(1 - s * s)
      const angle = sample() * 2 * Math.PI
      const u = radial * Math.cos(angle),
        v = radial * Math.sin(angle)
      const speed = interpolateWithin(min, max, sample())
      for (let k = 0; k < 3; k++) {
        const component = along * direction[k] + u * tangent[k] + v * across[k]
        initial[i * 3 + k] = speed * Math.min(1, Math.max(-1, component))
      }
    }
  }
  return { data, normal: direction, initial }
}
export type Launch = ReturnType<typeof emit>

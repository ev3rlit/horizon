import { compileTransport, type TransportOptions } from './transport'
import type { BandObservation } from './band'
import type { FieldFrame } from './field-program'

/** Keep geometry, medium, GI and emission in the same authority and time slice.
 * Checking the observation alone is insufficient if an upstream owner expires. */
export function fieldTransport(frame: FieldFrame) {
  const { layout, emission, read } = frame.snapshot()
  const solver = compileTransport(layout).emit(emission, read)
  function evaluate(query: BandObservation, options?: TransportOptions) {
    frame.guard()
    const result = solver.evaluate(query, options)
    frame.guard()
    return result
  }
  function outgoing(
    query: Extract<BandObservation, { kind: 'wall' }>,
    reflectance: number,
    options?: TransportOptions,
  ) {
    frame.guard()
    const result = solver.outgoing(query, reflectance, options)
    frame.guard()
    return result
  }
  return Object.freeze({ evaluate, outgoing })
}

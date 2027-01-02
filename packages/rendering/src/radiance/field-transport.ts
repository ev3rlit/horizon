import type { ReceiverHit } from '../lighting/receivers'
import type { RenderWorld } from '../scene/types'
import { compileTransport, indirectReceiver, type TransportOptions } from './transport'
import { retainProducer } from './transport-gi'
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
  /** Capture only the reflected share at the actual GI receiver addresses.
   * Interpolation and fallback are owned by the receiver, never by the emitter. */
  function capture(
    world: RenderWorld,
    hit: ReceiverHit,
    spacing: number,
    bounce: NonNullable<TransportOptions['bounce']>,
    levels = 3,
  ) {
    frame.guard()
    const table = indirectReceiver(read, world, hit, spacing, levels)
    const cells = Object.fromEntries(
      table.addresses.map(({ key, position, normal }) => [
        key,
        solver.evaluate({ kind: 'wall', position, normal }, { bounce }).indirect,
      ]),
    )
    frame.guard()
    return retainProducer(
      table.publish({
        band: layout.band,
        version: frame.version,
        unit: 'W/m^2',
        path: 'indirect.diffuse',
        cells,
      }),
      frame.guard,
    )
  }
  return Object.freeze({ evaluate, outgoing, capture })
}

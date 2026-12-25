import { z } from 'zod'
import { checkTree, freeze } from '../declarations.js'
import { outputSchema } from '../composition/events.js'
import type { Receipt } from '../domains/index.js'
import { timeUnit } from '../composition/schema.js'
import { id } from '../identifier.js'
import { attempt, EngineFault, issue, type Result } from '../result.js'
import { normalized3 } from '../direction.js'
import { emission, emissionSchema, type Emission } from './schema.js'
import { burstAt, type Burst } from './sequence.js'

// Decode only the fields that cross the presentation boundary. Other devices
// may extend the receipt without affecting this projection.
const shape = emissionSchema.shape
const source = z.object({
  contact: z.object({ entity: id, point: shape.position, normal: shape.normal }).optional(),
  outputs: z.array(outputSchema),
})
const binding = z.strictObject({ output: id, space: shape.space, seed: shape.seed })

/** Join a successful sweep with the committed outputs of the same target.
 * A receipt without a hit or a matching emission schedules nothing. */
export const onContact =
  (output: string, space: Emission['space'], seed: number) =>
  (receipt: Pick<Receipt, 'contact' | 'outputs'>): Result<readonly Burst[]> =>
    attempt(
      () => {
        const route = { output, space, seed }
        checkTree(route)
        const inputs = binding.parse(route)
        checkTree(receipt)
        const { contact, outputs } = source.parse(receipt)
        const bursts: Burst[] = []
        if (contact) {
          if (!normalized3(contact.normal))
            throw new EngineFault(
              issue('vfx.normal', { kind: 'rejection', path: ['contact', 'normal'] }),
            )
          for (const [i, item] of outputs.entries()) {
            if (item.name !== inputs.output || item.entity !== contact.entity) continue
            const at = timeUnit.safeParse(item.time)
            if (!at.success)
              throw new EngineFault(
                issue('vfx.time', { kind: 'rejection', path: ['outputs', i, 'time'] }),
              )
            bursts.push(
              burstAt(
                at.data,
                emission(
                  inputs.space,
                  contact.point,
                  contact.normal,
                  (inputs.seed + bursts.length) >>> 0,
                ),
              ),
            )
          }
        }
        return freeze(bursts)
      },
      'runtime',
      'vfx.contact',
    )

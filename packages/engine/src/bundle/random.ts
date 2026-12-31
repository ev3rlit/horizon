/** Versioned random primitives for statically linked declarations. @module */
import { primitive } from '../composition/algebra-core.js'
import { standardIds } from '../composition/algebra-ids.js'
import * as z from 'zod'
import { hash } from '../hash.js'
import { err, issue } from '../result.js'

export const keyed = primitive({
  id: standardIds.random.keyed,
  version: 1,
  parameters: ['x', 'y', 'seed'],
  options: z.null(),
  failures: [{ code: 'random.key', kind: 'rejection' }],
  bind: () => (x, y, seed) =>
    [x, y, seed].every(Number.isSafeInteger)
      ? hash(x, y, seed)
      : err(issue('random.key', { kind: 'rejection', context: { x, y, seed } })),
})

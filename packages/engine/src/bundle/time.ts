/** Versioned time primitives for statically linked declarations. @module */
import { primitive } from '../composition/algebra-core.js'
import { standardIds } from '../composition/algebra-ids.js'
import * as z from 'zod'
import { isDuration, ticks } from '../chrono/ticks.js'
import { canonical } from '../interval.js'
import { err, issue } from '../result.js'

export const durationTicks = primitive({
  id: standardIds.time.durationTicks,
  version: 1,
  parameters: ['seconds'],
  options: z.null(),
  failures: [{ code: 'time.duration', kind: 'rejection' }],
  bind: () => (seconds) =>
    isDuration(seconds)
      ? canonical(ticks(seconds))
      : err(issue('time.duration', { kind: 'rejection', path: ['seconds'], context: { seconds } })),
})

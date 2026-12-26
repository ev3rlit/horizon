import { z } from 'zod'
import { frequency } from 'everlight-engine/composition'
import {
  compileExecution,
  type Registry,
  type ExecutionDocument,
  type Scope,
} from 'everlight-engine/execution'
import { openExecutionWorld, type SavedExecutionWorld } from 'everlight-engine/worlds'
import { axis, lattice, space, compileField, scalarField } from 'everlight-engine/field'
import { compile, inputs, fields, list } from 'everlight-engine/operation'
import type { Result } from 'everlight-engine/result'

export function take<T>(r: Result<T>): T {
  if (!r.ok) throw Error(JSON.stringify(r.error))
  return r.value
}

// One input tape. An attack belongs to the second physics interval.
export const tape = { seed: 17, attackAt: 10000, windChangeAt: 250000, final: 500000 }
export const skyFrames = [0, 125000, 140000, 160000, 175000, tape.final]
const document: ExecutionDocument = {
  version: 1,
  maps: {},
  sources: { attack: { clock: 'sim', contract: 'event' } },
  root: {
    kind: 'group',
    id: 'battle',
    pause: 'inherit',
    inputs: { attack: { port: 'attack' } },
    outputs: { scene: { child: 'combat', port: 'state' } },
    children: [
      {
        kind: 'unit',
        id: 'ai',
        clock: 'sim',
        when: frequency(10),
        work: 'think',
        reads: { state: { mode: 'same', from: { child: 'combat', port: 'state' } } },
      },
      {
        kind: 'unit',
        id: 'combat',
        clock: 'sim',
        when: frequency(60),
        work: 'resolve',
        reads: {
          pose: { mode: 'same', from: { child: 'physics', port: 'pose' } },
          contacts: { mode: 'windowOf', from: { child: 'physics', port: 'contact' } },
          presses: { mode: 'windowOf', from: { port: 'attack' } },
        },
      },
      {
        kind: 'unit',
        id: 'physics',
        clock: 'sim',
        when: frequency(120),
        work: 'integrate',
        reads: {
          velocity: { mode: 'before', initial: 'spawn', from: { child: 'combat', port: 'state' } },
        },
      },
    ],
  },
}
const registry: Registry = {
  contracts: { value: 'value', event: 'event' },
  work: {
    think: { executor: 'cpu', inputs: { state: 'value' }, outputs: {}, writes: ['ai'], effects: [] },
    resolve: {
      executor: 'cpu',
      inputs: { pose: 'value', contacts: 'event', presses: 'event' },
      outputs: { state: 'value' },
      writes: ['combat'],
      effects: [],
    },
    integrate: {
      executor: 'cpu',
      inputs: { velocity: 'value' },
      outputs: { pose: 'value', contact: 'event' },
      writes: ['physics'],
      effects: [],
    },
  },
}
const plan = take(compileExecution(document, registry))
const schema = z.strictObject({
  physics: z.int(),
  combat: z.int(),
  ai: z.int(),
  contacts: z.int(),
  attacks: z.int(),
  speed: z.number(),
  x: z.number(),
  wind: z.number(),
  drift: z.number(),
  at: z.int(),
  slippery: z.boolean(),
})
export type Battle = z.infer<typeof schema>
export const ground = space('valley', 'm')
const grid = lattice(ground, axis(0, 1, 2), axis(0, 1, 2))
const wetGround = compileField(scalarField(grid, 'normalized', [0.2, 0.4, 0.6, 0.8], { edge: 'clamp' }))
const dryGround = compileField(scalarField(grid, 'normalized', [0.4, 0.3, 0.2, 0.1], { edge: 'clamp' }))
export const groundFor = (id: string) => (id === 'east' ? wetGround : dryGround)
const weather = { wind: z.number(), drift: z.number() }
const readings = inputs(weather)
export const windPlan = take(
  compile(
    fields({
      wind: list(readings.wind, 0, 0),
      drift: list(readings.drift, 0),
    }),
    { inputs: weather },
  ),
)

export function battle(id: string, stopEarly = false, saved?: SavedExecutionWorld) {
  const scope: Scope = { id, generation: saved ? saved.execution.scope.generation + 1 : 1 }
  const soil = groundFor(id)
  return take(
    openExecutionWorld<Battle>(
      plan,
      {
        scope,
        schema,
        state: {
          physics: 0,
          combat: 0,
          ai: 0,
          contacts: 0,
          attacks: 0,
          speed: 1,
          x: 0,
          wind: id === 'east' ? 2 : -1,
          drift: 0,
          at: 0,
          slippery: false,
        },
        sources: { attack: { scope, source: ['attack'] } },
        initial: { spawn: { scope, clock: 'sim', source: ['spawn'], at: 0, revision: 0 } },
        work: {
          integrate(s, job) {
            const at = job.ticket.at
            const drift = s.drift + (s.wind * (at - s.at)) / 1e6
            const wind = id === 'east' && at === tape.windChangeAt ? 4 : s.wind
            return {
              state: { ...s, at, drift, wind, x: s.x + s.speed, physics: s.physics + 1 },
              outputs: s.physics < 2 ? ['pose', 'contact'] : ['pose'],
            }
          },
          resolve(s, { reads }) {
            if (!Array.isArray(reads.contacts) || !Array.isArray(reads.presses))
              throw Error('Expected event windows')
            const slippery = take(soil.read({ space: ground, x: 1, z: 1 })).value >= 0.6
            return {
              state: {
                ...s,
                combat: s.combat + 1,
                contacts: s.contacts + reads.contacts.length,
                attacks: s.attacks + reads.presses.length,
                speed: slippery ? 2 : 1,
                slippery,
              },
              outputs: ['state'],
              ...(s.physics === 4 && stopEarly && { stop: true as const }),
            }
          },
          think: (s) => ({ state: { ...s, ai: s.ai + 1 } }),
        },
      },
      saved,
    ),
  )
}
export type Match = ReturnType<typeof battle>
export function advance(match: Match, seq: number, previous: number, through: number) {
  const { scope } = match.read()
  const inputs =
    previous < tape.attackAt && tape.attackAt <= through
      ? [{ scope, source: ['attack'], at: tape.attackAt, revision: 1, clock: 'sim' }]
      : []
  const report = take(match.advance({ clock: 'sim', seq, through, inputs }))
  for (const { receipt } of report.notices)
    if (receipt.status === 'failed') throw Error(JSON.stringify(receipt.error))
  return report
}

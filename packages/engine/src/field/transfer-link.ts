import { z } from 'zod'
import { frequencyGrid, occurrences } from '../chrono/frequency.js'
import { seconds } from '../chrono/units.js'
import { checkTree, freeze, sameData } from '../declarations.js'
import type { Contributor } from '../execution/bundle.js'
import type { Dispatch, Registry, Unit } from '../execution/types.js'
import { id } from '../identifier.js'
import { attempt, EngineFault, issue, type Result } from '../result.js'
import type { ExecutionWorld, WorldStep } from '../worlds/execution.js'
import {
  transfer,
  transferInputSchema,
  transferStateSchema,
  validateExchanges,
  type Exchange,
  type TransferAuthority,
  type TransferInput,
  type TransferState,
} from './transfer.js'

export type TransferBinding = TransferAuthority &
  Readonly<{
    schema?: z.ZodType<TransferState>
    resources: Readonly<{
      producerHz: number
      consumerHz: number
      /** Return the immutable payload for each emitted event, in emission order. */
      produce(state: TransferState, job: Dispatch): readonly TransferInput[]
    }>
  }>
export type Contribution = Readonly<{
  units: readonly Unit[]
  registry: Registry
  work: Readonly<Record<string, WorldStep<TransferState>>>
  schema: z.ZodType<TransferState>
  contributors(world: ExecutionWorld<TransferState>): readonly Contributor[]
}>
function fail(code: string): never {
  throw new EngineFault(issue(code, { kind: 'rejection' }))
}

// A producer may append pending events without advancing the inventory
// revision. Two forks can even have the same scope, time and contents.
const issued = new WeakMap<Contributor['read'], object>()
export const inventoryFormat = 'field.inventory.v1'
export function belongsTo(read: Contributor['read'], commit: object) {
  return issued.get(read) === commit
}

/** Attach two units to an existing execution group. The world retains event bodies alongside the clock's stamps. */
export function linkTransfers(
  declarations: readonly Exchange[],
  binding: TransferBinding,
): Result<Contribution> {
  return attempt(
    () => {
      const valid = validateExchanges(declarations)
      if (!valid.ok) throw new EngineFault(valid.error)
      const { owner, resources, schema = transferStateSchema } = binding
      const scope = freeze(
        z.strictObject({ id, generation: z.int().nonnegative() }).parse(binding.scope),
      )
      const rules = Object.freeze({ ...binding.rules })
      const exchanges = freeze(structuredClone(declarations.filter((e) => e.owner === owner)))
      if (!exchanges.length) fail('field.writer')
      const clock = exchanges[0].clock
      if (exchanges.some((e) => e.clock !== clock)) fail('execution.clock')
      if (exchanges.some((e) => typeof rules[e.rule] !== 'function')) fail('field.rule')
      const { producerHz, consumerHz, produce } = resources
      if (typeof produce !== 'function') fail('field.missing')
      const unit = (name: string, hz: number, reads: Unit['reads']): Unit => ({
        kind: 'unit',
        id: name,
        work: name,
        clock,
        reads,
        when: { kind: 'frequency', count: z.int().positive().parse(hz), window: seconds(1) },
      })
      const units = freeze([
        unit('issueTransfers', producerHz, {}),
        unit('commitTransfers', consumerHz, {
          transfers: { mode: 'windowOf', from: { child: 'issueTransfers', port: 'request' } },
        }),
      ])
      const consumers = frequencyGrid(consumerHz, 1_000_000)
      const registry: Registry = freeze({
        contracts: { transfer: 'event' },
        work: {
          issueTransfers: {
            executor: 'cpu',
            writes: ['inbox'],
            effects: [],
            inputs: {},
            outputs: { request: 'transfer' },
          },
          commitTransfers: {
            executor: 'cpu',
            writes: ['inbox', ...new Set(exchanges.flatMap((e) => [e.from, e.to]))],
            effects: [],
            inputs: { transfers: 'transfer' },
            outputs: { applied: 'transfer' },
          },
        },
      })
      const check = (s: TransferState, j: Dispatch) => {
        if (
          !sameData(j.ticket.scope, scope) ||
          s.owner !== owner ||
          (s.scopeId !== undefined && s.scopeId !== scope.id)
        )
          fail('field.authority')
      }
      const work: Contribution['work'] = {
        issueTransfers(s, j) {
          check(s, j)
          const at = j.ticket.at
          const inputs = produce(s, j)
          checkTree(inputs)
          const pending = inputs.map((item) => {
            const { scope: source, ...input } = transferInputSchema.parse(item)
            if (!sameData(source, scope)) fail('field.authority')
            if (input.clock !== clock) fail('execution.clock')
            if (input.toUs > at) fail('field.stale')
            return { at, input }
          })
          return {
            state: { ...s, scopeId: scope.id, pending: [...s.pending, ...pending] },
            outputs: pending.map(() => 'request'),
          }
        },
        commitTransfers(s, j) {
          check(s, j)
          const events = j.reads.transfers
          if (!Array.isArray(events) || events.length !== s.pending.length) fail('field.missing')
          const inputs = s.pending.map(({ at, input }, i) => {
            if (events[i].at !== at || !sameData(events[i].scope, scope)) fail('field.missing')
            return { ...input, scope }
          })
          const change = transfer(s, inputs, exchanges, { scope, owner, rules })
          if (!change.ok) throw new EngineFault(change.error)
          // windowOf selects emission stamps. Validate the physical end time too, except for retries.
          const current = occurrences(consumers, j.ticket.at - 1)
          for (const receipt of change.value.receipts) {
            if (!receipt.duplicate && occurrences(consumers, receipt.input.toUs - 1) !== current)
              fail('field.stale')
          }
          return {
            state: { ...change.value.state, pending: [] },
            outputs: change.value.receipts.filter((r) => !r.duplicate).map(() => 'applied'),
          }
        },
      }
      return Object.freeze({
        units,
        registry,
        schema,
        work: Object.freeze(work),
        contributors(world: ExecutionWorld<TransferState>) {
          const current = world.read()
          if (!sameData(scope, current.scope) || current.state.owner !== owner) fail('field.authority')
          const read = () => ({ revision: current.state.revision, value: current.state })
          issued.set(read, current)
          return [Object.freeze({ id: 'inventory', format: inventoryFormat, read })]
        },
      })
    },
    'compile',
    'field.schema',
  )
}

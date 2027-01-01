import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as field from 'everlight-engine/field'
import * as execution from 'everlight-engine/execution'
import * as worlds from 'everlight-engine/worlds'

export const data = JSON.parse(
  readFileSync('docs/features/virtualized-field/acceptance.cases.json', 'utf8'),
)
export function take<T>(r: { ok: true; value: T } | { ok: false; error: { code: string } }): T {
  if (!r.ok) throw new Error(JSON.stringify(r.error))
  return r.value
}
export function fails(r: { ok: true } | { ok: false; error: { code: string } }, code: string) {
  if (r.ok) assert.fail('expected ' + code)
  assert.equal(r.error.code, code)
}
export const owner = 'matter'
export const scope = { id: 'east', generation: 1 }
export const rules: Record<string, field.TransferRule> = {
  'move@1': (input, _, e) => {
    if (input.unit !== e.unit) throw Error('mismatched units')
    return input.amount
  },
}
export const authority = { owner, scope, rules }
export const ids: string[] = data.sand.order
export const exchanges = ['lift', 'move', 'settle'].map((id, i) =>
  field.exchange(id, {
    owner,
    clock: 'sim',
    rule: 'move@1',
    from: ids[i],
    to: ids[i + 1],
    input: 'event',
    quantity: 'mass',
    unit: 'g',
    preserve: ['mass', 'component', 'history'],
    boundary: 'closed',
    timing: 'window',
  }),
)
export function balances(start = 1000) {
  return field.inventory(
    owner,
    ids.map((id, i) => ({ id, component: 'sand', unit: 'g', amount: i === 0 ? start : 0 })),
  )
}
export const grams = (s: field.TransferState) => s.balances.map((b) => b.amount)
export function event(changes: Partial<field.TransferInput> = {}): field.TransferInput {
  return {
    scope,
    exchange: 'lift',
    baseRevision: 0,
    origin: 'east:track:3',
    sequence: 1,
    fromUs: 0,
    toUs: 50_000,
    clock: 'sim',
    component: 'sand',
    unit: 'g',
    amount: 100,
    history: ['contact:12'],
    ...changes,
  }
}
type Produce = field.TransferBinding['resources']['produce']
export const replay: Produce = (_s, j) => {
  const index = Math.min(j.ticket.at / 50000, 3) - 1
  if (j.ticket.at > 200000) return []
  return [
    event({
      scope: j.ticket.scope,
      exchange: exchanges[index].id,
      sequence: index + 1,
      baseRevision: index,
      fromUs: index * 50000,
      toUs: (index + 1) * 50000,
      amount: index === 2 ? 30 : 100,
    }),
  ]
}
export function setup(
  target = scope,
  produce: Produce = replay,
  producerHz = 20,
  consumerHz = 20,
  source = balances(),
) {
  const binding = { scope: target, owner, rules, resources: { produce, producerHz, consumerHz } }
  const linked = take(field.linkTransfers(exchanges, binding))
  const plan = take(
    execution.compileExecution(
      {
        version: 1,
        sources: {},
        maps: {},
        root: {
          kind: 'group',
          id: 'room',
          pause: 'inherit',
          inputs: {},
          outputs: {},
          children: linked.units,
        },
      },
      linked.registry,
    ),
  )
  const program: worlds.WorldProgram<field.TransferState> = {
    scope: target,
    schema: linked.schema,
    state: source,
    work: linked.work,
  }
  return {
    linked,
    execution: plan,
    program,
    open: (saved?: worlds.SavedExecutionWorld) => take(worlds.openExecutionWorld(plan, program, saved)),
  }
}
export function advance(w: worlds.ExecutionWorld<field.TransferState>, seq: number, through: number) {
  const r = take(w.advance({ seq, clock: 'sim', through }))
  for (const n of r.notices) assert.equal(n.receipt.status, 'committed', JSON.stringify(n.receipt))
  return r
}

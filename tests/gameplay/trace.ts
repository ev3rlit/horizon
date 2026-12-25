// Same command probe is run in a clean process for each source fixture.
// Observation order is part of the contract. No sorting or default filling.
import assert from 'node:assert/strict'
import {
  DefinitionRegistry,
  AbilityRuntime,
  type Handle,
  type Result,
  type Notice,
} from '../../packages/engine/src/gameplay/index.js'
import { createGasProfiles, consume } from '../../packages/engine/src/gameplay/index.js'
import type { GasProfile } from '../../packages/engine/src/gameplay/index.js'
function value<T>(r: Result<T>) {
  if (r.status !== 'Succeeded') assert.fail(JSON.stringify(r.failures))
  return r.value
}
type Input = {
  initialState: { actors: { id: string; attributes: unknown[] }[] }
  definitions: unknown[]
  profiles?: GasProfile[]
  randomValues: number[]
  commands: {
    op: string
    definition: string
    key: string
    attribute: string
    amount: number
    seconds: number
  }[]
}
export function recordTrace(f: Input) {
  const registry = new DefinitionRegistry()
  for (const definition of f.definitions) value(registry.prepare(definition))
  const { attributes } = f.initialState.actors[0]
  value(registry.prepare({ schemaVersion: 1, kind: 'AttributeSet', id: 'Stats', data: { attributes } }))
  const profiles = createGasProfiles(f.profiles)
  let index = 0
  const sim = value(
    AbilityRuntime.create(
      registry,
      { 'fixture.wait': () => {}, ...profiles.abilities },
      {
        extensions: profiles.extensions,
        random: () => f.randomValues[index++],
      },
    ),
  )
  const actor = value(sim.createSystem(['Stats']))
  const notices: Notice[] = []
  const stop = value(actor.observe((n) => notices.push(n)))
  let grant: Handle<'Ability'> | undefined,
    cast: Handle<'Activation'> | undefined,
    effect: Handle<'Effect'> | undefined
  const records = f.commands.map((c) => {
    let result: Result<unknown>
    switch (c.op) {
      case 'grant': {
        const r = actor.grant(c.definition)
        grant = value(r)
        result = r
        break
      }
      case 'activate': {
        const r = actor.tryActivate(grant!)
        cast = value(r)
        result = r
        break
      }
      case 'apply': {
        const r = actor.apply(c.definition)
        const applied = value(r)
        if ('effectHandle' in applied) effect = applied.effectHandle
        result = r
        break
      }
      case 'remove':
        result = actor.removeEffect(effect!)
        break
      case 'consume':
        result = consume(actor, c.attribute, c.amount)
        break
      case 'advance':
        result = sim.advance(c.seconds)
        break
      case 'commit':
        result = actor.commit(cast!, c.key)
        break
      case 'cancel':
        result = actor.cancel(cast!)
        break
      case 'tryAgain':
        result = actor.tryActivate(grant!)
        break
      case 'refund':
        result = actor.compensate(cast!, 'First', c.key)
        break
      case 'revoke':
        result = actor.revoke(grant!)
        break
      default:
        throw Error('Unknown command ' + c.op)
    }
    return JSON.parse(
      JSON.stringify({
        result,
        state: actor.snapshot(),
        resources: value(actor.resources()),
        random: sim.randomCursor,
        events: notices.splice(0),
        cooldown: grant && actor.getCooldown(grant),
        receipt: cast && actor.getReceipt(cast, 'First'),
        subscriptions: actor.events.subscriptionCount + actor.inputs.subscriptionCount,
      }),
    )
  })
  stop()
  value(sim.dispose())
  assert.equal(actor.events.subscriptionCount + actor.inputs.subscriptionCount, 0)
  return records
}

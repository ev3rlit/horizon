import assert from 'node:assert/strict'
import {
  DefinitionRegistry,
  AbilityRuntime,
  type Notice,
  type Handle,
  type Result,
} from '../../packages/engine/src/gameplay/index.js'
import {
  createGasProfiles,
  consume,
  consumeUpTo,
  type GasProfile,
} from '../../packages/engine/src/gameplay/index.js'
export interface CoreFixture {
  profiles?: GasProfile[]
  schemaVersion: number
  definitions: unknown[]
  initialState: {
    actors: {
      id: string
      attributes: unknown[]
    }[]
  }
  randomValues: number[]
  commands: (
    | {
        op: 'apply'
        target: string
        source?: string
        definition: string
        as: string
      }
    | { op: 'grant'; target: string; definition: string; as: string }
    | { op: 'activate'; target: string; ability: string; as: string }
    | { op: 'commit'; target: string; activation: string; key: string }
    | { op: 'end' | 'cancel'; target: string; activation: string }
    | { op: 'revoke'; target: string; ability: string }
    | { op: 'remove'; target: string; effect: string }
    | {
        op: 'consume'
        target: string
        attribute: string
        amount: number
        partial?: boolean
        expectedConsumed: number
      }
    | { op: 'advance'; seconds: number; repeat?: number }
    | { op: 'expectTag'; target: string; tag: string; count: number }
  )[]
  expected: {
    tags?: Record<string, Record<string, number>>
    attributes: Record<string, Record<string, { base: number; current: number }>>
    activeEffects: unknown[]
    traceProjection: string[]
    randomCursor?: number
  }
}
function value<T>(r: Result<T>) {
  assert.equal(r.status, 'Succeeded', JSON.stringify(r))
  if (r.status !== 'Succeeded') throw Error()
  return r.value
}
/** The supported fixture commands intentionally reject, rather than skip, unknown operations. */
export function runFixture(fixture: CoreFixture) {
  assert.equal(fixture.schemaVersion, 1)
  const registry = new DefinitionRegistry()
  fixture.definitions.forEach((d) => value(registry.prepare(d)))
  for (const actor of fixture.initialState.actors)
    value(
      registry.prepare({
        schemaVersion: 1,
        kind: 'AttributeSet',
        id: `Fixture.${actor.id}`,
        data: { attributes: actor.attributes },
      }),
    )
  const profiles = createGasProfiles(fixture.profiles ?? [])
  let randomIndex = 0
  const session = value(
    AbilityRuntime.create(
      registry,
      { ...profiles.abilities, 'fixture.wait': () => {} },
      {
        extensions: profiles.extensions,
        random: () => {
          assert.ok(randomIndex < fixture.randomValues.length, 'Fixture random sequence exhausted')
          return fixture.randomValues[randomIndex++]!
        },
      },
    ),
  )
  const actors = new Map(
    fixture.initialState.actors.map((a) => [a.id, value(session.createSystem([`Fixture.${a.id}`]))]),
  )
  const notices: Notice[] = [],
    aliases = new Map<string, string>(),
    grants = new Map<string, Handle<'Ability'>>(),
    casts = new Map<string, Handle<'Activation'>>(),
    handles = new Map<string, Handle<'Effect'>>()
  for (const actor of actors.values()) value(actor.observe((n) => notices.push(n)))
  for (const command of fixture.commands) {
    if (command.op === 'advance') {
      for (let i = 0; i < (command.repeat ?? 1); i++) value(session.advance(command.seconds))
    } else if (command.op === 'expectTag') {
      assert.equal(value(actors.get(command.target)!.getTagCount(command.tag)), command.count)
    } else if (command.op === 'apply') {
      const actor = actors.get(command.target)
      assert.ok(actor)
      const source = command.source ? actors.get(command.source) : undefined
      if (command.source) assert.ok(source)
      const result = value(actor.apply(command.definition, { source }))
      if (result.kind === 'Added' || result.kind === 'Stacked') {
        aliases.set(`${actor.id}:${result.effectHandle.id}`, command.as)
        handles.set(command.as, result.effectHandle)
      } else if (result.kind === 'Executed') aliases.set(`${actor.id}:${result.executionId}`, command.as)
      else assert.fail('Unsupported fixture refresh')
    } else if (command.op === 'grant') {
      grants.set(command.as, value(actors.get(command.target)!.grant(command.definition)))
    } else if (command.op === 'activate') {
      const actor = actors.get(command.target)!
      const cast = value(actor.tryActivate(grants.get(command.ability)!))
      casts.set(command.as, cast)
      aliases.set(`${actor.id}:${cast.id}`, command.as)
    } else if (command.op === 'commit') {
      value(actors.get(command.target)!.commit(casts.get(command.activation)!, command.key))
    } else if (command.op === 'end' || command.op === 'cancel') {
      value(actors.get(command.target)![command.op](casts.get(command.activation)!))
    } else if (command.op === 'revoke') {
      value(actors.get(command.target)!.revoke(grants.get(command.ability)!))
    } else if (command.op === 'remove') {
      const actor = actors.get(command.target),
        handle = handles.get(command.effect)
      assert.ok(actor)
      assert.ok(handle)
      value(actor.removeEffect(handle))
    } else if (command.op === 'consume') {
      const actor = actors.get(command.target)
      assert.ok(actor)
      const result = value(
        (command.partial ? consumeUpTo : consume)(actor, command.attribute, command.amount),
      )
      assert.equal(result.consumed, command.expectedConsumed)
    } else assert.fail('Unsupported fixture command')
  }
  for (const [id, attributes] of Object.entries(fixture.expected.attributes)) {
    const actor = actors.get(id)
    assert.ok(actor)
    for (const [attribute, expected] of Object.entries(attributes)) {
      assert.equal(actor.snapshot().attributes[attribute]?.base, expected.base)
      assert.equal(actor.snapshot().attributes[attribute]?.current, expected.current)
    }
  }
  assert.deepEqual(
    [...actors.values()].flatMap((a) => a.snapshot().effects),
    fixture.expected.activeEffects,
  )
  const trace = notices.flatMap((n) => {
    const p = n.payload as {
      effectHandle?: { id: number }
      activation?: Handle
      applicationId?: number
      sequence?: number
      reason?: string
    }
    const alias = p.effectHandle
      ? aliases.get(`${n.systemId}:${p.effectHandle.id}`)
      : aliases.get(`${n.systemId}:${p.applicationId}`)
    if (p.activation && ['Activated', 'Committed', 'Ended'].includes(n.tag))
      return [`${aliases.get(`${n.systemId}:${p.activation.id}`)}:${n.tag}`]
    if (n.tag === 'Executed') return [`${alias}:Executed:${p.sequence}`]
    if (n.tag === 'EffectRemoved') return [`${alias}:Removed:${p.reason}`]
    return []
  })
  for (const [actor, tags] of Object.entries(fixture.expected.tags ?? {}))
    for (const [tag, count] of Object.entries(tags))
      assert.equal(value(actors.get(actor)!.getTagCount(tag)), count)
  assert.deepEqual(
    trace,
    fixture.expected.traceProjection.flatMap((entry) => {
      const range = /^(.*:Executed:)(\d+)\.\.(\d+)$/.exec(entry)
      if (!range) return [entry]
      return Array.from(
        { length: Number(range[3]) - Number(range[2]) + 1 },
        (_, i) => range[1] + String(i + Number(range[2])),
      )
    }),
  )
  if (fixture.expected.randomCursor !== undefined)
    assert.equal(session.randomCursor, fixture.expected.randomCursor)
  value(session.dispose())
}

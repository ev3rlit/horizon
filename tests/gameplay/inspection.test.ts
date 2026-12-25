import test from 'node:test'
import assert from 'node:assert/strict'
import { compileGame, compileGameResult } from '../../packages/engine/src/composition/index.js'
import {
  AbilityRuntime,
  attributeSet,
  abilitySet,
  cast,
  contribution,
  effect,
  gameplay,
  query,
  scalar,
  type AbilityRegistration,
} from '../../packages/engine/src/gameplay/index.js'

test('inspect nested queries, curves, source captures, grants, follow-ups and cost policies without starting a run', () => {
  const workshop = gameplay({
    profiles: ['gas.bonus-then-base', 'gas.tag-count'],
    definitions: [
      { schemaVersion: 1, kind: 'Curve', id: 'Scale', data: { keys: [{ level: 1, value: 1 }] } },
      attributeSet('Stores', { id: 'Ore', base: 5 }, { id: 'Heat', base: 1 }),
      contribution('Cool', 'Heat', -1),
      effect('Pressure', {
        duration: {
          kind: 'Custom',
          extension: {
            kind: 'MagnitudeCalculation',
            id: 'gas.tag-count',
            version: 1,
            parameters: { from: 'Source', tag: 'Forge.Count', counter: 'Stack' },
          },
        },
        period: { ...scalar(1), curve: 'Scale' },
        requirements: query({ op: 'All', queries: [{ op: 'None', tags: ['Cold'] }] }),
        ongoing: query({ op: 'Any', tags: ['Fed'] }),
        modifiers: [
          {
            operation: 'Add',
            attribute: 'Heat',
            magnitude: { kind: 'SetByCaller', tag: 'Order.Heat' },
            source: query({ op: 'Any', tags: ['Smith'] }),
            target: query({ op: 'None', tags: ['Smothered'] }),
          },
        ],
        grantedTags: ['Hot'],
        cue: 'Glow',
        followUps: [{ when: 'Expired', effect: 'Cool' }],
      }),
      cast(
        'Stoke',
        {
          targetRequirements: query({ op: 'All', tags: ['Kiln'] }),
          costs: [{ attribute: 'Ore', amount: 1 }],
          spendPolicy: {
            kind: 'ResourceSpendPolicy',
            id: 'gas.bonus-then-base',
            version: 1,
            parameters: {},
          },
          compensation: {
            kind: 'CompensationPolicy',
            id: 'gas.restore-contributions',
            version: 1,
            parameters: {},
          },
        },
        { op: 'commit', key: 'Charge' },
        { op: 'apply', effect: 'Pressure', to: 'target' },
        { op: 'cue', tag: 'Smoke' },
      ),
      abilitySet('Kit', {
        attributes: ['Stores'],
        tags: ['Working'],
        abilities: [{ definition: 'Stoke', inputTag: 'Press' }],
      }),
    ],
  })
  const plan = compileGame(workshop, { processors: [AbilityRuntime.processor()] })
  const info = plan.processors[0]
  const expected = {
    reads: [
      'Cold',
      'Fed',
      'Smith',
      'Smothered',
      'Source.Stack.Forge.Count',
      'Curve.Scale',
      'Order.Heat',
      'gas.tag-count',
      'gas.bonus-then-base',
      'gas.restore-contributions',
      'Kiln',
      'Ore',
      'Press',
      'Ability.Stoke',
      'Effect.Pressure',
      'Effect.Cool',
      'AttributeSet.Stores',
    ],
    writes: ['Hot', 'Heat', 'Ore', 'Working'],
    emits: ['Glow', 'Smoke'],
  }
  for (const [key, entries] of Object.entries(expected)) {
    const actual = info[key as keyof typeof expected]
    assert.ok(Object.isFrozen(actual))
    assert.deepEqual(
      entries.filter((x) => !actual.includes(x)),
      [],
    )
    assert.equal(new Set(actual).size, actual.length)
  }
  assert.deepEqual(
    info,
    compileGame(JSON.parse(JSON.stringify(workshop)), { processors: [AbilityRuntime.processor()] })
      .processors[0],
  )
})

test('inspect dynamic calculation inputs and outputs without executing the calculation', () => {
  let calls = 0
  const engine = AbilityRuntime.processor(
    {},
    {
      extensions: {
        executions: {
          'kiln.release': {
            validate() {},
            dependencies: (p) => ({ sourceAttributes: [String(p.fuel)], sourceTags: ['Crew'] }),
            outputs: () => ['Steam'],
            execute() {
              calls++
            },
          },
        },
      },
    },
  )
  const recipe = gameplay({
    definitions: [
      effect('Vent', {
        executions: [
          { kind: 'ExecutionCalculation', id: 'kiln.release', version: 1, parameters: { fuel: 'Coal' } },
        ],
      }),
    ],
  })
  const info = compileGame(recipe, { processors: [engine] }).processors[0]
  assert.deepEqual(
    ['kiln.release', 'Source.Coal', 'Source.Tag.Crew'].filter((name) => !info.reads.includes(name)),
    [],
  )
  assert.ok(info.writes.includes('Steam'))
  assert.equal(calls, 0)
})
test('invalid host dependency metadata cannot enter an immutable execution plan', () => {
  const configure: AbilityRegistration = {
    validate() {},
    execute() {},
    dependencies: () => ({ reads: [''], writes: ['Heat'], emits: [] }),
  }
  const data = gameplay({
    definitions: [
      {
        schemaVersion: 1,
        kind: 'Ability',
        id: 'Empty',
        data: { implementation: { kind: 'Ability', id: 'kiln.stoke', version: 1, parameters: {} } },
      },
    ],
  })
  const result = compileGameResult(data, {
    processors: [AbilityRuntime.processor({ 'kiln.stoke': configure })],
  })
  assert.ok(!result.ok)
  assert.equal(result.error.code, 'gameplay.InvalidDependencies')
  assert.deepEqual(result.error.path, [
    'processors',
    0,
    'parameters',
    'definitions',
    0,
    'data',
    'implementation',
    'id',
  ])
})

test('the selected event reaction exposes the same read contract as a studio ability', () => {
  const trigger = {
    schemaVersion: 1,
    kind: 'Ability',
    id: 'Reclaim',
    data: {
      triggers: [{ kind: 'GameplayEvent', tag: 'Spent' }],
      implementation: {
        kind: 'Ability',
        id: 'gas.event-effect',
        version: 1,
        parameters: {
          effect: 'Return',
          target: 'Self',
          scaleAttribute: 'Efficiency',
          magnitudeTag: 'Yield',
          ignoreQuery: { op: 'Any', queries: [{ op: 'All', tags: ['Returned'] }] },
        },
      },
    },
  }
  const recipe = gameplay({
    profiles: ['gas.event-effect'],
    definitions: [
      attributeSet('Stores', { id: 'Ore', base: 5 }, { id: 'Efficiency', base: 0.5 }),
      contribution('Return', 'Ore', { kind: 'SetByCaller', tag: 'Yield' }),
      trigger,
    ],
  })
  const { reads } = compileGame(recipe, { processors: [AbilityRuntime.processor()] }).processors[0]
  assert.deepEqual(
    ['Effect.Return', 'Spent', 'Efficiency', 'Returned', 'Yield'].filter(
      (name) => !reads.includes(name),
    ),
    [],
  )
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  compileGame,
  compileGameResult,
  emit,
  entity,
  event,
  game,
  ref,
  when,
} from '../../src/engine/composition/index.js'
import {
  AbilityRuntime,
  attributeSet,
  abilitySet,
  cast,
  contribution,
  effect,
  gameplay,
  validateBundle,
  type GameplayContent,
} from '../../src/engine/gameplay/index.js'

const module = AbilityRuntime.processor()
const options = { processors: [module] }
const stores = attributeSet('Stores', { id: 'Fuel', base: 12 })
const pay = cast('Fire', { costs: [{ attribute: 'Fuel', amount: 3 }] }, { op: 'commit', key: 'Charge' })
const kit = abilitySet('Tank', { attributes: ['Stores'] })
const torch = abilitySet('Torch', { abilities: [{ definition: 'Fire' }] })
const sample = ref('Gauge', 'fuel')
const press = entity('Press', when(event('print'), emit('page')))
function rejected(data: GameplayContent, code: string, at: (string | number)[]) {
  const result = compileGameResult(game(press, gameplay(data)), options)
  assert.ok(!result.ok, 'Expected link failure at ' + at.join('.'))
  assert.equal(result.error.code, 'gameplay.' + code)
  assert.deepEqual(result.error.path, ['processors', 0, 'parameters', ...at])
}

test('an equipped attribute is available to ordered grants, direct costs and replicated samples', () => {
  const plan = compileGame(
    gameplay({
      definitions: [stores, pay, kit, torch],
      actors: [{ id: 'Oven', attributes: [], sets: ['Tank', 'Torch'], grants: ['Fire'] }],
      samples: [{ signal: sample, actor: 'Oven', attribute: 'Fuel' }],
    }),
    options,
  )
  const run = plan.create()
  const oven = run.processor(module).actor('Oven')
  assert.equal(oven.readGrants().length, 2)
  assert.equal(run.readSample(sample), 12)
  for (const grant of oven.readGrants()) assert.equal(oven.tryActivate(grant).status, 'Succeeded')
  assert.equal(run.readSample(sample), 6)
  const restored = plan.restore(JSON.parse(JSON.stringify(run.snapshot())))
  assert.equal(restored.readSample(sample), 6)
  run.dispose()
  restored.dispose()
})

test('an ability set cannot spend an attribute that is only equipped later', () => {
  rejected(
    {
      definitions: [stores, pay, kit, torch],
      actors: [{ id: 'Oven', attributes: [], sets: ['Torch', 'Tank'] }],
    },
    'MissingAttribute',
    ['definitions', 1, 'data', 'costs', 0, 'attribute'],
  )
})
test('duplicate initial equipment and unresolved maximums fail before opening a world', () => {
  rejected(
    {
      definitions: [stores, kit],
      actors: [{ id: 'Oven', attributes: ['Stores'], sets: ['Tank'] }],
    },
    'DuplicateAttribute',
    ['actors', 0, 'sets', 0],
  )
  rejected(
    {
      definitions: [attributeSet('Stores', { id: 'Fuel', base: 1, maximumAttribute: 'Size' })],
      actors: [{ id: 'Oven', attributes: ['Stores'] }],
    },
    'MissingAttribute',
    ['definitions', 0, 'data', 'attributes', 0, 'maximumAttribute'],
  )
})
test('invalid JSON rows and unknown route tags retain the authored location', () => {
  for (const bad of [null, [], 5])
    rejected({ definitions: [stores, bad] }, 'InvalidObject', ['definitions', 1])
  rejected(
    {
      definitions: [
        { schemaVersion: 1, id: 'Known', kind: 'TagDictionary', data: { tags: ['Page.Done'] } },
      ],
      actors: [{ id: 'Oven', attributes: [] }],
      inputs: [{ entity: 'Press', output: 'page', actor: 'Oven', event: 'Page.Missing' }],
    },
    'UnknownTag',
    ['inputs', 0, 'event'],
  )
})

for (const [id, row, code, field, path] of [
  [
    'attribute group',
    abilitySet('Tank', { attributes: ['Missing'] }),
    'UnknownDefinition',
    ['attributes', 0],
    'attributes[0]',
  ],
  [
    'set grant',
    abilitySet('Tank', { abilities: [{ definition: 'Absent' }] }),
    'UnknownDefinition',
    ['abilities', 0, 'definition'],
    'abilities[0].definition',
  ],
  [
    'initial effect',
    abilitySet('Tank', { effects: [{ definition: 'Absent' }] }),
    'UnknownDefinition',
    ['effects', 0, 'definition'],
    'effects[0].definition',
  ],
  [
    'cooldown',
    cast('Craft', { cooldown: 'Gain' }, { op: 'commit', key: 'Craft' }),
    'InvalidCooldown',
    ['cooldown'],
    'cooldown',
  ],
  [
    'chained effect',
    effect('Steam', { followUps: [{ when: 'Applied', effect: 'Absent' }] }),
    'UnknownDefinition',
    ['followUps', 0, 'effect'],
    'followUps[0].effect',
  ],
  [
    'cycle',
    effect('Steam', { followUps: [{ when: 'Applied', effect: 'Steam' }] }),
    'EffectChainCycle',
    ['followUps', 0, 'effect'],
    'followUps[0].effect',
  ],
] as const)
  test('authored reference is diagnosed by both entry points · ' + id, () => {
    const definitions = [contribution('Gain', 'Fuel', 1), row]
    rejected({ definitions }, code, ['definitions', 1, 'data', ...field])
    assert.deepEqual(
      validateBundle(definitions).map((e) => [e.code, e.path]),
      [[code, 'definitions[1].data.' + path]],
    )
  })

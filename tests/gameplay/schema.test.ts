import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Ajv2020 } from 'ajv/dist/2020.js'
import {
  DefinitionRegistry,
  tag,
  extensionId,
  spells as s,
} from '../../packages/engine/src/gameplay/index.js'
const schema = JSON.parse(
  readFileSync(new URL('../../docs/schemas/gameplay/definition.schema.json', import.meta.url), 'utf8'),
)
const ajv = new Ajv2020({
  strict: true,
  strictRequired: false,
  allErrors: true,
})
ajv.addFormat('gas-tag', {
  type: 'string',
  validate: (value) => {
    try {
      tag(value)
      return true
    } catch {
      return false
    }
  },
})
ajv.addFormat('gas-extension-id', {
  type: 'string',
  validate: (value) => {
    try {
      extensionId(value)
      return true
    } catch {
      return false
    }
  },
})
const validate = ajv.compile(schema)
const definitions = [
  {
    schemaVersion: 1,
    kind: 'AttributeSet',
    id: 'Stats',
    data: {
      attributes: [
        { id: 'Health', base: 100, min: 0 },
        { id: 'Damage', kind: 'Meta' },
      ],
    },
  },
  {
    schemaVersion: 1,
    kind: 'Effect',
    id: 'Buff',
    data: {
      durationType: 'Duration',
      duration: { kind: 'Scalar', value: 2 },
      stacking: {
        grouping: 'ByTarget',
        maxStacks: 2,
        key: { kind: 'StackKey', id: 'key', version: 1 },
      },
      modifiers: [
        {
          attribute: 'Health',
          operation: 'Add',
          magnitude: {
            kind: 'Custom',
            extension: {
              kind: 'MagnitudeCalculation',
              id: 'value',
              version: 1,
            },
          },
        },
      ],
    },
  },
  {
    schemaVersion: 1,
    kind: 'Ability',
    id: 'A',
    data: {
      implementation: { kind: 'Ability', id: 'A', version: 1 },
      group: 'ExclusiveReplaceable',
      concurrency: 'Restart',
      canCancel: { kind: 'Requirement', id: 'cancel', version: 1 },
      triggers: [{ kind: 'OnGranted' }, { kind: 'WhileInputActive', tag: 'Fire' }],
      compensation: { kind: 'CompensationPolicy', id: 'refund', version: 1 },
    },
  },
  {
    schemaVersion: 1,
    kind: 'AbilitySet',
    id: 'Kit',
    data: {
      abilities: [{ definition: 'A' }],
      effects: [{ definition: 'Buff', setByCaller: { Amount: 2 } }],
    },
  },
  {
    schemaVersion: 1,
    kind: 'TagDictionary',
    id: 'Tags.Core',
    data: { tags: ['State.Stunned', 'Event.Hit'] },
  },
  {
    schemaVersion: 1,
    kind: 'Curve',
    id: 'Curve.Damage',
    data: {
      interpolation: 'Constant',
      keys: [
        { level: 1, value: 1 },
        { level: 10, value: 3 },
      ],
    },
  },
]
test('DATA-03 published JSON Schema independently accepts core definitions and RFC fixture', () => {
  const registry = new DefinitionRegistry()
  for (const d of definitions) {
    assert.equal(validate(d), true, ajv.errorsText(validate.errors))
    assert.equal(registry.prepare(d).status, 'Succeeded')
  }
  const fixture = JSON.parse(
    readFileSync(new URL('./fixtures/period-includes-expiry.json', import.meta.url), 'utf8'),
  )
  for (const d of fixture.definitions) assert.equal(validate(d), true, ajv.errorsText(validate.errors))
})
test('published schema and registry agree on emitted labels, prices and effect definitions', () => {
  const spell = s.ability(
    'Press',
    s.name('전단 인쇄'),
    s.transaction(s.pay(s.cost('Sheets', 2)), s.after(s.seconds(1))),
    s.transaction(s.pay(s.cost('Ink', 1)), s.change(s.self(), 'Copies', 2)),
    s.cooldown(s.seconds(1)),
  )
  const registry = new DefinitionRegistry()
  for (const entry of s.library(spell).definitions) {
    assert.equal(validate(entry), true, ajv.errorsText(validate.errors))
    assert.equal(registry.prepare(entry).status, 'Succeeded')
  }
  const declared = s.inspect(spell).definition
  for (const invalid of [
    { displayName: '  ' },
    { costs: [{ attribute: 'Ink', amount: 1, payment: 'Bad..Key' }] },
  ]) {
    const entry = { ...declared, data: { ...declared.data, ...invalid } }
    assert.equal(validate(entry), false)
    assert.equal(new DefinitionRegistry().prepare(entry).status, 'Error')
  }
})
test('DATA-03 schema rejects malformed discriminants, unsupported fields and forbidden combinations', () => {
  const invalid = [
    { ...definitions[0], id: 'Bad..Tag' },
    { ...definitions[0], schemaVersion: 2 },
    {
      schemaVersion: 1,
      kind: 'AttributeSet',
      id: 'Bad',
      data: { attributes: [{ id: 'Damage', kind: 'Meta', base: 0 }] },
    },
    {
      schemaVersion: 1,
      kind: 'Effect',
      id: 'Bad',
      data: { durationType: 'Instant', grantedTags: [] },
    },
    {
      schemaVersion: 1,
      kind: 'Effect',
      id: 'Bad',
      data: {
        durationType: 'Infinite',
        stacking: { grouping: 'None', maxStacks: 2 },
      },
    },
    {
      schemaVersion: 1,
      kind: 'Effect',
      id: 'Bad',
      data: { durationType: 'Duration' },
    },
    {
      schemaVersion: 1,
      kind: 'Ability',
      id: 'Bad',
      data: {
        implementation: { kind: 'Ability', id: 'A', version: 1 },
        triggers: [{ kind: 'OnGranted', tag: 'Invalid' }],
      },
    },
    { schemaVersion: 1, kind: 'AbilitySet', id: 'Empty', data: {} },
    {
      schemaVersion: 1,
      kind: 'TagDictionary',
      id: 'Empty',
      data: { tags: [] },
    },
    {
      schemaVersion: 1,
      kind: 'Curve',
      id: 'Bad',
      data: { keys: [{ level: 0, value: 1 }] },
    },
    {
      schemaVersion: 1,
      kind: 'Effect',
      id: 'Bad',
      data: {
        durationType: 'Instant',
        modifiers: [
          {
            attribute: 'Health',
            operation: 'Add',
            magnitude: {
              kind: 'Scalar',
              value: 1,
              levelScale: [1],
              curve: 'Curve.Damage',
            },
          },
        ],
      },
    },
  ]
  for (const d of invalid) {
    assert.equal(validate(d), false, JSON.stringify(d))
    assert.notEqual(new DefinitionRegistry().prepare(d).status, 'Succeeded')
  }
})

test('published schema and registry agree on live modifier and period policies', () => {
  const live = {
    attribute: 'Power',
    operation: 'Add',
    capture: 'Live',
    magnitude: { kind: 'Attribute', from: 'Source', attribute: 'Power' },
  }
  const row = (data: object) => ({
    schemaVersion: 1,
    kind: 'Effect',
    id: 'Aura',
    data,
  })
  const good = row({
    durationType: 'Infinite',
    modifiers: [live],
    applicationChance: 0.5,
    followUps: [{ when: 'Removed', effect: 'Exit' }],
  })
  assert.ok(validate(good), JSON.stringify(validate.errors))
  assert.equal(new DefinitionRegistry().prepare(good).status, 'Succeeded')
  for (const bad of [
    row({ durationType: 'Instant', modifiers: [live] }),
    row({ durationType: 'Infinite', resumePeriod: 'Restart' }),
    row({
      durationType: 'Infinite',
      modifiers: [{ ...live, magnitude: { kind: 'Scalar', value: 1 } }],
    }),
  ]) {
    assert.equal(validate(bad), false)
    assert.notEqual(new DefinitionRegistry().prepare(bad).status, 'Succeeded')
  }
})

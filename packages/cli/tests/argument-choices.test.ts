import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { createRegistry, execute, operation } from '../src/index.js'
import { parseArgv, help } from '../src/argv.js'
import { completionChoices, describeCondition } from '../src/conditions.js'

function make(choices: Record<string, string[]>, exclude?: string[]) {
  return operation({
    verb: 'read',
    summary: 'Read a joint displacement',
    effect: 'read',
    permissions: ['read'],
    args: z.strictObject({
      mode: z.enum(['turn', 'slide']),
      unit: z.enum(['rad', 'deg', 'cm', 'm']).optional(),
      value: z.number().optional(),
      drive: z.string().optional(),
      measure: z.string().optional(),
    }),
    conditions: [
      {
        when: 'mode',
        is: 'turn',
        then: { choices, exclude },
        otherwise: { choices: { unit: ['m', 'cm'] } },
      },
      {
        when: 'measure',
        then: { exclude: ['unit', 'value', 'drive'] },
        otherwise: { require: ['unit'], oneOf: ['value', 'drive'] },
      },
    ],
    result: z.boolean(),
    run: () => true,
  })
}
test('conditional enum subsets preserve optional values in help, schema, completion and execution', async () => {
  const units = ['deg', 'rad']
  const op = make({ unit: units })
  units.pop()
  const registry = createRegistry({ kind: 'travel', summary: 'Local movement', operations: [op] })
  const exported = z.fromJSONSchema(z.toJSONSchema(op.args, { io: 'input' }))
  for (const mode of ['turn', 'slide'])
    for (const unit of ['deg', 'rad', 'm', 'cm', undefined])
      for (const key of ['value', 'drive', 'measure']) {
        const row = { mode, ...(unit && { unit }), [key]: key === 'value' ? 0 : 'source' }
        const valid =
          key === 'measure'
            ? unit === undefined
            : !!unit && (mode === 'turn' ? ['deg', 'rad'] : ['m', 'cm']).includes(unit)
        assert.equal(op.args.safeParse(row).success, valid, JSON.stringify(row))
        assert.equal(exported.safeParse(row).success, valid, JSON.stringify(row))
      }
  const rule = help(registry, ['read', 'travel']).commands[0].conditions![0]
  assert.deepEqual(rule.then?.choices?.unit, ['deg', 'rad'])
  assert.match(describeCondition(rule), /--unit.*deg.*rad/)
  const request = parseArgv(
    ['read', 'travel', '--mode', 'turn', '--unit', 'cm', '--value', '0'],
    registry,
    'choice',
  ).command
  const response = await execute(
    request,
    { project: '.', permissions: ['read'], read: async () => assert.fail('unexpected read') },
    registry,
  )
  assert.ok(!response.ok)
  assert.equal(response.error.code, 'input.conflict')
  assert.deepEqual(response.error.path, ['arguments', 'unit'])
  const options = (given: Record<string, string>) =>
    completionChoices(op.args, op.conditions, new Map(Object.entries(given)))
  assert.equal(options({ mode: 'turn' })('unit', 'cm'), false)
  assert.equal(options({ mode: 'turn' })('unit', 'deg'), true)
  assert.equal(options({ unit: 'rad' })('mode', 'slide'), false)
  assert.equal(options({ unit: 'rad' })('mode', 'turn'), true)
  assert.equal(options({ measure: '-' })('unit'), false)
  assert.equal(options({ measure: '-' })('mode', 'turn'), true)
  assert.equal(options({ unit: 'm', mode: 'turn' })('drive'), false)
})
test('choice lists are nonempty unique subsets of another declared string enum', () => {
  for (const terms of [
    {},
    { absent: ['m'] },
    { drive: ['m'] },
    { mode: ['turn'] },
    { unit: ['m', 'm'] },
    { unit: [] },
    { unit: ['s'] },
  ]) {
    assert.throws(() => make(terms as Record<string, string[]>))
  }
  assert.throws(() => make({ unit: ['rad'] }, ['unit']))
})

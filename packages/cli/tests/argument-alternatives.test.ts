import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { createRegistry, execute, operation } from '../src/index.js'
import { parseArgv, help } from '../src/argv.js'
import { completionChoices, describeCondition } from '../src/conditions.js'
function make(keys: string[], extra: string[] = ['units']) {
  return operation({
    verb: 'read',
    summary: 'Read a number with its unit',
    effect: 'read',
    permissions: ['read'],
    args: z.strictObject({
      source: z.enum(['live', 'recorded']),
      units: z.string().optional(),
      value: z.number().optional(),
      expression: z.string().optional(),
      sensor: z.boolean().optional(),
    }),
    conditions: [
      {
        when: 'source',
        is: 'live',
        then: { exclude: ['units', 'value', 'expression', 'sensor'] },
        otherwise: { require: extra, oneOf: keys },
      },
    ],
    result: z.boolean(),
    run: () => true,
  })
}
test('conditional alternatives preserve exactly one explicit value, including zero and false', async () => {
  const choices = ['value', 'expression', 'sensor']
  const op = make(choices)
  const registry = createRegistry({ kind: 'sampling', summary: 'Samples', operations: [op] })
  choices.pop()
  const exported = z.fromJSONSchema(z.toJSONSchema(op.args, { io: 'input' }))
  for (const source of ['live', 'recorded'])
    for (const unit of [false, true])
      for (let mask = 0; mask < 8; mask++) {
        const row = {
          source,
          ...(unit && { units: 'm' }),
          ...(mask & 1 && { value: 0 }),
          ...(mask & 2 && { expression: 'path' }),
          ...(mask & 4 && { sensor: false }),
        }
        const expected = source === 'live' ? !unit && !mask : unit && [1, 2, 4].includes(mask)
        assert.equal(op.args.safeParse(row).success, expected, JSON.stringify(row))
        assert.equal(exported.safeParse(row).success, expected, JSON.stringify(row))
      }
  const condition = help(registry, ['read', 'sampling']).commands[0].conditions![0]
  assert.deepEqual(condition.otherwise?.oneOf, ['value', 'expression', 'sensor'])
  assert.match(describeCondition(condition), /exactly one of --value, --expression, --sensor/)
  const base = ['read', 'sampling', '--source', 'recorded', '--units', 'm']
  for (const [args, code, key] of [
    [[], 'input.required', 'value'],
    [['--value', '0', '--expression', 'a.json'], 'input.conflict', 'expression'],
  ] as const) {
    const req = parseArgv([...base, ...args], registry, 'a').command
    const r = await execute(
      req,
      { project: '.', permissions: ['read'], read: async () => assert.fail('read') },
      registry,
    )
    assert.ok(!r.ok)
    assert.equal(r.error.code, code)
    assert.deepEqual(r.error.path, ['arguments', key])
  }
  const allowed = completionChoices(op.args, op.conditions, new Map([['expression', 'x']]))
  assert.equal(allowed('source', 'live'), false)
  assert.equal(allowed('source', 'recorded'), true)
  assert.equal(allowed('value'), false)
  assert.equal(allowed('sensor'), false)
  assert.equal(allowed('units'), true)
})
test('oneOf cannot be empty, singular, repeated, unknown, self-referential or overlap other conditions in one branch', () => {
  for (const names of [
    [],
    ['value'],
    ['value', 'value'],
    ['value', 'bad'],
    ['source', 'value'],
    ['units', 'sensor'],
  ])
    assert.throws(() => make(names))
})

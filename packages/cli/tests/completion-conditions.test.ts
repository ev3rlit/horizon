import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { createRegistry, execute, operation } from '../src/index.js'
import { completionChoices } from '../src/conditions.js'
import { parseArgv } from '../src/argv.js'
import { processRun } from './process.js'

const registry = createRegistry()
async function choices(...words: string[]) {
  const command = parseArgv(['complete', '--', ...words], registry, 'completion').command
  const result = await execute(
    command,
    {
      project: '.',
      permissions: ['read'],
      read: async () => assert.fail('read'),
      stdin: async () => assert.fail('stdin'),
    },
    registry,
  )
  assert.ok(result.ok, JSON.stringify(result))
  return z.array(z.string()).parse(result.value)
}

test('incomplete lines can still be satisfied in either order, while incompatible flags disappear', async () => {
  const component = ['create', 'component', 'stride']
  assert.deepEqual(await choices(...component, '--max', '1', '--m'), ['--min'])
  assert.deepEqual(await choices(...component, '--max', '1', '--ex'), [])
  assert.deepEqual(await choices(...component, '--expression', '-', '--i'), [])
  assert.deepEqual(await choices(...component, '--expression', '-', '--m'), [])
  const record = ['create', 'recording']
  assert.deepEqual(await choices(...record, '--window=500ms', '--f'), [
    '--file',
    '--format',
    '--frequency',
  ])
  assert.deepEqual(await choices(...record, '--window', '500ms', '--ste'), [])
  assert.deepEqual(await choices(...record, '--step', '1s', '--win'), [])
  assert.deepEqual(await choices(...record, '--step', '1s', '--fre'), [])
  for (const kind of ['clip', 'blend-tree']) {
    assert.deepEqual(await choices('connect', kind, '--channel', 'heel', '--tar'), [])
    assert.deepEqual(await choices('connect', kind, '--channel', 'heel', '--sam'), [])
    assert.deepEqual(await choices('connect', kind, '--sample', '--tar'), ['--targets'])
    assert.deepEqual(await choices('connect', kind, '--sample', '--ch'), [])
  }
})

test('choice values, named and positional arguments apply the same registered conditions', async () => {
  const measure = ['compose', 'measure']
  assert.deepEqual(await choices(...measure, 'convert', '--w'), ['--workspace'])
  assert.deepEqual(await choices(...measure, 'convert', '--op'), [])
  assert.deepEqual(await choices(...measure, '--op=sum', '--to'), [])
  assert.deepEqual(await choices(...measure, '--with', '-', ''), [
    'difference',
    'per',
    'remap',
    'sum',
    'times',
  ])
  assert.deepEqual(await choices(...measure, '--to', 'm', ''), ['convert'])
  assert.deepEqual(await choices(...measure, '--to', 'm', '--op', ''), ['convert'])
  assert.deepEqual(await choices(...measure, '--op', 'sum', ''), [])
  const meter = ['query', 'meter']
  assert.deepEqual(await choices(...meter, '--sample-rate', '48000', '--encoding', ''), ['f32le'])
  assert.deepEqual(await choices(...meter, '--encoding=document', '--sam'), [])
  assert.deepEqual(await choices(...meter, '--encoding=f32le', '--sam'), ['--sample-rate'])
  const viaCli = processRun(['complete', '--', ...meter, '--channels', '1', '--encoding', ''])
  assert.equal(viaCli.status, 0, viaCli.stderr)
  assert.equal(viaCli.stdout, 'f32le\n')
})

test('one stdin may be used by a second operand and format suggestions respect emitted commands', async () => {
  const connect = ['connect', 'blend-tree']
  assert.deepEqual(await choices(...connect, '--driver', '-', '--std'), [])
  assert.deepEqual(await choices(...connect, '--driver', '-', '--fi'), ['--file'])
  assert.deepEqual(await choices(...connect, '--driver', '-', '--input-'), [])
  assert.deepEqual(await choices(...connect, '--driver', 'speed.json', '--std'), ['--stdin'])
  assert.deepEqual(await choices(...connect, '-f', 'tree.yaml', '--input-'), [])
  assert.deepEqual(await choices(...connect, '-f', '-', '--input-'), ['--input-format'])
  assert.deepEqual(await choices('watch', 'events', '--emit-command', '--format', 'n'), [])
  assert.deepEqual(await choices('watch', 'events', '--format', 'ndjson', '--emit-'), [])
})

test('extension branches follow presence, required flags, and CLI booleans without dispatch', async () => {
  const remove = registry.register({
    kind: 'filterbank',
    summary: 'Audio unit',
    operations: [
      operation({
        verb: 'mix',
        summary: 'Mix',
        effect: 'read',
        permissions: ['read'],
        args: z.strictObject({
          mode: z.enum(['low', 'high']),
          boost: z.boolean().optional(),
          trim: z.boolean().optional(),
          offset: z.number().optional(),
        }),
        conditions: [
          { when: 'mode', is: 'low', then: { exclude: ['boost'] }, otherwise: { exclude: ['trim'] } },
          { when: 'boost', is: true, then: { require: ['offset'] }, otherwise: { exclude: ['offset'] } },
        ],
        result: z.never(),
        run() {
          assert.fail('must not run')
        },
      }),
    ],
  })
  try {
    assert.deepEqual(await choices('mix', 'filterbank', '--offset', '-2', '--mode', ''), ['high'])
    assert.deepEqual(await choices('mix', 'filterbank', '--trim', '--off'), [])
    assert.deepEqual(await choices('mix', 'filterbank', '--trim', '--mode', ''), ['low'])
  } finally {
    remove()
  }
})

test('project every built-in option condition against all partial flag and enum assignments', (t) => {
  type Values = Record<string, unknown>
  let commands = 0,
    prefixes = 0
  for (const { kind, operations } of registry.list())
    for (const op of operations) {
      if (!op.conditions) continue
      const keys = new Set(
        op.conditions.flatMap((rule) => [
          rule.when,
          ...[rule.then, rule.otherwise].flatMap((terms) => [
            ...(terms?.require ?? []),
            ...(terms?.exclude ?? []),
            ...(terms?.oneOf ?? []),
            ...Object.keys(terms?.choices ?? {}),
          ]),
        ]),
      )
      const base: Values = {}
      const fields: Record<string, unknown[]> = {}
      // Presence rules need one valid representative per free input.
      // For value conditions exercise the complete public enumeration.
      for (const [key, field] of Object.entries<z.ZodType>(op.args.shape)) {
        if (!keys.has(key) && field.safeParse(undefined).success) continue
        const schema = z.toJSONSchema(field, { io: 'input' })
        const samples = schema.enum ??
          schema.examples?.slice(0, 1) ?? [
            schema.type === 'boolean'
              ? true
              : schema.type === 'integer' || schema.type === 'number'
                ? 1
                : 'example',
          ]
        for (const value of samples)
          assert.ok(field.safeParse(value).success, [op.verb, kind, key].join(' '))
        if (keys.has(key)) fields[key] = samples
        else base[key] = samples[0]
      }
      let assignments: Values[] = [{}]
      for (const [key, values] of Object.entries(fields))
        assignments = assignments.flatMap((entry) => [
          entry,
          ...values.map((value) => ({ ...entry, [key]: value })),
        ])
      commands++
      prefixes += assignments.length
      const accepted = assignments.filter((a) => op.args.safeParse({ ...base, ...a }).success)
      assert.ok(accepted.length > 0 && accepted.length < assignments.length, kind)
      for (const partial of assignments) {
        const known = Object.entries(partial)
        const continuations = accepted.filter((row) => known.every(([key, value]) => row[key] === value))
        const allowed = completionChoices(
          op.args,
          op.conditions,
          new Map(known.map(([k, v]) => [k, String(v)])),
        )
        for (const [key, values] of Object.entries(fields)) {
          if (Object.hasOwn(partial, key)) continue
          const message = JSON.stringify({ kind, partial, key })
          assert.equal(
            allowed(key),
            continuations.some((row) => Object.hasOwn(row, key)),
            message,
          )
          if (values.length > 1)
            for (const value of values)
              assert.equal(
                allowed(key, String(value)),
                continuations.some((row) => row[key] === value),
                message,
              )
        }
      }
    }
  t.diagnostic(commands + ' commands and ' + prefixes + ' partial assignments')
})

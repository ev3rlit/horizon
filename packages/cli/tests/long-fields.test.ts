import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import {
  component,
  compileGame,
  entity,
  game,
  ref,
  type ValueType,
} from '../../../src/engine/composition/index.js'
import { createRegistry, execute, operationSchema } from '../src/index.js'
import { parseArgv } from '../src/cli.js'
import { commandSchema } from '../src/protocol.js'
import { invokeFragment } from './fragments.js'

const owner = 'Miner' + 'A'.repeat(59)
const column = 'Health' + 'B'.repeat(58)
const path = ['current', 'source', 'reading'].map((id) => id.padEnd(64, 'X'))
const id = [owner, column, ...path].join('.')
const type = path.reduceRight<ValueType>(
  (field, key) => ({ type: 'struct', fields: { [key]: field } }),
  { type: 'integer', default: 42 },
)
const model = game(entity(owner, component(column, type)))
const command = {
  protocolVersion: '1',
  requestId: 'fields',
  verb: 'inspect',
  resource: { kind: 'component', id },
  arguments: { file: 'mine.json' },
  context: { mode: 'headless', project: '.' },
}
const registry = createRegistry()
test('a qualified path beyond 256 characters remains readable in argv, SDK, completions and command schemas', async () => {
  assert.equal(id.length, 324)
  const run = compileGame(model).create()
  try {
    assert.equal(run.value(ref(owner, column, ...path)), 42)
  } finally {
    run.dispose()
  }
  const args = ['inspect', 'component', id, '-f', 'mine.json']
  assert.deepEqual(parseArgv(args, registry, 'fields').command, command)
  const result = await execute(
    command,
    {
      project: '.',
      permissions: ['read', 'execute', 'filesystem'],
      read: async () => JSON.stringify(model),
    },
    registry,
  )
  assert.ok(result.ok, JSON.stringify(result))
  assert.equal((result.value as { fields: { value: number }[] }).fields[0].value, 42)
  const completion = await invokeFragment(
    ['complete', '--', 'inspect', 'component', '-f', 'mine.json', id.slice(0, -1)],
    { 'mine.json': model },
  )
  assert.ok(completion.ok)
  assert.deepEqual(completion.value, [id])
  const shape = z.fromJSONSchema(operationSchema(registry, 'inspect', 'component'))
  assert.ok(shape.safeParse(command).success)
  for (const wrong of [id + '.', id + '.bad$token', 'X'.repeat(257), Array(35).fill(owner).join('.')])
    assert.equal(
      shape.safeParse({ ...command, resource: { kind: 'component', id: wrong } }).success,
      false,
    )
})

test('qualified paths do not relax request IDs, file revisions, unrelated names or field tokens', () => {
  assert.ok(!commandSchema.safeParse({ ...command, requestId: id }).success)
  assert.ok(
    !commandSchema.safeParse({ ...command, context: { ...command.context, expectedRevision: id } })
      .success,
  )
  for (const wrong of [
    'X'.repeat(257),
    id + '.',
    id + 'X',
    id + '\n',
    Array(35).fill(owner).join('.'),
  ]) {
    assert.ok(
      !commandSchema.safeParse({ ...command, resource: { ...command.resource, id: wrong } }).success,
    )
  }
})

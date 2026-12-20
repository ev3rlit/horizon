import assert from 'node:assert/strict'
import test from 'node:test'
import { entity, game } from '../../../src/engine/composition/index.js'
import { createRegistry, execute, type Environment } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { preflight } from '../src/service.js'

const registry = createRegistry()
const command = (argv: string[]) => parseArgv(argv, registry, 'author').command
const fresh = ['create', 'entity', 'Character']
const empty = ['create', 'game']

test('empty game and entity creation require only read permission and never open an input', async () => {
  const host: Environment = {
    project: '.',
    permissions: ['read'],
    async read() {
      assert.fail('unexpected read')
    },
  }
  for (const [argv, wanted] of [
    [fresh, entity('Character')],
    [empty, game()],
  ] as const) {
    const op = command(argv)
    assert.deepEqual((await preflight(op, host, registry)).permissions, ['read'])
    const result = await execute(op, host, registry)
    assert.equal(result.ok, true)
    assert.deepEqual(result.value, wanted)
    const denied = await execute(op, { ...host, permissions: [] }, registry)
    assert.equal(denied.ok, false)
    assert.equal(denied.error.context.permission, 'read')
  }
})

test('entity and game file, stdin and package selectors require filesystem before a document is read', async () => {
  const calls: string[] = []
  const host: Environment = {
    project: '.',
    permissions: ['read'],
    async read(path) {
      calls.push(path)
      return '{}'
    },
    async stdin() {
      calls.push('-')
      return '{}'
    },
  }
  for (const base of [[...fresh, '--with', 'traveller'], empty]) {
    for (const flags of [['-f', 'member.json'], ['--stdin'], ['--plugins', 'pins.json']]) {
      const op = command([...base, ...flags])
      const denied = await execute(op, host, registry)
      assert.equal(denied.ok, false)
      assert.equal(denied.error.code, 'permission.denied')
      assert.equal(denied.error.context.permission, 'filesystem')
      assert.deepEqual(
        (await preflight(op, { ...host, permissions: ['read', 'filesystem'] }, registry)).permissions,
        ['read', 'filesystem'],
      )
    }
  }
  assert.deepEqual(calls, [])
})

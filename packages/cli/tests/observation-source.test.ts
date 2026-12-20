import assert from 'node:assert/strict'
import test from 'node:test'
import { ref, below } from '../../../src/engine/composition/index.js'
import { createRegistry, execute } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { parseArgv } from '../src/argv.js'
import { project } from './sessions.js'

test('static formula and predicate explanations use only read permissions in source and saved contexts', async (t) => {
  const { call, dir, session, create, content } = await project(t)
  const meta = call(create).value
  const before = await content()
  const registry = createRegistry()
  for (const [kind, data] of [
    ['formula', ref('speed')],
    ['predicate', below(ref('speed'), 4)],
  ] as const) {
    for (const flags of [session, ['-f', 'game.yaml']]) {
      let reads = 0,
        consumed = 0
      const host = localEnvironment(dir, {
        permissions: ['read', 'filesystem'],
        stdin: async () => {
          consumed++
          return JSON.stringify(data)
        },
      })
      const run = (verb: string) =>
        execute(
          parseArgv([verb, kind, 'Scout', ...flags, '--expression', '-'], registry, 'read', dir).command,
          {
            ...host,
            read(file) {
              reads++
              return host.read(file)
            },
          },
          registry,
        )
      const no = await run('query')
      assert.ok(!no.ok)
      assert.equal(no.error.code, 'permission.denied')
      assert.equal(reads + consumed, 0)
      const yes = await run('explain')
      assert.ok(yes.ok, JSON.stringify(yes))
      assert.equal(reads, 1)
      assert.equal(consumed, 1)
      const value = yes.value as { session?: { revision: string }; reads: string[] }
      assert.deepEqual(value.reads, ['Scout.speed'])
      assert.equal(value.session?.revision, flags === session ? meta.revision : undefined)
      assert.ok(!Object.hasOwn(value, 'time'))
      assert.ok(!Object.hasOwn(value, 'value'))
    }
  }
  assert.equal(await content(), before)
})

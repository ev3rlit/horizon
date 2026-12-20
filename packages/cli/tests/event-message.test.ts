import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from 'yaml'
import { z } from 'zod'
import { compileGame, eventBatchSchema, targeted } from '../../../src/engine/composition/index.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'

const freight = parse(readFileSync(root + 'packages/cli/examples/cargo.game.yaml', 'utf8'))
const load = { crates: 3, kg: 2.5 }
const direct = structuredClone(freight)
for (const rule of direct.systems[0].rules) rule.trigger = targeted(rule.trigger)
const describe = ['describe', 'event']
const emit = ['--emit', 'message-schema']
const east = ['--entity', 'East']

test('complete untimed message schema agrees with the engine for scalar defaults, addressed and broadcast records', () => {
  for (const game of [freight, direct]) {
    const plan = compileGame(game)
    for (const event of ['receive', 'adjust']) {
      const result = processRun(
        [...describe, event, '--stdin', ...emit, '--pass-through'],
        JSON.stringify(game),
      )
      assert.equal(result.status, 0, result.stderr)
      const schema = JSON.parse(result.stdout)
      assert.deepEqual(schema.properties.entity.enum, ['West', 'East'])
      assert.equal(schema.properties.event.const, event)
      assert.equal(schema.required.includes('entity'), plan.requiresTarget(event))
      assert.equal(schema.required.includes('value'), event === 'receive')
      const validator = z.fromJSONSchema(schema)
      for (const entity of [undefined, 'West', 'East', 'Missing', '', null])
        for (const value of [
          undefined,
          1,
          0,
          -1,
          null,
          load,
          { kg: 2.5 },
          { ...load, crates: 0 },
          { ...load, crates: 1.5 },
          { ...load, kg: 41 },
          { ...load, extra: 0 },
        ]) {
          const item = {
            event,
            ...(entity !== undefined && { entity }),
            ...(value !== undefined && { value }),
          }
          const parsed = eventBatchSchema.shape.items.element.safeParse(item)
          const expected = parsed.success && plan.withInputs({ inputs: [{ at: 0, ...parsed.data }] }).ok
          assert.equal(validator.safeParse(item).success, expected, JSON.stringify(item))
        }
      const good = { event, entity: 'East', value: event === 'receive' ? load : 1 }
      for (const diff of [
        { event: event === 'receive' ? 'adjust' : 'receive' },
        { at: 0 },
        { other: true },
      ]) {
        assert.equal(validator.safeParse({ ...good, ...diff }).success, false)
      }
    }
  }
})

test('a single recipient schema excludes broadcast and duplicate handlers, preserving the saved session', async (t) => {
  const { call, session, content } = await project(t)
  const game = structuredClone(freight)
  game.systems[0].rules.push({ ...game.systems[0].rules[0], id: 'duplicate' })
  const plan = compileGame(game)
  assert.equal(plan.accepts('receive'), true)
  call(['create', 'session', 'summit', '--stdin'], 0, JSON.stringify(game))
  const before = await content()
  const args = [...describe, 'receive', ...session, ...emit]
  assert.deepEqual(call(args).value.properties.entity.enum, ['West', 'East'])
  const schema = call([...args, ...east]).value
  const accept = z.fromJSONSchema(schema)
  assert.deepEqual(schema.properties.entity.enum, ['East'])
  for (const entity of [undefined, 'West', 'East']) {
    const item = { event: 'receive', ...(entity && { entity }), value: load }
    assert.equal(accept.safeParse(item).success, entity === 'East')
  }
  assert.equal(await content(), before)
  assert.equal(
    processRun(['complete', '--', ...describe, 'receive', '--emit', 'm']).stdout,
    'message-schema\n',
  )
  assert.deepEqual(
    cli(['get', 'schema', 'event-message']).value,
    z.toJSONSchema(eventBatchSchema.shape.items.element, { io: 'input' }),
  )
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { copyFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  compileGame,
  component,
  entity,
  game,
  ref,
  store,
  changes,
} from '../../../src/engine/composition/index.js'
import { opening } from './model-session.js'
import { pin } from './sessions.js'
import { root } from './process.js'

const inspect = ['inspect', 'component']
const check = ['-f', 'game.yaml']
const encounter = root + 'docs/features/entity-modeling-language/examples/character/encounter.model.yaml'
const hit = { at: 1, event: 'hit', entity: 'Rowan', value: { amount: 20 } }
test('inspect a resolved field and a full component with its initial value, provenance and exact playback tick', async (t) => {
  const { run, dir, call } = await opening(t)
  await copyFile(encounter, join(dir, 'game.yaml'))
  const source = await readFile(join(dir, 'game.yaml'), 'utf8')
  const ir = (await run(['compile', 'game', ...check])).value
  const plan = compileGame(ir)
  const address = 'Rowan.Health.current'
  const playback = [...check, '--replay', '-', '--tick', '1000000', '--trace']
  const whole = (await run([...inspect, 'Rowan.Health', ...playback], 0, [hit])).value
  const one = (await run([...inspect, address, ...playback], 0, [hit])).value
  assert.equal(one.id, address)
  assert.equal(one.tick, 1000000)
  assert.equal(one.time, 1)
  assert.deepEqual(one.fields, [
    { ...plan.fields('Rowan').find((f) => f.ref.path?.[0] === 'current'), value: 100 },
  ])
  assert.equal(one.fields[0].initial, 120)
  assert.deepEqual(one.fields[0].definition, ['types', 'Health', 'fields', 'current'])
  assert.deepEqual(
    one.outputs.map((e: { name: string }) => e.name),
    ['Damaged'],
  )
  assert.equal(whole.fields.length, 4)
  assert.deepEqual(
    whole.fields.find((f: { value: number }) => f.value === 100),
    one.fields[0],
  )
  assert.equal(
    whole.fields.find((f: { schema: { computed?: unknown } }) => f.schema.computed).value,
    100 / 150,
  )
  const raw = call([...inspect, address, ...check, '--read-only']).value
  assert.equal(raw.fields[0].value, 120)
  assert.equal(raw.tick, 0)
  assert.equal(await readFile(join(dir, 'game.yaml'), 'utf8'), source)
})

test('inspect reads each stored field once from sessions and snapshots, including absent, null and false', async (t) => {
  const { run, session, content } = await opening(t)
  const Stock = component('Stock', {
    type: 'struct',
    fields: {
      info: {
        type: 'struct',
        fields: {
          active: { type: 'boolean', default: false },
          note: { type: 'string', optional: true, nullable: true },
        },
      },
    },
  })
  const model = game(entity('Sword', Stock, component('Rare', { type: 'tag' })))
  const first = (await run(['create', 'session', 'summit', '--stdin'], 0, model)).value
  const read = ['Sword.Stock.info.note', ...session]
  const before = (await run([...inspect, ...read])).value
  assert.equal(Object.hasOwn(before.fields[0], 'value'), false)
  const active = 'Sword.Stock.info.active'
  assert.equal((await run([...inspect, active, ...session])).value.fields[0].value, false)
  const tag = (await run([...inspect, 'Sword.Rare', ...session])).value
  assert.equal(tag.spec.schema.type, 'tag')
  assert.deepEqual(tag.fields, [])
  const updated = (
    await run(
      ['apply', 'changes', ...session, '--stdin', ...pin(first.revision)],
      0,
      changes(
        store(ref('Sword', 'Stock', 'info', 'note'), null),
        store(ref('Sword', 'Stock', 'info', 'active'), true),
      ),
    )
  ).value
  const after = await content()
  const now = (await run([...inspect, ...read])).value
  assert.equal(now.session.revision, updated.revision)
  assert.equal(now.fields[0].value, null)
  assert.equal(Object.hasOwn(now.fields[0], 'initial'), false)
  const snap = (await run([...inspect, active, '--stdin'], 0, JSON.parse(after).checkpoint)).value
  assert.equal(snap.fields[0].value, true)
  assert.equal(snap.fields[0].initial, false)
  assert.deepEqual(snap.fields, (await run([...inspect, active, ...session])).value.fields)
  assert.equal((await run([...inspect, ...read, '--at', '1s'], 1)).error.code, 'context.session')
  assert.equal(await content(), after)
})

test('check a field before dispatch on both fresh and restored simulations and complete only valid targets', async (t) => {
  const { run, dir } = await opening(t)
  await copyFile(encounter, join(dir, 'game.yaml'))
  const invalid = [{ ...hit, at: 0.5, value: { amount: 120 } }, hit]
  const snap = (await run(['create', 'snapshot', ...check, '--replay', '-', '--tick', '0'], 0, invalid))
    .value
  for (const [args, body] of [
    [['--stdin'], snap],
    [[...check, '--replay', '-'], invalid],
  ] as const) {
    const bad = await run([...inspect, 'Rowan.Health.curent', ...args, '--at', '1s'], 1, body)
    assert.equal(bad.error.code, 'component.missing')
    assert.equal(bad.observed, undefined)
    const interrupted = await run([...inspect, 'Rowan.Health.current', ...args, '--at', '1s'], 1, body)
    assert.equal(interrupted.error.code, 'target.depleted')
    assert.equal(interrupted.observed.fields[0].value, 0)
  }
  const complete = async (verb: string, prefix: string) =>
    (await run(['complete', '--', verb, 'component', ...check, prefix])).value
  assert.deepEqual(await complete('inspect', 'Rowan.Health.c'), ['Rowan.Health.current'])
  assert.deepEqual(await complete('explain', 'Rowan.Health.c'), ['Rowan.Health.current'])
  assert.deepEqual(await complete('export', 'Rowan.Health.c'), [])
})

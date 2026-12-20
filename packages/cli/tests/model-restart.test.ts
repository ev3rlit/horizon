import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { copyFile, readFile, writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import {
  changes,
  component,
  despawn,
  entity,
  game,
  ref,
  spawn,
} from '../../../src/engine/composition/index.js'
import { persistence } from '../../../src/engine/persistence/index.js'
import { runCli } from '../src/cli.js'
import { createRegistry } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { root } from './process.js'
import { pin, project } from './sessions.js'

const registry = createRegistry()
async function opening(t: TestContext) {
  const p = await project(t)
  async function run(args: string[], status = 0, body?: unknown) {
    const r = await runCli([...args, ...p.flags, '--json'], registry, 'restart', () =>
      localEnvironment(p.dir, { stdin: async () => JSON.stringify(body) }),
    )
    assert.equal(r.code, status, r.stdout || r.stderr)
    assert.equal(r.stderr, '')
    return JSON.parse(r.stdout)
  }
  return { ...p, run }
}
const restart = ['restart', 'session', 'summit']
const inspect = ['inspect', 'session', 'summit']
const create = ['create', 'session', 'summit', '-f', 'game.yaml']

test('restart uses the original model, a fresh game uses the edit and a portable save restores the hit', async (t) => {
  const { dir, session, run, content, call } = await opening(t)
  const original = await readFile(
    root + 'docs/features/entity-modeling-language/examples/character/encounter.game.json',
    'utf8',
  )
  const file = join(dir, 'game.yaml')
  await writeFile(file, original)
  const check = (status: { state: { values: Record<string, number> } }, rowan: number) => {
    const v = status.state.values
    assert.deepEqual(
      ['Rowan', 'Mira', 'Gate'].map((name) => v[name + '.Health.current']),
      [rowan, 150, 100],
    )
    assert.equal(v['Rowan.Health.ratio'], rowan / 150)
    assert.equal(v['Stone.Mass'], 10)
  }
  const start = (await run(create)).value
  check(start, 120)
  const fired = (
    await run([
      'send',
      'event',
      'hit',
      ...session,
      '--entity',
      'Rowan',
      '--value',
      '{"amount":20}',
      ...pin(start.revision),
    ])
  ).value
  check(fired, 100)
  const saved = (
    await run(['create', 'save', 'battle', ...session, '--stdin'], 0, persistence('encounter', 1))
  ).value
  const patch = { target: ref('Rowan', 'Health', 'current'), value: 110 }
  const edited = (await run(['edit', 'game', '-f', 'game.yaml', '--with', '-'], 0, patch)).value
  assert.equal(await readFile(file, 'utf8'), original)
  const updated = JSON.stringify(edited)
  await writeFile(file, updated)
  check((await run(inspect)).value, 100)
  const bytes = await content()
  const preview = (await run([...restart, '--dry-run', '--read-only'])).value
  check(preview, 120)
  assert.equal(preview.applied, false)
  assert.equal((await run(restart, 1)).error.code, 'revision.required')
  assert.equal((await run([...restart, ...pin(start.revision)], 1)).error.code, 'revision.conflict')
  assert.equal(await content(), bytes)
  const again = call([...restart, ...pin(fired.revision)]).value
  assert.deepEqual(again, { ...preview, applied: true })
  assert.equal(again.generation, fired.generation + 1)
  assert.equal(again.tick, 0)
  const events = (await run(['watch', 'events', ...session, '--after', String(fired.latest)])).value
    .events
  assert.deepEqual(
    events.map((e: { event: string }) => e.event),
    ['session.restarted'],
  )
  const latest = (await run(['create', 'session', 'current', '-f', 'game.yaml'])).value
  check(latest, 110)
  const restored = (await run(['import', 'session', 'saved', '--stdin'], 0, saved)).value
  check(restored, 100)
  check((await run(['inspect', 'session', 'current'])).value, 110)
  check((await run(inspect)).value, 120)
  assert.equal(await readFile(file, 'utf8'), updated)
})

test('restart discards structural state and replays only the original seed and scheduled inputs from zero', async (t) => {
  const { run, dir, create: expedition, content, session } = await opening(t)
  const start = (await run([...expedition, '--seed', '73'])).value
  const first = JSON.parse(await content()).checkpoint
  assert.equal(JSON.parse(await content()).start, undefined)
  const batch = changes(spawn(entity('Wanderer', component('fuel', 2))))
  const applied = (
    await run(['apply', 'changes', ...session, '--stdin', ...pin(start.revision)], 0, batch)
  ).value
  assert.equal(applied.state.values['Wanderer.fuel'], 2)
  assert.deepEqual(JSON.parse(await content()).start, {
    game: first.game,
    inputs: first.inputs,
    seed: first.seed,
  })
  const removed = (
    await run(
      ['apply', 'changes', ...session, '--stdin', ...pin(applied.revision)],
      0,
      changes(despawn('Wanderer')),
    )
  ).value
  assert.equal(JSON.parse(await content()).start, undefined)
  const again = (
    await run(['apply', 'changes', ...session, '--stdin', ...pin(removed.revision)], 0, batch)
  ).value
  await unlink(join(dir, 'game.yaml'))
  await unlink(join(dir, 'inputs.json'))
  const fresh = (await run([...restart, ...pin(again.revision)])).value
  assert.equal(fresh.tick, 0)
  assert.equal(fresh.state.values['Wanderer.fuel'], undefined)
  assert.equal(fresh.structureRevision, 1)
  const played = (await run(['step', 'session', 'summit', '--at', '5s', ...pin(fresh.revision)])).value
  assert.deepEqual(played.state, start.state)
  assert.deepEqual(JSON.parse(await content()).checkpoint, first)
  assert.equal(JSON.parse(await content()).start, undefined)
})

test('rollback of compatible state does not replace the original seed or replay for subsequent restarts', async (t) => {
  const { run, dir, content } = await opening(t)
  const model = game(entity('Stone', component('Mass', 10)))
  await writeFile(join(dir, 'game.yaml'), JSON.stringify(model))
  const first = (await run([...create, '--seed', '19'])).value
  const saved = JSON.parse(await content()).checkpoint
  const other = (await run(['create', 'snapshot', '-f', 'game.yaml', '--seed', '77', '--at', '3s']))
    .value
  const restored = (
    await run(['rollback', 'session', 'summit', '--stdin', ...pin(first.revision)], 0, other)
  ).value
  assert.equal(restored.tick, 3000000)
  assert.equal(JSON.parse(await content()).checkpoint.seed, 77)
  await run([...restart, ...pin(restored.revision)])
  assert.deepEqual(JSON.parse(await content()).checkpoint, saved)
})

test('restart keeps domain bindings, without replaying delivered actions or presentation', async (t) => {
  const { run, dir, session } = await opening(t)
  await copyFile(root + 'packages/cli/examples/beacon.domain.yaml', join(dir, 'game.yaml'))
  const action = ['run', 'action', 'touch', ...session]
  const start = (await run(create)).value
  const actions = (await run(['get', 'actions', ...session])).value
  const fired = (await run([...action, ...pin(start.revision)])).value
  assert.equal(fired.state.values['Beacon.glow'], 0.25)
  assert.equal(fired.receipt.presentation.length, 2)
  await unlink(join(dir, 'game.yaml'))
  const fresh = (await run([...restart, ...pin(fired.revision)])).value
  assert.deepEqual(fresh.state, start.state)
  assert.deepEqual((await run(['get', 'actions', ...session])).value, actions)
  const events = (await run(['watch', 'events', ...session, '--after', String(fired.latest)])).value
    .events
  assert.deepEqual(
    events.map((e: { event: string }) => e.event),
    ['session.restarted'],
  )
  const again = (await run([...action, ...pin(fresh.revision)])).value
  assert.deepEqual(again.receipt, fired.receipt)
  assert.deepEqual(again.state, fired.state)
})

test('restart reuses the linked scenario clock and input data with no project files', async (t) => {
  const { run, dir, content } = await opening(t)
  await copyFile(root + 'works/expedition.scenario.yaml', join(dir, 'game.yaml'))
  await copyFile(root + 'works/data/catalog.json', join(dir, 'data.json'))
  const start = (await run([...create, '--data', 'data.json'])).value
  const first = JSON.parse(await content()).checkpoint
  const step = ['step', 'session', 'summit', '--at', '5.5s']
  const later = (await run([...step, ...pin(start.revision)])).value
  assert.ok(later.worldTime)
  assert.notEqual(later.worldTime, start.worldTime)
  await unlink(join(dir, 'game.yaml'))
  await unlink(join(dir, 'data.json'))
  const fresh = (await run([...restart, ...pin(later.revision)])).value
  assert.equal(fresh.tick, 0)
  assert.equal(fresh.worldTime, start.worldTime)
  assert.deepEqual(JSON.parse(await content()).checkpoint, first)
  const again = (await run([...step, ...pin(fresh.revision)])).value
  assert.equal(again.worldTime, later.worldTime)
  assert.deepEqual(again.state, later.state)
})

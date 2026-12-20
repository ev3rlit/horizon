import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse } from 'yaml'
import { compileGame, event, targeted } from '../../../src/engine/composition/index.js'
import { cli, processRun, root } from './process.js'
import { project, pin } from './sessions.js'

const freight = parse(readFileSync(root + 'packages/cli/examples/cargo.game.yaml', 'utf8'))
const receive = freight.systems[0].rules[0].trigger
const normal = event(receive.name, receive.label)
const direct = targeted(normal)
const target = targeted(receive)
const game = structuredClone(freight)
game.systems[0].rules[0].trigger = target
const cargo = JSON.stringify(game)
const load = { crates: 3, kg: 2.5 }

test('composing a targeted event with more fields cannot re-enable broadcast', async (t) => {
  const { dir, call } = await project(t)
  const append = ['compose', 'trigger', '-f', 'depot.json', '--with', '-']
  await writeFile(join(dir, 'depot.json'), JSON.stringify(direct))
  assert.deepEqual(call(append, 0, JSON.stringify(receive.fields)).value, target)
  const choose = ['--target', 'required']
  const base = ['create', 'trigger', 'event', 'receive', '--label', receive.label]
  assert.deepEqual(cli([...base, ...choose]).value, direct)
  const built = processRun(
    [...base, ...choose, '--fields', '-', '--pass-through'],
    JSON.stringify(receive.fields),
  )
  assert.equal(built.status, 0, built.stderr)
  assert.deepEqual(JSON.parse(built.stdout), target)
  for (const trigger of [receive, target])
    assert.deepEqual(
      cli(['compose', 'trigger', '--stdin', ...choose], 0, JSON.stringify(trigger)).value,
      target,
    )
  assert.equal(
    cli(['compose', 'trigger', '--stdin'], 1, JSON.stringify(direct)).error.code,
    'input.required',
  )
  assert.equal(cli(['create', 'trigger', 'at', '1s', ...choose], 1).error.code, 'input.conflict')
  assert.equal(cli([...base, '--target', 'East'], 1).error.code, 'schema.invalid')
  assert.equal(processRun(['complete', '--', ...base, '--target', '']).stdout, 'required\n')
})
test('event discovery exposes the compiled addressing rule even when filtering to one recipient', () => {
  const plan = compileGame(game)
  const items = cli(['get', 'events', '--stdin'], 0, cargo).value
  assert.equal(items[0].target, 'required')
  assert.equal(Object.hasOwn(items[1], 'target'), false)
  for (const entity of ['East', 'West']) {
    const report = cli(['describe', 'event', 'receive', '--stdin', '--entity', entity], 0, cargo).value
    assert.equal(report.target, 'required')
    assert.deepEqual(report.fields, plan.fieldsFor('receive'))
    assert.deepEqual(
      report.handlers.map((h: { entity: string }) => h.entity),
      [entity],
    )
    assert.equal(plan.requiresTarget('receive'), true)
    assert.equal(plan.accepts('receive'), false)
    assert.equal(plan.accepts('receive', entity), true)
  }
})
test('a missing entity never mutates a session, only the named depot resumes after a wait', async (t) => {
  const { call, content } = await project(t)
  const created = call(['create', 'session', 'summit', '--stdin'], 0, cargo).value
  const session = ['--session', 'summit']
  const describe = call(['describe', 'event', 'receive', ...session]).value
  assert.equal(describe.target, 'required')
  const send = [
    'send',
    'event',
    'receive',
    ...session,
    '--value',
    JSON.stringify(load),
    ...pin(created.revision),
  ]
  const before = await content()
  const run = compileGame(game).prepare()
  try {
    const rejected = run.trySend('receive', load)
    assert.ok(!rejected.ok)
    assert.equal(rejected.error.code, 'input.targetRequired')
    for (const suffix of [[], ['--dry-run', '--read-only']]) {
      const refused = call([...send, ...suffix], 1)
      assert.deepEqual(refused.error, rejected.error)
      assert.equal(refused.observed.applied, false)
      assert.equal(await content(), before)
    }
    const accepted = call([...send, '--entity', 'East']).value
    assert.ok(run.trySend('receive', load, 'East').ok)
    assert.deepEqual(accepted.state, run.inspect())
    assert.equal(accepted.state.waiting, 1)
    const later = call(['step', 'session', 'summit', '--at', '1s', ...pin(accepted.revision)]).value
    run.advanceTo(1)
    assert.deepEqual(later.state, run.inspect())
    assert.equal(later.state.values['East.loaded'], 7.5)
    assert.equal(later.state.values['West.loaded'], 0)
  } finally {
    run.dispose()
  }
})

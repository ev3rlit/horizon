import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import { behavior, perform, compileBehavior } from '../../../src/engine/ai/index.js'
import { compileDomain } from '../../../src/engine/domains/index.js'
import { root } from './process.js'
import { project, pin } from './sessions.js'

const game = parse(readFileSync(root + 'packages/cli/examples/cargo.game.yaml', 'utf8'))
const order = {
  kind: 'command',
  id: 'ship',
  event: 'receive',
  entity: 'West',
  value: { crates: 1, kg: 2.5 },
  input: {
    kind: 'record',
    fields: [{ kind: 'field', id: 'crates', input: { kind: 'integer', min: 1, max: 6 } }],
  },
}
const domain = {
  kind: 'domain',
  version: 1,
  game,
  bindings: [],
  bodies: [],
  commands: [order],
  routes: [],
}
const domainFile = 'shipping.domain.yaml'
const cargo = ['-f', domainFile]

test('domain and behavior results preserve a bounded record override separately from host-only defaults', async (t) => {
  const { call, dir, session, content } = await project(t)
  await writeFile(join(dir, domainFile), stringify(domain))
  const plan = compileDomain(domain)
  const request = { crates: 3 }
  const policy = behavior('West', perform('ship', request))
  const attached = plan.create()
  try {
    const choice = compileBehavior(policy, plan).connect(attached.run).step()
    assert.ok(choice.ok)
    const ai = call(
      ['simulate', 'behavior', '--domain', domainFile, '--stdin'],
      0,
      stringify(policy),
    ).value
    assert.deepEqual(ai.decision, choice.value)
    const acted = call([
      'simulate',
      'domain',
      'ship',
      ...cargo,
      '--value',
      JSON.stringify(request),
    ]).value
    assert.deepEqual(acted.state, attached.run.inspect())
    assert.deepEqual(acted.actions[0].value, request)
    const initial = call(['create', 'session', 'summit', ...cargo]).value
    const before = await content()
    const run = ['run', 'action', 'ship', ...session, ...pin(initial.revision), '--value']
    for (const value of [{ crates: 3, kg: 0.5 }, { crates: 7 }, { crates: 1.5 }, 3]) {
      const refused = call([...run, JSON.stringify(value)], 1)
      assert.equal(refused.error.code, 'domain.argument')
      assert.equal(refused.observed.applied, false)
      assert.equal(await content(), before)
    }
    const accepted = call([...run, JSON.stringify(request)]).value
    assert.deepEqual(accepted.state, acted.state)
    const picked = call(
      ['run', 'behavior', ...session, ...pin(accepted.revision), '--stdin'],
      0,
      stringify(policy),
    ).value
    assert.deepEqual(picked.decision, choice.value)
    const history = JSON.parse(await content()).history
    const details = (event: string) =>
      history.find((item: { event: string }) => item.event === event).data
    assert.deepEqual(details('session.acted').value, request)
    assert.deepEqual(details('behavior.selected').arguments, [{ index: 0, value: request }])
    const end = call(['step', 'session', 'summit', '--at', '1s', ...pin(picked.revision)]).value
    assert.equal(end.state.values['West.loaded'], 15)
    assert.equal(end.state.values['East.loaded'], 0)
  } finally {
    attached.run.dispose()
  }
})

test('a scheduled domain override pinpoints the forbidden key and preserves previously delivered input', async (t) => {
  const { call, dir } = await project(t)
  await writeFile(join(dir, domainFile), stringify(domain))
  const items = [
    { command: 'ship', at: '0s' },
    { command: 'ship', at: '1s', value: { crates: 2 } },
  ]
  const valid = ['validate', 'actions', '--domain', domainFile, '--stdin']
  const replay = ['replay', 'domain', ...cargo, '--actions', '-', '--at', '2s']
  assert.ok(call(valid, 0, stringify(items)).value.valid)
  const result = call(replay, 0, stringify(items)).value
  assert.equal(result.state.values['West.loaded'], 7.5)
  const invalid = stringify([...items, { command: 'ship', at: '2s', value: { crates: 1, kg: 1 } }])
  assert.equal(call(valid, 1, invalid).error.code, 'domain.argument')
  const failure = call(replay, 1, invalid)
  assert.deepEqual(failure.error.path, ['value', 'kg'])
  assert.deepEqual(failure.locations[0].source, [2, 'value', 'kg'])
  assert.deepEqual(failure.observed.actions, result.actions)
  assert.deepEqual(failure.observed.state, result.state)
})

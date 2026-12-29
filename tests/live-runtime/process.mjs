import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { readFile, stat } from 'node:fs/promises'
import { connectLive } from '../../scripts/live/client.mjs'
import { startLiveHost } from '../../scripts/live-host.mjs'
import { createLiveGame } from 'everlight-engine/live'

const liveTarget = (kind, id) => ({ kind, id, generation: 1 })
const changeId = (sequence) => ({ writer: 'rule', sequence })
const training = liveTarget('game', 'training')
const arena = liveTarget('game', 'arena')
const worlds = liveTarget('worlds', 'worlds')
const adjust = {
  target: training,
  changeId: changeId(1),
  operation: { kind: 'state', id: 'trainingHealth', value: 75, expected: 100 },
}
const damage = {
  target: training,
  changeId: changeId(2),
  operation: { kind: 'event', id: 'damage', value: 10 },
}
const hit = { kind: 'event', id: 'hit', value: 10 }
const rate = '/functions/critical/bound/rate'
const patch = [
  { op: 'test', path: rate, value: 2 },
  { op: 'replace', path: rate, value: 3 },
]

test('the built live command has the same help in a workspace and stays out of bound player channels', () => {
  function inspect(extra = [], bound = false) {
    const { status, error, stdout, stderr } = spawnSync(
      process.execPath,
      ['artifacts/cli/dist/everlight.mjs', 'help', 'apply', 'live', '--json', ...extra],
      {
        encoding: 'utf8',
        timeout: 15000,
        env: { ...process.env, EVERLIGHT_INTERFACE_CHANNEL: bound ? '1' : '0' },
      },
    )
    assert.ifError(error)
    assert.equal(status, bound ? 1 : 0, stderr + stdout.slice(0, 300))
    return JSON.parse(stdout)
  }
  const local = inspect().value.commands
  assert.equal(local.length, 1)
  assert.equal(local[0].kind, 'live')
  assert.equal(local[0].effect, 'control')
  assert.ok(local[0].permissions.includes('control'))
  assert.deepEqual(inspect(['--workspace']).value.commands, local)
  assert.equal(inspect([], true).ok, false)
})

async function cli(file, transport, verb, input, readonly = false, exit = 0) {
  const child = spawn(process.execPath, [
    'artifacts/cli/dist/everlight.mjs',
    verb,
    'live',
    '--live',
    file,
    '--json',
    ...(transport ? ['--transport', transport] : []),
    ...(readonly ? ['--read-only'] : []),
    ...(input ? ['--file', '-'] : []),
  ])
  let text = '',
    error = ''
  child.stdout.on('data', (chunk) => (text += chunk))
  child.stderr.on('data', (chunk) => (error += chunk))
  child.stdin.end(input ? JSON.stringify(input) : '')
  const [code] = await once(child, 'exit')
  assert.equal(code, exit, error + text.slice(0, 420))
  const response = JSON.parse(text)
  if (!exit) assert(response.ok, text)
  return response.ok ? response.value : response.error
}
test('LR01/05/06/07/12 · built CLI writers and independent WebSocket view use a single running host', async (t) => {
  const host = await startLiveHost({ listen: ['http', 'ws', 'unix'] })
  t.after(() => host.close())
  const { file } = host
  const original = await readFile(file, 'utf8')
  const seen = []
  const window = await connectLive(file, 'ws')
  t.after(() => window.close())
  const watch = await window.subscribe({ target: training }, (p) => seen.push(p.snapshot.hp))
  assert.equal(watch.snapshot.hp, 100)
  assert.deepEqual(
    (await cli(file, null, 'list', null, true)).targets.map((item) => item.target),
    [worlds, arena, training],
  )
  const request = [{ jsonrpc: '2.0', id: 1, method: 'live.observe', params: { target: training } }]
  const read = await cli(file, 'unix', 'batch', request, true)
  assert.equal(read[0].result.nextSequence, 1)
  const denied = await cli(
    file,
    'http',
    'batch',
    [...request, { jsonrpc: '2.0', id: 2, method: 'live.execute', params: adjust }],
    true,
    1,
  )
  assert.equal(denied.code, 'permission.denied')
  const state = await cli(file, null, 'execute', adjust)
  assert.equal(state.observed.Hero.hp, 75)
  const event = await cli(file, 'ws', 'execute', damage)
  assert.equal(event.observed.Hero.hp, 65)
  assert.equal(event.effects.length, 1)
  assert.deepEqual(await cli(file, 'unix', 'execute', damage), event)
  assert.deepEqual(
    await cli(file, null, 'query', { target: training, receipt: damage.changeId }, true),
    event,
  )
  assert.deepEqual(seen, [75, 65])
  await watch.unsubscribe()
  window.close()
  const actual = await cli(file, 'http', 'observe', { target: training }, true)
  assert.deepEqual([actual.hp, actual.hits, actual.revision, actual.nextSequence], [65, 1, 0, 3])
  const fresh = createLiveGame('training')
  assert.equal(fresh.observe().hp, 100)
  fresh.close()
  for (const [sequence, transport, state, hz] of [
    [1, 'ws', 'paused', 30],
    [2, 'unix', 'running', 60],
  ]) {
    const receipt = await cli(file, transport, 'apply', {
      target: worlds,
      baseRevision: sequence - 1,
      pins: { game: 1 },
      changeId: changeId(sequence),
      patch: [
        { op: 'replace', path: '/instances/game/state', value: state },
        { op: 'replace', path: '/instances/game/clock/hz', value: hz },
      ],
    })
    assert.equal(receipt.revision, sequence)
    const observed = await cli(file, 'http', 'observe', { target: worlds })
    assert.equal(observed.instances.game.clock.hz, hz)
  }
  const reference = createLiveGame('arena', { seed: 71 })
  for (const [sequence, transport, params] of [
    [1, 'http', { operation: hit }],
    [2, 'ws', { baseRevision: 0, patch }],
    [3, 'unix', { operation: hit }],
  ]) {
    const edit = 'patch' in params
    const receipt = await cli(file, transport, edit ? 'apply' : 'execute', {
      ...params,
      target: arena,
      changeId: changeId(sequence),
    })
    reference[edit ? 'apply' : 'execute'](params)
    const snapshot = reference.observe()
    assert.deepEqual(receipt.observed, snapshot.observed)
    assert.equal(receipt.tick, snapshot.tick)
    assert.equal(receipt.revision, snapshot.revision)
  }
  reference.close()
  const stale = await cli(
    file,
    'unix',
    'apply',
    { target: arena, changeId: changeId(4), baseRevision: 0, patch },
    false,
    1,
  )
  assert.equal(stale.status, 'rejected')
  assert.equal(stale.error.code, 'live.stale')
  assert.equal(await readFile(file, 'utf8'), original)
  await host.close()
  assert.deepEqual(host.session.inspect(), { owners: 0, subscriptions: 0, grants: 0, bytes: 0 })
  await assert.rejects(stat(file), { code: 'ENOENT' })
})

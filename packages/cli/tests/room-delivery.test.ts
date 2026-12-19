import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { promisify } from 'node:util'
import { compileNetwork, remote, replica, roomSchema } from '../../../src/engine/network/index.js'
import { memoryStore } from '../../../src/engine/persistence/index.js'
import { counter } from '../../../tests/network-counter.js'
import { entry, processRun, root } from './process.js'
import { pin, project } from './sessions.js'

const run = ['run', 'room', 'market', '--peer', 'Ada', '--action', 'buy', '--value', '3']
const confirm = ['confirm', 'room', 'market', '--peer', 'Ada']
const first = [...confirm, '--sequence', '1', '--read-only']
const inspect = ['inspect', 'room', 'market']
const pending = ['get', 'outbox', 'market']
async function fixture(t: TestContext) {
  const base = await project(t)
  const file = join(base.dir, '.everlight.room.market.json')
  const bytes = () => readFile(file, 'utf8')
  const initial = base.call(['create', 'room', 'market', '--stdin'], 0, JSON.stringify(counter())).value
  return { ...base, file, bytes, initial }
}
test('a lost receipt survives a process restart and confirmation returns the original without another debit', async (t) => {
  const { call, file, bytes, initial } = await fixture(t)
  const original = await bytes()
  const request = [...run, '--lost-replies', '3', ...pin(initial.revision)]
  const preview = call([...request, '--read-only', '--dry-run'], 1)
  assert.equal(preview.error.code, 'network.unavailable')
  assert.equal(preview.observed.applied, false)
  assert.equal(await bytes(), original)
  const result = call(request, 1)
  assert.equal(result.error.code, 'network.unavailable')
  assert.deepEqual(result.observed, { ...preview.observed, applied: true })
  const { observed } = result
  assert.equal(observed.deliveries, 3)
  assert.equal(observed.outcome, 'unconfirmed')
  assert.equal(observed.receipt, undefined)
  assert.equal(observed.request.sequence, 1)
  assert.equal(observed.room.revision, 3)
  assert.equal(observed.room.receipts, 1)
  assert.equal(observed.room.pending, 1)
  const after = await bytes()
  const archive = roomSchema.parse(JSON.parse(after))
  const delivery = archive.history[0].deliveries[0]
  assert.deepEqual(delivery.command, observed.request)
  assert.deepEqual(call(first).value, delivery.receipt)
  assert.deepEqual(call(first).value, delivery.receipt)
  assert.deepEqual(
    call([...confirm, '--stdin'], 0, JSON.stringify(observed.request)).value,
    delivery.receipt,
  )
  assert.equal(
    call([...confirm, '--stdin'], 1, JSON.stringify({ ...observed.request, value: 2 })).error.code,
    'network.conflict',
  )
  assert.equal(
    call(['confirm', 'room', 'market', '--peer', 'Bo', '--stdin'], 1, JSON.stringify(observed.request))
      .error.code,
    'network.authority',
  )
  assert.equal(call([...confirm, '--sequence', '2'], 1).error.code, 'room.request')
  assert.equal(call(request, 1).error.code, 'revision.conflict')
  assert.equal(await bytes(), after)
  const state = call([...inspect, '--peer', 'Ada']).value
  assert.deepEqual(
    Object.fromEntries(
      state.fields.map((row: { field: string; value: number }) => [row.field, row.value]),
    ),
    { 'Counter.cash': 8, 'Counter.stock': 5, 'Counter.items': 3 },
  )
  const outsider = call([...inspect, '--peer', 'Bo']).value
  assert.doesNotMatch(JSON.stringify(outsider), /cash|items|buy|supplied|Ada|price|history|outbox/)
  assert.deepEqual(
    call(pending).value.outputs.map((o: { output: { name: string } }) => o.output.name),
    ['supplied'],
  )
  for (const peer of ['Ada', 'Bo']) {
    const oracle = processRun([file, '--peer=' + peer], '', [
      '--import',
      'tsx',
      'scripts/inspect-game.ts',
    ])
    assert.equal(oracle.status, 0, oracle.stderr)
    assert.deepEqual(JSON.parse(oracle.stdout).value, peer === 'Ada' ? state : outsider)
  }
  const summary = processRun([file], '', ['--import', 'tsx', 'scripts/inspect-game.ts'])
  assert.equal(summary.status, 0, summary.stderr)
  const { revision, ...detached } = call(inspect).value
  assert.equal(revision, observed.revision)
  assert.deepEqual(JSON.parse(summary.stdout), { ok: true, kind: 'room', ...detached })
  assert.equal(await bytes(), after)
  const originalRoom = await compileNetwork(counter()).rooms(memoryStore()).create('market')
  assert.ok(originalRoom.ok)
  const endpoint = originalRoom.value
  try {
    const client = replica('Ada')
    const link = remote(client, (message) => endpoint.exchange('Ada', message))
    assert.ok((await link.join()).ok)
    const order = client.act('buy', 3)
    assert.ok(order.ok)
    const receipt = await link.send(order.value)
    assert.ok(receipt.ok)
    assert.deepEqual(archive.snapshot, endpoint.snapshot())
    assert.deepEqual(delivery.receipt.result, receipt.value.result)
    assert.deepEqual(archive.outbox[0].output, endpoint.outbox()[0].output)
  } finally {
    await endpoint.close()
  }
})

test('authority, local argument errors, rejected orders and confirmed field inputs preserve their different effects', async (t) => {
  const { call, flags, initial, bytes } = await fixture(t)
  const base = pin(initial.revision)
  const before = await bytes()
  const attempt = (args: string[]) => call([...args, ...base], 1).error.code
  assert.equal(attempt([...run, '--read-only']), 'permission.denied')
  assert.equal(
    attempt(['run', 'room', 'market', '--peer', 'Bo', '--action', 'buy', '--value', '3']),
    'network.authority',
  )
  assert.equal(attempt([...run.slice(0, -1), '0']), 'network.argument')
  assert.equal(attempt([...run, '--field', 'Counter.cash']), 'input.conflict')
  assert.equal(attempt(['run', 'room', 'market', '--peer', 'Ada']), 'input.required')
  assert.equal(await bytes(), before)
  const paid = call([...run, ...base, '--lost-replies', '2']).value
  assert.equal(paid.outcome, 'accepted')
  assert.equal(paid.deliveries, 3)
  assert.deepEqual(paid.receipt, call(first).value)
  const denied = call([...run, ...pin(paid.revision)], 1)
  assert.equal(denied.error.code, 'supply.insufficient')
  assert.equal(denied.observed.applied, true)
  assert.equal(denied.observed.outcome, 'rejected')
  assert.equal(denied.observed.room.receipts, 2)
  assert.equal(denied.observed.room.pending, 1)
  assert.equal(denied.observed.request.sequence, 2)
  const second = call([...confirm, '--sequence', '2']).value
  assert.deepEqual(second, denied.observed.receipt)
  assert.equal(second.result.error.code, 'supply.insufficient')
  const failure = processRun([...run, ...pin(denied.observed.revision), ...flags])
  assert.equal(failure.status, 1)
  assert.equal(failure.stdout, '')
  assert.match(failure.stderr, /supply.insufficient/)
  assert.match(failure.stderr, /confirm room market --peer Ada --sequence 3/)
  const lift = await readFile(root + 'packages/cli/examples/lift.network.yaml', 'utf8')
  const cabin = call(['create', 'room', 'tram', '--stdin'], 0, lift).value
  const press = ['run', 'room', 'tram', '--peer', 'Ada', '--field', 'Lift.count']
  assert.equal(call([...press, ...pin(cabin.revision)], 1).error.code, 'input.required')
  const applied = call([...press, '--value', '0', ...pin(cabin.revision)]).value
  assert.equal(applied.request.kind, 'command')
  assert.equal(applied.request.value, 0)
  assert.equal(
    call(['inspect', 'room', 'tram', '--peer', 'Ada']).value.fields.find(
      (x: { field: string }) => x.field === 'Lift.count',
    ).value,
    1,
  )
})

test('two real room writers share one base and only one receipt and output can become visible', async (t) => {
  const { initial, flags, call, bytes, file } = await fixture(t)
  async function write() {
    const result = await promisify(execFile)(
      process.execPath,
      [...entry, ...run, ...pin(initial.revision), ...flags, '--json'],
      { cwd: root, timeout: 15000 },
    ).catch((e) => {
      assert.equal(e.code, 1)
      return e
    })
    assert.equal(result.stderr, '')
    return JSON.parse(result.stdout)
  }
  const replies = await Promise.all([write(), write()])
  assert.equal(replies.filter((r) => r.ok).length, 1)
  assert.ok(['revision.conflict', 'revision.busy'].includes(replies.find((r) => !r.ok).error.code))
  const { room } = call(inspect).value
  assert.equal(room.receipts, 1)
  assert.equal(room.pending, 1)
  const state = JSON.parse(await bytes())
  state.history[0].deliveries[0].receipt.sequence = 259
  const bad = JSON.stringify(state, null, 2)
  await writeFile(file, bad)
  const error = call(first, 1)
  assert.equal(error.error.code, 'network.invalidRoom')
  assert.deepEqual(error.error.path, ['history', 0, 'deliveries', 0, 'receipt', 'sequence'])
  const at = error.locations[0]
  assert.equal(bad.slice(at.start.offset, at.end.offset), '259')
  assert.equal(await bytes(), bad)
})

test('a restored host retains only its own receipt window and the original packet disambiguates a miss', async (t) => {
  const { dir, call } = await project(t)
  const opened = await compileNetwork(counter()).rooms(memoryStore()).create('market')
  assert.ok(opened.ok)
  const room = opened.value
  let firstPacket: string | undefined
  try {
    const client = replica('Ada')
    const link = remote(client, (message) => room.exchange('Ada', message))
    assert.ok((await link.join()).ok)
    for (let index = 1; index <= 65; index++) {
      const buy = client.act('buy', 1)
      assert.ok(buy.ok)
      firstPacket ??= JSON.stringify(buy.value)
      const receipt = await link.send(buy.value)
      assert.ok(receipt.ok)
      assert.equal(receipt.value.sequence, index)
      assert.ok((await link.sync()).ok)
    }
    const original = JSON.stringify(room.archive())
    const path = join(dir, '.everlight.room.market.json')
    await writeFile(path, original)
    assert.equal(call(inspect).value.room.receipts, 64)
    assert.equal(call(first, 1).error.code, 'room.request')
    assert.equal(call([...confirm, '--stdin'], 1, firstPacket).error.code, 'network.expired')
    assert.equal(call([...confirm, '--sequence', '2']).value.sequence, 2)
    assert.equal(call([...confirm, '--sequence', '65']).value.result.error.code, 'supply.insufficient')
    assert.equal(
      call([...confirm, '--sequence', '65', '--stdin'], 1, firstPacket).error.code,
      'input.conflict',
    )
    assert.equal(await readFile(path, 'utf8'), original)
  } finally {
    await room.close()
  }
})

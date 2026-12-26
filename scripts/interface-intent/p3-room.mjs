// P3 01 · Each operation starts a fresh CLI. This room has no approval host.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { shopDocument } from '../../examples/interface-intent/shop-network.ts'

const cli = fileURLToPath(new URL('../../artifacts/cli/dist/everlight.mjs', import.meta.url))
const project = mkdtempSync(join(tmpdir(), 'p3-room-'))
const before = join(project, 'before')
const file = (cwd) => join(cwd, '.everlight.room.market.json')
const read = (cwd = project) => readFileSync(file(cwd), 'utf8')
function call(args, source, cwd = project) {
  const flags = source ? [...args, '--stdin'] : args
  const result = spawnSync(process.execPath, [cli, ...flags, '--json'], {
    cwd,
    input: JSON.stringify(source),
    encoding: 'utf8',
    timeout: 30_000,
  })
  assert.ifError(result.error)
  const reply = JSON.parse(result.stdout)
  assert.equal(result.status, reply.ok ? 0 : 1, result.stderr)
  return reply.ok ? reply.value : reply
}

function inspect() {
  const { fields } = call(['inspect', 'room', 'market', '--peer', 'Ada', '--read-only'])
  const { revision, history, outbox } = JSON.parse(read())
  const balances = Object.fromEntries(fields.map(({ field, value }) => [field, value]))
  return {
    revision,
    cash: balances['Counter.cash'],
    items: balances['Counter.items'],
    stock: balances['Counter.stock'],
    receipts: history.flatMap((peer) => peer.deliveries).length,
    supplied: outbox
      .filter(({ output }) => output.name === 'supplied')
      .map(({ output }) => output.value),
  }
}

function probe() {
  const initial = call(['create', 'room', 'market'], shopDocument)
  const original = read()
  mkdirSync(before)
  copyFileSync(file(project), file(before))
  const start = inspect()
  assert.deepEqual(start, { revision: 1, cash: 20, items: 0, stock: 8, receipts: 0, supplied: [] })

  const run = [
    'run',
    'room',
    'market',
    '--peer',
    'Ada',
    '--action',
    'buy',
    '--value',
    '2',
    '--expected-revision',
  ]
  const { error, observed } = call([...run, initial.revision, '--lost-replies', '3'])
  const { request, deliveries, applied, outcome } = observed
  const lost = { error: error.code, deliveries, applied, outcome }
  assert.deepEqual(lost, {
    error: 'network.unavailable',
    deliveries: 3,
    applied: true,
    outcome: 'unconfirmed',
  })
  const saved = read()
  const archive = JSON.parse(saved)
  const paid = inspect()
  assert.deepEqual(paid, { revision: 3, cash: 12, items: 2, stock: 6, receipts: 1, supplied: [2] })

  const confirm = ['confirm', 'room', 'market', '--read-only', '--peer']
  const ada = [...confirm, 'Ada']
  const receipt = call(ada, request)
  assert.deepEqual(archive.history, [
    { peer: 'Ada', processed: 1, deliveries: [{ command: request, receipt }] },
  ])
  assert.equal(receipt.result.ok, true)
  assert.deepEqual(call([...ada, '--sequence', '1']), receipt)
  const denied = {
    beforePurchase: call(ada, request, before).error.code,
    changedQuantity: call(ada, { ...request, value: 1 }).error.code,
    changedSession: call(ada, { ...request, session: 'market-4' }).error.code,
    otherPeer: call([...confirm, 'Bo'], request).error.code,
    staleFile: call([...run, initial.revision]).error.code,
  }
  assert.deepEqual(denied, {
    beforePurchase: 'network.unprocessed',
    changedQuantity: 'network.conflict',
    changedSession: 'network.conflict',
    otherPeer: 'network.authority',
    staleFile: 'revision.conflict',
  })
  assert.equal(read(before), original)
  assert.equal(read(), saved)

  // A fresh run creates a second order even when the action and quantity match.
  const second = call([...run, observed.revision])
  assert.equal(second.outcome, 'accepted')
  assert.notEqual(second.request.session, request.session)
  assert.equal(second.request.sequence, request.sequence + 1)
  const latest = read()
  assert.deepEqual(call(ada, request), receipt)
  const repeated = inspect()
  assert.deepEqual(repeated, { revision: 5, cash: 4, items: 4, stock: 4, receipts: 2, supplied: [2, 2] })
  assert.equal(read(), latest)
  return {
    start,
    lost,
    request,
    paid,
    archiveKeys: Object.keys(archive),
    receipt,
    denied,
    newRequest: second.request,
    repeated,
  }
}

try {
  console.log(JSON.stringify(probe()))
} finally {
  rmSync(project, { recursive: true, force: true })
}

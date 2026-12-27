// P2 01 · Run the built CLI in an isolated local project. No live R1 is available to this process.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileScout } from '../../examples/interface-intent/scout.ts'
import { openShop } from '../../examples/interface-intent/shop.ts'
import { openCounter, shopDocument, value } from '../../examples/interface-intent/shop-network.ts'

const cli = fileURLToPath(new URL('../../artifacts/cli/dist/everlight.mjs', import.meta.url))
const project = mkdtempSync(join(tmpdir(), 'p2-cli-'))
function call(args, source) {
  const flags = source ? [...args, '--stdin'] : args
  const result = spawnSync(process.execPath, [cli, ...flags, '--json'], {
    cwd: project,
    input: JSON.stringify(source),
    encoding: 'utf8',
    timeout: 30_000,
  })
  assert.ifError(result.error)
  const reply = JSON.parse(result.stdout)
  assert.equal(result.status, reply.ok ? 0 : 1, result.stderr)
  if (args.includes('Bo') && (args[0] === 'get' || args[0] === 'replay')) {
    assert.doesNotMatch(result.stdout, /cash|items|internal|buy|Ada/)
  }
  if (reply.ok) return reply.value
  const { error, observed } = reply
  return { error, observed }
}

function recovery() {
  const plan = compileScout({ initial: 799, maxHp: 1000, potions: 2 })
  const scout = plan.open('threshold')
  try {
    const view = scout.port.observe()
    const source = plan.world.ir
    const commands = call(['get', 'actions'], source)
    const peer = call(['get', 'actions', '--peer', 'Ada'], source).error.code
    const fromView = call(['get', 'actions'], view).error.code
    const session = call(['create', 'session', 'scout'], source)
    const args = [
      'run',
      'action',
      'potion',
      '--session',
      'scout',
      '--expected-revision',
      session.revision,
    ]
    const denied = call([...args, '--read-only']).error
    const applied = call(args)
    const result = {
      commands,
      peer,
      fromView,
      denied,
      applied: applied.applied,
      before: session.state.values,
      after: applied.state.values,
      events: applied.receipt.outputs.map(({ name }) => name),
    }
    assert.deepEqual(scout.port.observe(), view)
    return { view, result }
  } finally {
    scout.close()
  }
}

function delegated() {
  const shop = openShop()
  try {
    const { client } = shop.viewer('Ada')
    const order = shop.propose()
    assert.ok(order.approval.approve('Ada'))
    assert.equal(order.submit('helper', 'R1').status, 'accepted')
    assert.equal(order.execute('helper', 'R1').status, 'applied')
    const snapshot = client.observe()
    const fromView = call(['get', 'actions'], snapshot).error.code
    const initial = call(['inspect', 'network', '--peer', 'Ada'], shopDocument)
    return {
      fromView,
      stock: snapshot.values.stock,
      freshInspector: initial.fields,
      outputs: shop.counter.outputs,
    }
  } finally {
    shop.close()
  }
}

// Network v1 control. Preserve the exact packet, including the original tick of each field.
function packets() {
  const counter = openCounter()
  try {
    counter.order(2)
    const frames = [value(counter.host.frame('Ada'))]
    for (const time of [20_000, 50_000]) {
      counter.poll(time)
      frames.push(value(counter.host.frame('Ada')))
      if (time === 20_000) frames.push(value(counter.host.frame('Bo')))
    }
    const [, Ada, Bo] = frames
    const views = frames.map((packet) => ({
      peer: packet.peer,
      tick: packet.tick,
      fields: packet.fields.map(({ field, tick, value }) => [field, tick, value]),
      actions: call(['get', 'actions', '--peer', packet.peer], packet),
    }))
    const describe = (peer, packet) => call(['describe', 'action', 'buy', '--peer', peer], packet)
    const result = {
      views,
      ada: describe('Ada', Ada),
      bo: describe('Bo', Bo).error.code,
      late: call(['get', 'actions', '--peer', 'Bo'], Ada).error.code,
      implicit: call(['get', 'actions'], Ada),
      readOnly: call(['get', 'actions', '--peer', 'Ada', '--read-only'], Ada),
      outputs: counter.outputs,
    }
    return { Ada, Bo, result }
  } finally {
    counter.close()
  }
}

function replay(peer, steps) {
  writeFileSync(join(project, 'orders.json'), JSON.stringify(steps))
  return call(['replay', 'network', '--actions', 'orders.json', '--peer', peer], shopDocument)
}

// A saved room has its own history. Confirm its original write without touching the approval host.
function savedRoom() {
  const room = ['room', 'market']
  const initial = call(['create', ...room], shopDocument)
  const { error, observed } = call([
    'run',
    ...room,
    '--peer',
    'Ada',
    '--action',
    'buy',
    '--value',
    '2',
    '--lost-replies',
    '3',
    '--expected-revision',
    initial.revision,
  ])
  assert.equal(error.code, 'network.unavailable')
  const read = () => readFileSync(join(project, '.everlight.room.market.json'))
  const stored = read()
  const confirm = ['confirm', ...room, '--read-only', '--peer']
  const sequence = String(observed.request.sequence)
  const receipt = call([...confirm, 'Ada', '--sequence', sequence])
  assert.deepEqual(call([...confirm, 'Ada'], observed.request), receipt)
  const other = call([...confirm, 'Bo'], observed.request).error.code
  const fields = (peer) => call(['inspect', ...room, '--peer', peer, '--read-only']).fields
  const ada = fields('Ada')
  const bo = fields('Bo')
  const outbox = call(['get', 'outbox', 'market', '--read-only']).outputs
  assert.deepEqual(read(), stored)
  return {
    outcome: observed.outcome,
    deliveries: observed.deliveries,
    room: observed.room,
    receipt,
    other,
    ada,
    bo,
    hostOutputs: outbox.map(({ output }) => output.name),
  }
}

function rejection() {
  const counter = openCounter()
  try {
    value(counter.host.send('emptyStock', 1, 'Counter'))
    return counter.order(2).receipt.result
  } finally {
    counter.close()
  }
}

function probe() {
  const { functions, objects } = call(['get', 'api', '--module', 'interface'])
  const catalog = {
    functions: functions.flatMap((group) => Object.keys(group.functions)),
    session: objects.InterfaceSession.methods,
    capabilities: call(['get', 'capabilities']),
  }
  const { view, result: scout } = recovery()
  const order = delegated()
  const { Ada, Bo, result: network } = packets()
  const buy = { kind: 'act', id: 'buy', value: 2, at: 0 }
  const sync = { kind: 'sync', at: 0 }
  const twice = [
    { ...buy, repeat: 2 },
    { ...sync, at: '20ms' },
    { ...sync, at: '50ms' },
  ]
  const three = { ...buy, value: 3 }
  const repeated = replay('Ada', twice)
  const case1 = replay('Bo', twice)
  const case2 = replay('Ada', [three, sync, three])
  const case3 = replay('Ada', [{ ...buy, lostReplies: 3 }])
  const case4 = rejection()
  assert.doesNotMatch(JSON.stringify([Bo, case1]), /cash|items|internal|buy|Ada/)
  assert.doesNotMatch(JSON.stringify(case4), /internal|inventory/)
  // A reader may use only its assigned case. Keep the host declarations and diagnostics out.
  const samples = process.argv[2]
  if (samples) {
    mkdirSync(samples, { mode: 0o700 })
    for (const [id, data] of Object.entries({ view, Ada, Bo, case1, case2, case3, case4 }))
      writeFileSync(join(samples, id + '.json'), JSON.stringify(data) + '\n')
  }
  return { catalog, scout, order, network, repeated, case1, case2, case3, case4, room: savedRoom() }
}

try {
  console.log(JSON.stringify(probe()))
} finally {
  rmSync(project, { recursive: true, force: true })
}

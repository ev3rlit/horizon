import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { parse, stringify } from 'yaml'
import {
  batch,
  compileGame,
  message,
  restoreGame,
  type EventBatch,
} from '../../../src/engine/composition/index.js'
import { createRegistry, execute, unwrap, type Environment } from '../src/index.js'
import { parseArgv } from '../src/cli.js'
import { cli, processRun, root } from './process.js'

const cargo = 'packages/cli/examples/cargo.game.yaml'
const ferry = 'packages/cli/examples/ferry.game.yaml'
const ticketFile = 'packages/cli/examples/tickets.batch.yaml'
const tickets: EventBatch = parse(readFileSync(root + ticketFile, 'utf8'))
const orders = batch(message('receive', { crates: 3, kg: 2.5 }, 'West'), message('adjust', -1.5, 'West'))
const ship = ['simulate', 'batch', '--game', cargo, '--stdin']
const book = ['simulate', 'batch', '--game', ferry, '-f', ticketFile]
const resume = ['resume', 'batch', '--stdin']
const save = ['--emit', 'continuation']
const json = JSON.stringify(orders)
function direct(path: string, items: EventBatch, maxItems?: number, onError?: 'continue') {
  const run = compileGame(parse(readFileSync(root + path, 'utf8'))).prepare()
  try {
    const queue = unwrap(run.eventBuffer())
    unwrap(queue.append(items))
    const delivery = unwrap(queue.drain({ maxItems, onError }))
    return { state: run.inspect(), delivery, pending: unwrap(queue.pending()), snapshot: run.snapshot() }
  } finally {
    run.dispose()
  }
}

test('limited delivery and a resumed continuation are equivalent to an uninterrupted buffer, including waits', () => {
  const split = direct(cargo, orders, 1)
  const whole = direct(cargo, orders)
  const args = [...ship, '--limit', '1']
  const first = cli(args, 0, json).value
  assert.deepEqual(first.delivery, split.delivery)
  assert.deepEqual(first.pending, split.pending)
  assert.deepEqual(first.state, split.state)
  assert.equal(first.state.waiting, 1)
  assert.deepEqual(first.diagnostics, [])
  const exportRun = processRun([...args, ...save, '--pass-through'], stringify(orders))
  assert.equal(exportRun.status, 0, exportRun.stderr)
  const saved = JSON.parse(exportRun.stdout)
  assert.deepEqual(saved, {
    kind: 'everlight.cli-batch',
    version: 1,
    pending: split.pending,
    snapshot: split.snapshot,
  })
  const second = cli(resume, 0, exportRun.stdout).value
  assert.deepEqual(second.state, whole.state)
  assert.deepEqual(second.pending, batch())
  assert.deepEqual([...first.delivery.items, ...second.delivery.items], whole.delivery.items)
  const done = cli([...resume, ...save], 0, stringify(saved)).value
  assert.deepEqual(done.snapshot, whole.snapshot)
  assert.deepEqual(done.pending, batch())
  const run = restoreGame(done.snapshot)
  try {
    run.advanceTo(1)
    assert.equal(run.inspect().values['West.loaded'], 6)
  } finally {
    run.dispose()
  }
  const exhausted = cli([...resume, '--emit', 'delivery'], 0, JSON.stringify(done)).value
  assert.deepEqual(exhausted, { items: [], remaining: 0 })
})

test('the first delivery error retains handled diagnostics, outputs, rule and message coordinates without retry', () => {
  const directStop = direct(ferry, tickets)
  const stopped = cli([...book, ...save], 1)
  assert.equal(stopped.error.code, 'route.none')
  assert.equal(stopped.error.cause.code, 'dock.closed')
  assert.deepEqual(stopped.error, directStop.delivery.items[2].error)
  assert.deepEqual(
    stopped.locations.map((l: any) => l.file),
    [ferry, ferry],
  )
  assert.deepEqual(stopped.locations[0].source, stopped.error.path)
  const partial = stopped.observed
  assert.equal(partial.failedIndex, 2)
  assert.deepEqual(partial.inputLocations[0].source, ['items', 2])
  assert.equal(partial.inputLocations[0].file, ticketFile)
  assert.deepEqual(partial.delivery, directStop.delivery)
  assert.deepEqual(partial.pending, batch(message('sell')))
  assert.deepEqual(partial.state, directStop.state)
  assert.deepEqual(partial.diagnosticHandling, ['handled', 'handled', 'unhandled'])
  assert.equal(partial.delivery.items[1].outputs[0].name, 'redirect')
  assert.equal(partial.diagnosticLocations[0][0].file, ferry)
  assert.equal(partial.outputs, undefined)
  assert.deepEqual(partial.continuation.snapshot, directStop.snapshot)
  const next = cli(resume, 0, JSON.stringify(partial.continuation)).value
  assert.deepEqual(next.delivery.items, [{ event: 'sell', outputs: [] }])
  assert.equal(next.state.values['Counter.stock'], 3)
  assert.deepEqual(next.diagnostics, [])
  const continued = cli([...book, '--on-error', 'continue'], 1)
  assert.deepEqual(continued.error, stopped.error)
  assert.deepEqual(continued.observed.state, next.state)
  assert.deepEqual(continued.observed.delivery, direct(ferry, tickets, undefined, 'continue').delivery)
  assert.deepEqual(continued.observed.pending, batch())
  assert.equal(continued.observed.continuation, undefined)
  const report = processRun([...book, '--limit', '2', '--emit', 'delivery', '--pass-through'])
  assert.equal(report.status, 0, report.stderr)
  assert.deepEqual(cli(['validate', 'delivery', '--stdin'], 0, report.stdout).value, {
    valid: true,
    items: 2,
    errors: 0,
    remaining: 2,
    cancelled: false,
  })
})

test('resuming rechecks both checkpoint and pending bindings and attributes errors to the supplied subtree', () => {
  const bad = batch(orders, message('receive', { crates: 2, kg: 80 }, 'West'))
  const unbound = cli([...ship, '--limit', '1'], 1, stringify(bad))
  assert.equal(unbound.error.code, 'input.field')
  assert.deepEqual(unbound.locations[0].source, ['items', 2, 'value', 'kg'])
  assert.equal(unbound.observed, undefined)
  const saved = cli([...ship, '--limit', '1', ...save], 0, json).value
  const wrong = cli(resume, 1, stringify({ ...saved, pending: bad }))
  assert.deepEqual(wrong.error.path, ['items', 2, 'value', 'kg'])
  assert.deepEqual(wrong.locations[0].source, ['pending', ...wrong.error.path])
  const invalid = cli(
    resume,
    1,
    JSON.stringify({ ...saved, snapshot: { ...saved.snapshot, cursor: 4 } }),
  )
  assert.equal(invalid.error.code, 'snapshot.invalid')
  assert.deepEqual(invalid.locations[0].source, ['snapshot', ...invalid.error.path])
  const future = cli(resume, 1, stringify({ ...saved, version: 2 }))
  assert.deepEqual(future.locations[0].source, ['version'])
  const part = cli([...book, '--limit', '2', ...save], 0).value
  const fail = cli(resume, 1, JSON.stringify(part))
  assert.deepEqual(fail.locations[0].source, ['snapshot', 'game', ...fail.error.path])
  assert.deepEqual(fail.observed.inputLocations[0].source, ['pending', 'items', 0])
  const schema = cli(['get', 'schema', 'batch-continuation']).value
  assert.ok(JSON.stringify(schema).includes('everlight.cli-batch'))
})

test('SDK execution and the read-only CLI agree, preflight refuses cancellation and missing grants before IO', async () => {
  const registry = createRegistry()
  const cmd = parseArgv([...ship, '--limit', '1'], registry, 'deliver').command
  const reads: string[] = []
  const env: Environment = {
    project: '.',
    permissions: ['read', 'filesystem', 'execute'],
    read: async (file) => {
      reads.push(file)
      return readFileSync(root + file, 'utf8')
    },
    stdin: async () => {
      reads.push('-')
      return json
    },
  }
  for (const [host, code] of [
    [{ ...env, signal: AbortSignal.abort() }, 'command.cancelled'],
    [{ ...env, permissions: ['read', 'filesystem'] as const }, 'permission.denied'],
  ] as const) {
    const r = await execute(cmd, host, registry)
    assert.ok(!r.ok)
    assert.equal(r.error.code, code)
  }
  assert.deepEqual(reads, [])
  const result = await execute(cmd, env, registry)
  assert.ok(result.ok)
  assert.deepEqual(result.value, cli([...ship, '--limit', '1', '--read-only'], 0, json).value)
  assert.deepEqual(reads.sort(), ['-', cargo])
  assert.equal(cli([...ship, '--session', 'freight'], 1, json).error.code, 'context.session')
  for (const limit of ['0', '4097']) {
    assert.deepEqual(cli([...ship, '--limit', limit], 1, json).error.path, ['arguments', 'limit'])
  }
})

import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { createLiveGame } from 'everlight-engine/live'
import { startLiveHost } from '../../../scripts/live-host.mjs'
import { connectLive } from '../../../scripts/live/client.mjs'
import { transports } from '../../../scripts/live/descriptor.mjs'
import {
  build,
  hash,
  now,
  root,
  changeId,
  health,
  target,
  observeChanges,
  percentile,
  cli,
  save,
  verifyReleased,
  receipt,
  until,
  sampleSeries,
  unused,
} from './common.mjs'

// A game can only mutate at a stable tick boundary. Advance the actual engine
// to the next 60 Hz boundary, including elapsed ticks during CLI startup.
function gameClock(id) {
  const owner = createLiveGame(id, { seed: 71 })
  const start = now()
  const gates = []
  function gate(action) {
    return async (...args) => {
      const queued = now()
      const n = Math.floor(((queued - start) * 60) / 1000) + 1
      const due = start + (n * 1000) / 60
      while (now() < due) await delay(Math.max(1, due - now()))
      const tick = Math.max(n, Math.floor(((now() - start) * 60) / 1000))
      owner.execute({ operation: { kind: 'advance', tick } })
      gates.push({ queued, running: now(), tick })
      return action(...args)
    }
  }
  return { gates, owner: { ...owner, execute: gate(owner.execute), apply: gate(owner.apply) } }
}
const edits = {
  A: { op: 'replace', path: '/functions/critical/bound/rate', value: 3 },
  B: {
    op: 'replace',
    path: '/functions/scaled/body',
    value: {
      kind: 'multiply',
      left: { kind: 'local', id: 'amount' },
      right: { kind: 'add', left: { kind: 'local', id: 'rate' }, right: 1 },
    },
  },
}
async function functionEdit(host, variant, trace) {
  const hit = (i) => ({
    target: target('arena'),
    changeId: changeId(i),
    operation: { kind: 'event', id: 'hit', value: 10 },
  })
  const first = await cli(host.file, 'execute', hit(1))
  assert.deepEqual(first.value.observed.Hero, { hp: 80, power: 160 })
  const input = {
    target: target('arena'),
    changeId: changeId(2),
    baseRevision: 0,
    patch: [edits[variant]],
  }
  const change = await cli(host.file, 'apply', input)
  assert.deepEqual(change.value.observed.Hero, { hp: 80, power: 240 })
  assert.equal(change.value.callers.length, 2)
  assert.equal(change.value.revision, 1)
  const last = await cli(host.file, 'execute', hit(3))
  assert.deepEqual(last.value.observed.Hero, { hp: 50, power: 150 })
  assert.equal(last.value.hits, 2)
  assert.equal(last.value.effects.length, 1)
  const control = createLiveGame('arena', { seed: 71 })
  try {
    for (const [n, tick] of [
      [1, first.value.tick],
      [2, last.value.tick],
    ]) {
      control.execute({ operation: { kind: 'advance', tick } })
      control.execute(hit(n))
    }
    assert.deepEqual(control.observe().observed.Hero, { hp: 60, power: 120 })
    assert.equal(trace.changes.length, 3)
    const calls = [first, change, last].map(({ value, pid, start, elapsed }) => ({
      pid,
      start,
      elapsed,
      tick: value.tick,
      n: value.changeId.sequence,
      revision: value.revision,
      stateVersion: value.stateVersion,
      ...value.observed.Hero,
    }))
    return {
      calls,
      input: edits[variant],
      control: control.observe().observed.Hero,
      callers: change.value.callers,
    }
  } finally {
    control.close()
  }
}
async function oneShot(host) {
  const updates = []
  const start = now()
  const observer = await connectLive(host.file, 'ws')
  try {
    const ready = now()
    const sub = await observer.subscribe({ target: target('training') }, ({ cursor, snapshot }) =>
      updates.push([cursor, snapshot.hp]),
    )
    const first = now()
    assert.deepEqual([sub.snapshot.hp, sub.cursor], [100, 0])
    const calls = []
    for (let n = 1; n <= 30; n++) {
      const { value, pid, start, elapsed } = await cli(host.file, 'execute', health(n))
      calls.push({ ...receipt(value, n), pid, start, elapsed })
    }
    await until(() => updates.length >= 30)
    const closing = now()
    await sub.unsubscribe()
    const detached = now()
    const state = await observer.call('live.observe', { target: target('training') })
    assert.deepEqual([state.hp, state.hits, state.cursor, state.nextSequence], [70, 0, 30, 31])
    assert.deepEqual(
      updates,
      Array.from({ length: 30 }, (_, k) => [k + 1, 99 - k]),
    )
    const stop = now()
    observer.close()
    return {
      calls,
      updates,
      connect: ready - start,
      authenticated: ready - start,
      subscribe: first - ready,
      unsubscribe: detached - closing,
      close: now() - stop,
      final: [state.hp, state.cursor, state.nextSequence],
    }
  } finally {
    observer.close()
  }
}
async function trial(name, iteration) {
  const patch = name in edits
  const persistent = !patch && name !== 'cli'
  const trace = observeChanges()
  const { owner, gates } = gameClock(patch ? 'arena' : 'training')
  const begin = now()
  let worker, exit, host
  try {
    if (persistent) {
      worker = spawn(process.execPath, [resolve(import.meta.dirname, 'client.mjs')], {
        stdio: ['pipe', 'pipe', 'inherit', 'ipc'],
        timeout: 45000,
      })
      exit = once(worker, 'exit')
    }
    host = await startLiveHost({
      owners: [owner],
      listen: persistent ? [name] : ['http', 'ws'],
      observeFrame: trace.observeFrame,
      ...(name === 'stdio' ? { stdin: worker.stdout, stdout: worker.stdin } : {}),
    })
    const ready = now()
    let answer
    if (worker) {
      const reply = once(worker, 'message')
      worker.send({ file: host.file, transport: name })
      const [message] = await Promise.race([reply, exit])
      assert(message?.result, message?.failure ?? 'client exited without a report')
      answer = message.result
    } else answer = patch ? await functionEdit(host, name, trace) : await oneShot(host)
    const beforeClose = now()
    if (worker) assert.equal((await exit)[0], 0)
    const exited = now()
    assert.equal(host.inspect().subscriptions, 0)
    const before = host.inspect()
    await host.close()
    const released = now()
    const residual = await verifyReleased(host)
    assert.equal(trace.changes.length, patch ? 3 : 30)
    assert.equal(gates.length, trace.changes.length)
    const rows = trace.changes.map((event, i) => {
      const call = answer.calls[i],
        gate = gates[i]
      assert.equal(event.order, i + 1)
      assert.equal(call.n, i + 1)
      assert.equal(gate.tick, call.tick)
      assert(
        event.received <= event.accepted &&
          event.accepted <= gate.queued &&
          gate.queued <= gate.running &&
          gate.running <= event.committed,
      )
      assert.equal(event.transport, persistent ? name : 'http')
      return { ...event, ...gate, ...call }
    })
    const connections = new Set(rows.map((r) => r.link)).size
    if (persistent) assert(connections < rows.length)
    else {
      assert.equal(connections, rows.length)
      assert.equal(new Set(rows.map((r) => r.pid)).size, rows.length)
    }
    delete answer.calls
    return {
      name,
      iteration,
      seed: 71,
      hz: 60,
      hostSetup: ready - begin,
      clientExit: exited - beforeClose,
      hostRelease: released - exited,
      connections,
      ...answer,
      rows,
      before,
      residual,
    }
  } finally {
    if (worker && worker.exitCode === null) worker.kill()
    await host?.close()
  }
}
const series = sampleSeries(process.argv[2] ?? 'baseline')
const count = Number(process.env.LIVE_RUNS ?? 6)
const out = process.env.LIVE_TRIAL_DIR ?? root + '/' + series
const sha256 = await hash(build)
for (const name of process.argv.length > 3 ? process.argv.slice(3) : ['cli', ...transports, 'A', 'B']) {
  assert(['cli', ...transports, 'A', 'B'].includes(name))
  const first = Number(process.env.LIVE_FIRST ?? 1)
  for (let n = first; n < first + count; n++) {
    await unused(out + '/' + name + '-' + n + '.json')
    const result = await trial(name, n)
    const values = name in edits ? [result.rows[1]] : result.rows
    await save(out + '/' + name + '-' + n + '.json', { sha256, ...result })
    console.log(
      name,
      n,
      'host p95',
      percentile(values.map((r) => r.host)).toFixed(2),
      'caller p95',
      percentile(values.map((r) => r.elapsed)).toFixed(2),
      'connections',
      result.connections,
    )
  }
}

import assert from 'node:assert/strict'
import { createRecordingDevice } from '@everlight/rendering/device'
import type { Notice } from 'everlight-engine/execution'
import { advance, battle, skyFrames, take, tape, type Match } from '../battle'
import { valley, weather } from '../valley'
import { describe, record, type Samples } from './stats'

type Commit = ReturnType<Match['read']>
const expectedAt = (tick: number) => Math.round((tick * 1e6) / 120)
const end = tape.final

function demand(w: Match) {
  return {
    clock: 'sim',
    seq: 1,
    through: end,
    maxTurns: 1,
    inputs: [
      { scope: w.read().scope, source: ['attack'], at: tape.attackAt, revision: 1, clock: 'sim' },
    ],
  }
}

// Compare every turn, read stamp, committed state and output with the single-request replay.
// The timed sections accumulate references only. Assertions and snapshots run outside timing.
function oracle() {
  const w = battle('east')
  const commits: Commit[] = []
  w.subscribe((c) => commits.push(c))
  const { notices } = advance(w, 1, 0, end)
  assert.equal(notices.length, 60)
  assert.equal(commits.length, 60)
  for (const [i, { at, tick, state }] of commits.entries()) {
    assert.equal(i + 1, tick)
    assert.equal(at, expectedAt(tick))
    assert.equal(state.physics, tick)
    assert.equal(state.combat, Math.floor(tick / 2))
    assert.equal(state.ai, Math.floor(tick / 12))
    assert.equal(state.contacts, tick < 2 ? 0 : 2)
    assert.equal(state.attacks, tick < 2 ? 0 : 1)
    assert.equal(state.x, tick < 2 ? 1 : 2 * tick - 2)
    assert.equal(state.wind, tick < 30 ? 2 : 4)
    assert.ok(Math.abs(state.drift - (2 * at + 2 * Math.max(0, at - 250000)) / 1e6) < 1e-10)
    const tasks = ['integrate']
    if (tick % 2 === 0) tasks.push('resolve')
    if (tick % 12 === 0) tasks.push('think')
    assert.deepEqual(
      notices[i].turn.map((job) => job.work),
      tasks,
    )
    const { receipt } = notices[i]
    assert.deepEqual(receipt, { status: 'committed', warnings: [] })
  }
  const first = notices[1].turn[1].reads
  assert.deepEqual(
    [first.contacts, first.presses].map((xs) => (Array.isArray(xs) ? xs.map((s) => s.at) : [])),
    [[8333, 16667], [10000]],
  )
  const one = retained(w)
  w.dispose()
  const stepped = battle('east')
  const request = demand(stepped)
  const history = []
  for (let i = 1; i <= 60; i++) {
    assert.equal(take(stepped.nextDue('sim')), expectedAt(i))
    const turn = take(stepped.advance(request))
    assert.deepEqual(turn.notices, [notices[i - 1]])
    assert.deepEqual(stepped.read(), commits[i - 1])
    history.push(retained(stepped))
  }
  assert.deepEqual(take(stepped.advance(request)).notices, [])
  assert.deepEqual(stepped.read(), commits.at(-1))
  stepped.dispose()
  return { commits, notices, one, history }
}

function retained(w: Match) {
  const snapshot = take(w.snapshot())
  const state = snapshot.execution.state as {
    clocks: { history: unknown[][]; request: { inputs: unknown[] } }[]
  }
  const [lane] = state.clocks
  const slots = lane.history.map((v) => v.length)
  return {
    slots,
    total: slots.reduce((a, b) => a + b, 0),
    request: lane.request.inputs.length,
    stateBytes: Buffer.byteLength(JSON.stringify(state)),
    bytes: Buffer.byteLength(JSON.stringify(snapshot)),
  }
}
type Trace = ReturnType<typeof oracle>

function simulate(samples: Samples, trace: Trace, stepped: boolean) {
  const w = battle('east')
  const log: Commit[] = []
  w.subscribe((c) => log.push(c))
  const request = demand(w)
  const turns: Notice[] = []
  const start = performance.now()
  if (stepped) {
    for (let i = 0; i < 60; i++) turns.push(...take(w.advance(request)).notices)
  } else {
    const { maxTurns: _, ...batch } = request
    turns.push(...take(w.advance(batch)).notices)
  }
  record(samples, stepped ? 'budget1' : 'batch', performance.now() - start)
  assert.deepEqual(turns, trace.notices)
  assert.deepEqual(log, trace.commits)
  assert.deepEqual(take(w.advance(request)).notices, [])
  w.dispose()
}

// Isolate the cost of probing a deadline from the work when that deadline is due.
const queries = 4096
function deadline(samples: Samples) {
  const w = battle('east')
  let sum = 0
  const start = performance.now()
  for (let i = 0; i < queries; i++) sum += take(w.nextDue('sim'))!
  record(samples, 'deadline4096', performance.now() - start)
  assert.equal(sum, 8333 * queries)
  w.dispose()
}

async function display(samples: Samples, trace: Trace) {
  const w = battle('east')
  const device = createRecordingDevice()
  const start = performance.now()
  const scene = await valley(w, device, 2)
  record(samples, 'open2', performance.now() - start)
  const { binding, op, base, list, display, failures } = scene
  let previous = 0
  let simulation = 0
  let submission = 0
  const completed: number[] = [],
    parts: number[] = []
  for (const [seq, through] of skyFrames.entries()) {
    const step = performance.now()
    advance(w, seq, previous, through)
    const elapsed = performance.now() - step
    simulation += elapsed
    record(samples, 'online' + seq, elapsed)
    const request = {
      world: base,
      seq,
      time: through / 1e6,
      delta: (through - previous) / 1e6,
      views: list,
      committedThrough: through,
      cycleBudget: seq === 0 ? 0 : 1,
    }
    const before = performance.now()
    const frame = take(await display.render(request))
    const draw = performance.now() - before
    submission += draw
    record(samples, seq ? 'draw' : 'first', draw)
    assert.equal(frame.inputTick, w.read().tick)
    assert.equal(frame.execution.notices.length, 1)
    assert.equal(frame.group.views.length, 2)
    assert.equal(take(binding.pin()).stamp.revision, 1 + frame.inputTick)
    const decision = frame.group.cycles.find((c) => c.id === 'sky.make')!
    completed.push(decision.completed! + 1)
    parts.push(decision.part)
    previous = through
  }
  record(samples, 'online', simulation)
  record(samples, 'onlineAndDraw', simulation + submission)
  assert.deepEqual(w.read(), trace.commits.at(-1))
  assert.deepEqual(completed, [1, 1, 1, 1, 5, 5])
  assert.deepEqual(parts, [0, 1, 2, 3, 0, 1])
  assert.deepEqual(failures, [])
  assert.equal(op.inspect()!.evaluations, 61)
  const perViewBytes = list.map((view) =>
    view.inspect().resources.reduce((n, r) => n + r.estimatedBytes, 0),
  )
  scene.close()
  assert.deepEqual(device.live, [])
  w.dispose()
  return { perViewBytes, completed, parts, evaluations: 61 }
}

function project(samples: Samples, trace: Trace, publish: boolean) {
  const w = battle('east')
  const { op, binding, release } = weather(w, createRecordingDevice())
  const t = performance.now()
  if (publish) for (const c of trace.commits) take(binding.publish(c))
  else for (const c of trace.commits) take(op.read(c))
  record(samples, publish ? 'publish60' : 'operation60', performance.now() - t)
  const last = trace.commits.at(-1)!
  const output = take(op.read(last))
  assert.deepEqual(output.wind, [4, 0, 0])
  assert.equal(op.inspect()!.evaluations, 61)
  if (publish) {
    const frame = take(binding.pin())
    assert.equal(frame.stamp.revision, 61)
    assert.equal(take(binding.publish(last)).stamp.revision, 61)
    assert.equal(op.inspect()!.evaluations, 61)
  }
  release()
  binding.dispose()
  w.dispose()
}

export async function cpu(count: number, mode: 'cpu' | 'budget' | 'deadline') {
  const warmup = mode === 'cpu' ? 30 : 120
  const cold: Samples = {},
    samples: Samples = {}
  const importedMs = performance.now()
  const trace = oracle()
  const oracleMs = performance.now() - importedMs
  const pass = async (out: Samples) => {
    if (mode !== 'cpu') {
      if (mode === 'deadline') deadline(out)
      else simulate(out, trace, true)
      return null
    }
    deadline(out)
    simulate(out, trace, false)
    simulate(out, trace, true)
    const result = await display(out, trace)
    project(out, trace, false)
    project(out, trace, true)
    return result
  }
  const fixture = await pass(cold)
  for (let i = 0; i < warmup; i++) await pass({})
  global.gc?.()
  const before = process.memoryUsage()
  for (let i = 0; i < count; i++) await pass(samples)
  const end = process.memoryUsage()
  global.gc?.()
  const after = process.memoryUsage()
  return {
    kind: mode,
    tape,
    frames: skyFrames,
    count,
    warmup,
    fixture,
    startup: { importedMs, oracleMs },
    cold,
    summary: describe(samples),
    samples,
    memory: { before, end, after, maxRSSKiB: process.resourceUsage().maxRSS, forcedGC: !!global.gc },
    retention: { one: trace.one, history: trace.history },
    last: trace.commits.at(-1),
  }
}

// An independent oracle for the 01 probe, the 03 checkpoint stream and the joint tape.
// No scheduler, fixture, execution plan or saved-state comparator is imported.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const [trace, checkpoints, ford] = process.argv.slice(2)
const lines = (file) =>
  readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
const deadline = (tick) => Math.floor((25000 * tick + 1) / 3)
const attack = (id, at = 10000, revision = 1) => ({
  scope: { id, generation: 1 },
  source: ['attack'],
  clock: 'sim',
  at,
  revision,
})
const revision = (n) => n + Math.min(2, n) + Math.floor(n / 2)
const negatives = []
function reject(name, check, data, mutate) {
  const copy = structuredClone(data)
  mutate(copy)
  assert.throws(() => check(copy), assert.AssertionError, name)
  negatives.push(name)
}

function checkCommit(c, id, tick, generation = 1) {
  const at = deadline(tick)
  const east = id === 'east'
  const scope = { id, generation }
  const work = [['physics', 'pose']]
  if (tick <= 2) work.push(['physics', 'contact'])
  if (tick % 2 === 0) work.push(['combat', 'state'])
  const outputs = work.map((path, i) => ({
    scope,
    source: ['battle', ...path],
    clock: 'sim',
    at,
    revision: revision(tick - 1) + i + 1,
  }))
  const drift = east ? (2 * (at + Math.max(0, at - 250000))) / 1e6 : -at / 1e6
  assert(Math.abs(c.state.drift - drift) < 1e-12)
  assert.deepEqual(c, {
    scope,
    tick,
    at,
    stopped: false,
    outputs,
    state: {
      physics: tick,
      combat: Math.floor(tick / 2),
      ai: Math.floor(tick / 12),
      contacts: tick < 2 ? 0 : 2,
      attacks: Number(tick >= 2),
      x: tick + (east ? Math.max(0, tick - 2) : 0),
      wind: east ? (at >= 250000 ? 4 : 2) : -1,
      slippery: east && tick >= 2,
      speed: east && tick >= 2 ? 2 : 1,
      at,
      drift: c.state.drift,
    },
  })
}

// With continuously eligible ties the answer is a slice of a fixed infinite ring.
// For the few non-uniform probes the contract gives a fixed prefix before draining.
const pair = ['east', 'west']
const interrupt = [1000000, 16667]
const intervals = {
  hidden: interrupt,
  paused: interrupt,
  background: interrupt,
  gap: [500000, 0],
  residual: [8000],
  time: [100000],
}
const normal = Array.from({ length: 60 }, (_, i) => deadline(2 * (i + 1)) - deadline(2 * i))
const scenarios = [
  ...[0, 1, 2, 3, 4].map((cap) => ['base', cap, pair]),
  ...[3, 4].map((cap) => ['reverse', cap, ['west', 'east']]),
  ['rename', 3, ['a', 'b']],
  ['rename', 3, ['z', 'b']],
  ['three', 4, ['a', 'b', 'c']],
  ['priority', 3, pair],
  ['hidden', 3, pair],
  ['background', 3, pair],
  ['paused', 3, pair],
  ['gap', undefined, pair],
  ['residual', undefined, pair],
  ['time', undefined, pair],
]
function schedule(row, [name, cap, ids]) {
  assert.deepEqual([row.name, row.cap, row.ids], [name, cap, ids])
  const supplied = intervals[name] ?? normal
  assert.equal(row.frames.length, supplied.length)
  const ring = ids.toSorted()
  const state = Object.fromEntries(
    ids.map((id) => [id, { steps: 0, elapsed: 0, through: -1, seq: 0, deferred: 0 }]),
  )
  let cursor = 0
  let spread = 0
  for (const [i, frame] of [...row.frames, row.flush, row.again].entries()) {
    const draining = i >= row.frames.length
    const interrupted = supplied === interrupt
    const us = supplied[i] ?? 0
    assert.equal(frame.us, us)
    const maxSteps = name === 'gap' ? i : cap
    const limits = maxSteps === undefined ? {} : { maxSteps }
    assert.deepEqual(frame.limits, draining ? {} : name === 'time' ? { budgetMs: 3 } : limits)
    const active = (id) => !(interrupted && i === 0 && id === 'west')
    const due = (id) => active(id) && deadline(state[id].steps + 1) <= state[id].elapsed
    function close(s) {
      if (deadline(s.steps + 1) > s.through && s.elapsed > s.through) {
        s.through = s.elapsed
        s.seq++
      }
    }
    const eligible = new Set()
    for (const id of ids) {
      if (active(id) || name === 'background') {
        state[id].elapsed += us
        close(state[id])
      }
      if (due(id)) eligible.add(id)
    }
    const turns = []
    const limit = draining ? Infinity : name === 'time' ? 2 : (maxSteps ?? Infinity)
    while (turns.length < limit && ids.some(due)) {
      let id
      if (name === 'priority') id = !draining && turns.length !== 1 ? 'west' : 'east'
      else {
        do id = ring[cursor++ % ring.length]
        while (!due(id))
      }
      assert(due(id))
      const s = state[id]
      const n = ++s.steps
      const work = ['integrate']
      if (n % 2 === 0) work.push('resolve')
      if (n % 12 === 0) work.push('think')
      turns.push({ id, at: deadline(n), seq: s.seq, work })
      close(s)
    }
    assert.deepEqual(frame.turns, turns, name + ' frame ' + i)
    const clocks = ids.map((id) => {
      const s = state[id]
      const { elapsed, steps } = s
      const position = deadline(steps)
      s.deferred = eligible.has(id) && !turns.some((t) => t.id === id) ? s.deferred + 1 : 0
      return {
        elapsed,
        steps,
        position,
        lag: elapsed - position,
        deferred: s.deferred,
        next: !active(id) && name === 'paused' ? null : deadline(steps + 1),
        visible: active(id) || name === 'paused',
      }
    })
    assert.deepEqual(frame.clocks, clocks)
    if (!draining) {
      const counts = clocks.map((c) => c.steps)
      spread = Math.max(spread, Math.max(...counts) - Math.min(...counts))
      if (i === row.frames.length - 1) assert.deepEqual(row.before, clocks)
    }
  }
  assert.equal(row.maxSpread, spread)
  assert.equal(row.extra, row.flush.turns.length)
  assert.equal(row.commits.length, ids.length)
  for (const [index, id] of ids.entries()) {
    assert.equal(row.commits[index].length, state[id].steps)
    row.commits[index].forEach((c, j) => checkCommit(c, id, j + 1))
  }
  return row.commits.flat().length
}

function checkWorld(saved, id, tick, through) {
  const scope = { id, generation: 1 }
  const [clock] = saved.execution.state.clocks
  const done = deadline(tick + 1) > through
  assert.deepEqual(
    [saved.execution.scope, saved.tick, saved.at, saved.revision, clock.done],
    [scope, tick, deadline(tick), revision(tick), done],
  )
  assert.deepEqual(clock.request, {
    scope,
    clock: 'sim',
    through,
    seq: 1,
    cuts: {},
    inputs: through < 10000 ? [] : [attack(id)],
  })
  assert.equal(clock.position, done ? through : tick ? deadline(tick) : -1)
  assert.deepEqual(
    clock.counters.map(({ run, last, due }) => [run, last, due]),
    [1, 2, 12].map((period) => {
      const n = Math.floor(tick / period)
      return [n, n ? deadline(period * n) : -1, deadline(period * (n + 1))]
    }),
  )
}

function checkPrefix(saved, tick) {
  assert.deepEqual(saved.cursors, { virtual: [[0, 'east']], realtime: [] })
  assert.deepEqual([saved.calls, saved.attempts, saved.entries.length], [tick, tick, 1])
  const { timing, inputs, world } = saved.entries[0]
  assert.deepEqual(
    [timing.steps, timing.seq, timing.through, timing.position, timing.elapsed],
    [tick, 1, 500000, deadline(tick), 500000],
  )
  assert.deepEqual(inputs, {
    open: [],
    blocked: false,
    watermarks: [attack('east')],
    unread: tick === 1 ? [attack('east')] : [],
    recent: tick === 1 ? [] : [attack('east')],
  })
  checkWorld(world, 'east', tick, 500000)
}

function checkResume(row, [through, maxTurns]) {
  const n = through === 8000 ? 0 : maxTurns
  const count = through === 8000 ? 0 : 6 - n
  assert.deepEqual(
    [row.name, row.through, row.maxTurns, row.tick, row.registered, row.resumed],
    ['saved', through, maxTurns, n, 'world.owner', count],
  )
  checkWorld(row.saved, 'p', n, through)
  for (const [k, list] of [row.original, row.restored].entries()) {
    assert.equal(list.length, count)
    list.forEach((c, i) => checkCommit(c, 'p', i + n + 1, k + 1))
  }
}

function checkFord(commands, commits) {
  const { scope, clock, offers, originUs } = read(new URL('./integration-input.json', import.meta.url))
  const accepted = new Map()
  const consumed = Array.from({ length: 125 }, () => [])
  assert.equal(commands.length, offers.length)
  for (const [i, [, rawUs, port, rev, body]] of offers.entries()) {
    const rawId = i + 1
    const at = rawUs - originUs
    const key = port + '/' + rev
    const stamp = { scope, clock, at, source: [port], revision: rev }
    const duplicate = accepted.has(key)
    assert.deepEqual(commands[i], {
      rawId,
      rawUs,
      body,
      stamp,
      status: duplicate ? 'duplicate' : 'accepted',
    })
    if (duplicate) assert.deepEqual({ body, stamp }, accepted.get(key))
    else {
      accepted.set(key, { body, stamp })
      const period = port === 'drive' ? 1 : 2
      let tick = period
      while (deadline(tick) < at) tick += period
      consumed[tick].push(rawId)
    }
  }
  assert.equal(commits.length, consumed.length)
  for (const [tick, c] of commits.entries())
    assert.deepEqual([c.scope, c.tick, c.at, c.consumed], [scope, tick, deadline(tick), consumed[tick]])
  return consumed.flat()
}

const rows = lines(trace)
assert.equal(rows.length, 29)
const commits = scenarios.map((scenario, i) => schedule(rows[i], scenario)).reduce((a, b) => a + b)
for (const [i, at] of [49999, 50000, 50001, 999999, 1000000, 1000001].entries()) {
  let n = 2
  while (deadline(n) < at) n += 2
  assert.deepEqual(rows[17 + i], {
    name: 'edge',
    at,
    first: deadline(n),
    replay: 0,
    changed: 'execution.request',
    late: 'execution.lateInput',
  })
}
assert.deepEqual(rows[23].presses, [attack('p', 50000), attack('p', 50000, 2)])
assert.deepEqual(rows[24], {
  name: 'pending',
  wrongClock: 'execution.source',
  wrongScope: 'execution.source',
  pending: 'execution.pending',
  changed: 'execution.request',
  turns: 6,
  repeated: 'ok',
})
const saves = [
  [8000, 1],
  [50000, 0],
  [50000, 1],
  [50000, 6],
]
saves.forEach((s, i) => checkResume(rows[25 + i], s))
const prefixes = read(checkpoints)
assert.equal(prefixes.length, 60)
prefixes.forEach((s, i) => checkPrefix(s, i + 1))
const commands = lines(join(ford, 'commands.jsonl'))
const fordCommits = lines(join(ford, 'commits.jsonl'))
const consumed = checkFord(commands, fordCommits)
reject(
  'budget-3 bias',
  (row) => schedule(row, scenarios[3]),
  rows[3],
  (row) => {
    for (const f of row.frames)
      f.turns.forEach((t, i) => {
        t.id = pair[i % 2]
      })
  },
)
reject(
  'missing input',
  (rows) => checkFord(rows, fordCommits),
  commands,
  (rows) => rows.splice(2, 1),
)
reject(
  'accepted but not consumed',
  (rows) => checkFord(commands, rows),
  fordCommits,
  (rows) => {
    rows[120].consumed = []
  },
)
reject(
  'saved cursor',
  (s) => checkPrefix(s, 23),
  prefixes[22],
  (s) => {
    s.cursors.virtual[0][1] = 'west'
  },
)
reject(
  'stale notification',
  (row) => checkResume(row, saves[2]),
  rows[27],
  (row) => {
    row.restored[0].outputs[0].scope.generation = 1
  },
)
console.log(
  JSON.stringify({ traces: rows.length, commits, checkpoints: prefixes.length, consumed, negatives }),
)

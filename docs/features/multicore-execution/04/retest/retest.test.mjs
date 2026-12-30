// Offline only. No engine calls, no clock sampling and no campaign writes.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { actual, keyOf, slots, route, schedule, node, seed, isControl, details } from './schedule.mjs'
import { competition, parseProcesses, safe, windowState, armHealth } from './environment.mjs'
import { checkResult, reference, verifyArms, ns } from './evidence.mjs'
import { writer, save, load, journal, resumable, tally, timeLeft, maxEnd } from './journal.mjs'
import { adapt } from './prepare.mjs'
const point = {
  at: '2026-12-29T15:52:35Z',
  power: "Now drawing from 'AC Power'",
  thermal: ['thermal warning level', 'performance warning level', 'CPU power status']
    .map((k) => 'Note: No ' + k + ' has been recorded')
    .join('\n'),
}
const clock = { consecutive: Array(8192).fill(200), empty: Array(8192).fill(100) }
function counters(t, busy = 2) {
  return {
    ms: t,
    at: Date.parse(point.at) + t,
    busy: busy * t,
    idle: (10 - busy) * t,
    user: t * 1000,
    system: 0,
    cores: 10,
  }
}
const window = {
  counters: Array.from({ length: 6 }, (_, i) => counters(i * 1000, 3)),
  competitors: { node: 0, build: 0, render: 0 },
  load: [10, 9, 10],
  point,
}
const good = (slot, ok = true) => {
  const value = ok ? 1 : 1.2
  return {
    no: slot.no,
    block: slot.block,
    order: slot.order,
    health: 'clear',
    lo: [value * 100, 100],
    hi: [value * 100, 100],
  }
}
function all(outcome) {
  const rows = []
  for (;;) {
    const { next } = route(rows)
    if (!next) return { rows, ...route(rows) }
    rows.push({ ...good(next), ...outcome(next) })
  }
}
function pairFor(slot) {
  const doc = reference(slot.id)
  const p = { order: slot.order, audit: doc.audit }
  for (const label of slot.order) {
    const side = actual(slot, label)
    p[label] = { ...doc.pairs[0][side], actual: side }
  }
  return structuredClone(p)
}
test('the seeded 300 slots balance both orders, randomize the first and never recycle Chrome', () => {
  assert.deepEqual(slots, schedule(seed))
  assert.notDeepEqual(slots, schedule(seed + '1'))
  assert.equal(slots.length, 300)
  assert.deepEqual(
    ['P0', 'P1', 'P2', 'P3'].map((stage) => slots.filter((s) => s.stage === stage).length),
    [40, 66, 184, 10],
  )
  for (let i = 0; i < slots.length; i += 2) {
    const [x, y] = slots.slice(i, i + 2)
    assert.equal(x.block, y.block)
    assert.equal(keyOf(x), keyOf(y))
    assert.notEqual(x.order, y.order)
    assert.equal(x.no, i + 1)
    assert.equal(y.no, i + 2)
  }
  assert.equal(new Set(slots.filter((s, i) => i % 2 === 0).map((s) => s.order)).size, 2)
})
test('all adverse controls stop after 16, no products or diagnostic pairs', () => {
  const { rows, states } = all((slot) => good(slot, false))
  assert.equal(rows.length, 16)
  assert.deepEqual(Object.values(states), Array(4).fill('unstable'))
  assert.throws(() => route([rows[1]]))
  assert.throws(() => route([...rows, rows[0]]))
})
test('all clear controls, five clear product misses plus both diagnostic orders spend exactly 300', () => {
  const { rows, states } = all((slot) => good(slot, isControl(slot.role)))
  assert.equal(rows.length, 300)
  assert.equal(Object.values(states).filter((x) => x === 'miss').length, 5)
  assert.equal(Object.values(states).filter((x) => x === 'recorded').length, 5)
  assert.throws(() => route([...rows, rows.at(-1)]))
})
test('both small village controls are necessary for P1, an independent P2 can still pass', () => {
  const { rows, states } = all((slot) => good(slot, slot.id !== 'sync-10-0'))
  assert(!rows.some((row) => slots[row.no - 1].stage === 'P1'))
  assert.equal(Object.values(states).filter((s) => s === 'pass').length, 3)
  assert(!rows.some((row) => slots[row.no - 1].stage === 'P3'))
})
test('five unresolved pairs spent per order prevent an early verdict or a fresh trace', () => {
  const result = all((slot) =>
    isControl(slot.role) ? good(slot) : { health: 'unknown', lo: [0, 1], hi: [1, 0] },
  )
  assert.equal(result.rows.length, 60 + 5 * 10)
  assert.equal(Object.values(result.states).filter((s) => s === 'inconclusive').length, 5)
})
test('the host gets at most twelve windows, requiring two consecutive passes', () => {
  const noisy = { ...window, competitors: { ...window.competitors, build: 1 } }
  const failed = Array(12).fill(noisy)
  assert.equal(windowState(failed), 'busy')
  assert.equal(windowState([...failed.slice(0, 10), window, window]), 'ready')
  assert.equal(windowState([window, noisy, window]), 'wait')
  assert.throws(() => windowState([...failed, window]))
  assert.throws(() => windowState([window, window, noisy]))
  assert.throws(() => safe({ ...point, power: 'battery' }))
  assert.throws(() => safe({ ...point, thermal: 'warning' }))
  const spike = structuredClone(window)
  spike.counters[2].busy++
  assert.equal(windowState([window, spike]), 'wait')
})
test('PID reuse, rendering and descendants at the 20 percent boundary', () => {
  const rows = parseProcesses(
    [
      '10 1 Wed Dec 30 00:00:00 2026 25.0 /bin/node',
      '20 10 Wed Dec 30 00:00:01 2026 22.0 /bin/node',
      '30 1 Wed Dec 30 00:00:03 2026 20.0 /bin/node',
      '40 1 Wed Dec 30 00:00:04 2026 19.9 /bin/esbuild',
      '50 1 Wed Dec 30 00:00:05 2026 21.0 /Applications/Demo Helper (Renderer)',
    ].join('\n'),
  )
  assert.deepEqual(competition(rows, [rows[0]]), { node: 1, render: 1, build: 0 })
  assert.throws(() => competition(rows, [{ pid: 10, birth: rows[0].birth + 1000 }]))
  assert.throws(() => parseProcesses('bad row'))
})
test('a 350 ms burst cannot be hidden by an idle remainder and a missing window cannot qualify', () => {
  const a = { before: point, after: point, start: counters(0), end: counters(350, 9) }
  assert.equal(armHealth(a), 'unknown')
  a.padded = { ...counters(1000), busy: 3150, idle: 6850, user: 350000 }
  assert.equal(armHealth(a), 'busy')
  a.padded.system = -1
  assert.equal(armHealth(a), 'unknown')
})
test('the adapter touches one outer call only and preserves the old timer', () => {
  const text = 'const data = await arm(side5);\nconst delta = us(now()-begin);'
  assert.equal(
    adapt(text, false),
    'const data = await globalThis.aaProbe.measure(side5,arm);\nconst delta = us(now()-begin);',
  )
  assert.throws(() => adapt(text + text, false))
  assert.throws(() => adapt('missing', false))
})
test('the archived arm contract accepts every role and rejects mutations in execution or placement', () => {
  for (const c of node)
    for (const role of [...c.controls.map((side) => side + side), 'AB', 'trace']) {
      const slot = slots.find((x) => x.id === c.id && x.role === role)
      const pair = pairFor(slot)
      verifyArms(slot, pair)
      pair.B.actual = pair.B.actual === 'B' ? 'A' : 'B'
      assert.throws(() => verifyArms(slot, pair))
    }
  for (const [kind, mutate] of [
    ['worldProfile', (b) => b.timing[20].packets.shift()],
    ['worldProfile', (b) => b.timing[84].packets[0][2]++],
    ['worldProfile', (b) => b.commits[24]++],
    ['worldProfile', (b) => (b.placement.owners[0].slot = 99)],
    ['worldProfile', (b) => b.stopped.alive++],
    ['auto', (b) => b.summaries[1][0][2]++],
    ['auto', (b) => b.proof.grid++],
    ['auto', (b) => (b.selection.reason = 'measured')],
    ['worldAuto', (b) => (b.placement.reason = 'measured')],
    ['sync', (b) => b.ticks[17]++],
    ['fallback', (b) => (b.selection.excluded.reason = 'disabled')],
  ]) {
    const slot = slots.find((x) => details(x.id).cfg.kind === kind && x.role === 'AB')
    const pair = pairFor(slot)
    mutate(pair.B)
    assert.throws(() => verifyArms(slot, pair))
  }
})
test('pre/post clock and recorded nanoseconds must both match the unrounded arm evidence', () => {
  const slot = slots[0]
  const pair = pairFor(slot)
  const arms = Object.fromEntries(
    [...slot.order].map((k, i) => [
      k,
      {
        before: point,
        after: point,
        choice: 'A',
        start: counters(1000 * i),
        end: counters(1000 * (i + 1)),
      },
    ]),
  )
  const r = {
    after: point,
    pair,
    arms,
    ns: { A: ns(pair.A.elapsed), B: ns(pair.B.elapsed) },
    postClock: clock,
  }
  assert.equal(checkResult(slot, r, clock).guard, 200)
  assert.throws(() => checkResult(slot, r, { ...clock, empty: Array(8192).fill(251) }))
  r.ns.B[0]++
  assert.throws(() => checkResult(slot, r, clock))
})
test('write-once receipts and a durable pending charge survive abrupt process death', () => {
  const dir = mkdtempSync(join(tmpdir(), 'everlight-retest-'))
  const module = new URL('./journal.mjs', import.meta.url)
  const result = spawnSync(process.execPath, [
    '--input-type=module',
    '-e',
    'import {writer,save} from ' +
      JSON.stringify(module.href) +
      ';const dir=' +
      JSON.stringify(dir) +
      ';const append=writer(dir);append("pending",{no:1,ref:save(dir,"before-1",{test:true})});process.kill(process.pid,"SIGKILL")',
  ])
  assert.equal(result.signal, 'SIGKILL', result.stderr.toString())
  const events = journal(dir)
  assert.equal(tally(events).length, 1)
  assert.throws(() => resumable(events))
  assert.throws(() => tally([...events, ...events]))
  assert.equal(load(dir, events[0].ref).test, true)
  assert.throws(() => save(dir, 'before-1', {}))
  writeFileSync(join(dir, 'before-1.json.gz'), 'altered')
  assert.throws(() => journal(dir))
})
test('resume preserves the original deadline, accepts only a complete block and rejects a changed order', () => {
  const events = slots.slice(0, 2).flatMap((s) => [
    { kind: 'pending', no: s.no },
    { kind: 'complete', no: s.no, row: good(s) },
  ])
  assert.throws(() => resumable(events.slice(0, 2)))
  assert.equal(resumable(events).next.no, 3)
  assert.throws(() => resumable([...events, { kind: 'closed' }]))
  assert(!timeLeft(0, slots[0], maxEnd(0) - 1))
  assert.equal(maxEnd(0), 10200000)
  const reversed = structuredClone(events)
  reversed[3].row.order = reversed[1].row.order
  assert.throws(() => resumable(reversed))
})

// These trials exist only in a temporary directory. They combine old arm
// shapes with deterministic synthetic clocks and during-arm contention.
import { replay } from './replay.mjs'
import { registered, registration, baseline, build, hash, archive } from './schedule.mjs'
import { nameOf } from './evidence.mjs'
function mockHost() {
  const dir = mkdtempSync(join(tmpdir(), 'everlight-retest-replay-'))
  const doc = registered()
  // Keep journal events on the fixture clock even after the real deadline.
  const record = writer(dir)
  let at = Date.parse(point.at)
  const append = (kind, payload) => record(kind, { ...payload, at: at++ })
  const { chrome, ...machine } = baseline.machine
  const identity = { pid: 123, birth: 1, parent: 1 }
  const session = {
    head: baseline.revision,
    tree: build.tree,
    build: build.source,
    lockfile: baseline.lockfile.sha256,
    conditionSet: hash(join(archive, 'conditions.mjs')),
    machine: { ...machine, cores: 10, v8: '13.6.233.17-node.50', args: ['--expose-gc'] },
    identity,
    origin: 1,
  }
  const boot = append('open', { registration: hash(registration), start: Date.parse(point.at), session })
  append('host', { ref: save(dir, 'host', { point, clock }) })
  const ready = (no) => {
    for (let i = 0; i < 2; i++) append('window', { no, w: window })
  }
  const busy = (no) => {
    for (let i = 0; i < 12; i++) append('window', { no, w: { ...window, load: [11, 9, 10] } })
    append('halt', { no, reason: 'busy' })
  }
  const prepare = (slot) => {
    const no = slot.no
    const request = append('request', { no, supervisor: identity })
    const name = nameOf(slot)
    append('setup', {
      no,
      start: point,
      meta: {
        ...session,
        origin: request.at,
        name,
        hashes: doc.bundles[name].hashes,
        cfg: details(slot.id).cfg,
        identity: { parent: identity.pid, pid: 5000 + no, birth: 1 },
      },
    })
    append('prepared', { no, point })
  }
  const complete = (slot) => {
    const no = slot.no
    ready(no)
    append('calibration', { no, ref: save(dir, 'before-' + no, { before: point, slot, clock }) })
    const pending = append('pending', { no })
    const pair = pairFor(slot)
    const arms = Object.fromEntries(
      [...slot.order].map((k, i) => [
        k,
        {
          choice: actual(slot, k),
          before: point,
          after: point,
          start: { ...counters(1000 * i, 6), at: pending.at },
          end: { ...counters(1000 * i + 1000, 6), at: pending.at },
        },
      ]),
    )
    const record = {
      after: point,
      pair,
      arms,
      postClock: clock,
      ns: { A: ns(pair.A.elapsed), B: ns(pair.B.elapsed) },
    }
    const row = checkResult(slot, record, clock)
    append('complete', { no, row, ref: save(dir, 'result-' + no, record) })
    return row
  }
  const verify = () => replay(journal(dir), doc, dir)
  return { dir, ready, busy, append, prepare, complete, verify, doc }
}
test('zero-charge stops before and after setup retain all twelve windows without any rerun', () => {
  for (const n of [0, 1]) {
    const h = mockHost()
    if (n) {
      h.ready(0)
      h.append('ready')
      h.prepare(slots[0])
    }
    h.busy(n)
    const result = h.verify()
    assert.equal(result.rows.length, 0)
    assert.deepEqual(result.stop, { no: n, reason: 'busy' })
    assert.equal(result.checks.at(-1).windows.length, 12)
    h.append('ready')
    assert.throws(h.verify)
  }
})
test('replay reconstructs a whole halted campaign and rejects an altered result, pid or slot', () => {
  const h = mockHost()
  h.ready(0)
  h.append('ready')
  const rows = []
  for (let i = 0; i < 16; i++) {
    const slot = route(rows).next
    h.prepare(slot)
    rows.push(h.complete(slot))
  }
  const { states, next } = route(rows)
  assert.equal(next, null)
  h.append('closed', { states })
  assert.deepEqual(h.verify().rows, rows)
  for (const mutate of [
    (events) => (events.find((e) => e.kind === 'pending').at = maxEnd(events[0].start)),
    (events) => events.find((e) => e.kind === 'complete').row.guard++,
    (events) => events.find((e) => e.kind === 'pending').no++,
    (events) => (events.filter((e) => e.kind === 'setup')[1].meta.identity.pid = 5001),
    (events) => (events[0].registration = 'stale'),
    (events) =>
      events.splice(
        events.findIndex((e) => e.kind === 'prepared'),
        1,
      ),
  ]) {
    const events = journal(h.dir)
    mutate(events)
    assert.throws(() => replay(events, h.doc, h.dir))
  }
})

// Replay costs and eligibility from the append-only journal, not from totals
// or the set of files that happened to finish. Works without the engine.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { clockGuard, remaining } from '../../02/measurement/model.mjs'
import { archive, registration, hash, baseline, build, route, node, find } from './schedule.mjs'
import { checkDevice, checkIdentity, checkResult } from './evidence.mjs'
import { safe, windowState } from './environment.mjs'
import { load, maxEnd, tally, timeLeft } from './journal.mjs'

export function replay(events, doc, dir, terminal = true) {
  const rows = [],
    receipts = [],
    processes = new Set(),
    checks = []
  let index = 0,
    supervisor,
    stop
  const start = events[0].start
  assert.equal(start, Date.parse('2026-12-29T15:52:35Z'), 'changed budget origin')
  assert(Number.isSafeInteger(start) && start <= events[0].at)
  function next(kind, no) {
    const e = events[index++]
    assert.equal(e?.kind, kind, 'event ' + index + ' expected ' + kind)
    if (no !== undefined) assert.equal(e.no, no)
    return e
  }
  function register(m) {
    assert(m.origin > 0 && m.identity.pid > 0 && m.identity.birth > 0)
    const id = m.identity.pid + '/' + m.identity.birth
    assert(!processes.has(id), 'process reused')
    processes.add(id)
    assert.equal(m.head, baseline.revision)
    assert.equal(m.tree, build.tree)
    assert.equal(m.build, build.source)
    assert.equal(m.lockfile, baseline.lockfile.sha256)
    assert.equal(m.conditionSet, hash(join(archive, 'conditions.mjs')))
    checkDevice(m.machine)
  }
  function halt(no, reason) {
    const e = next('halt', no)
    assert.equal(e.reason, reason)
    stop = { no, reason }
    return false
  }
  function checkWindows(no) {
    const windows = []
    while (windowState(windows) === 'wait') windows.push(next('window', no).w)
    const status = windowState(windows)
    checks.push({ no, windows, status })
    return status === 'ready' || halt(no, 'busy')
  }
  const boot = next('open')
  register(boot.session)
  assert.equal(boot.registration, hash(registration))
  supervisor = boot.session.identity
  const host = load(dir, next('host').ref)
  safe(host.point)
  if (!clockGuard(host.clock)) halt(0, 'clock')
  else if (checkWindows(0)) next('ready')
  while (!stop && index < events.length) {
    const { next: slot, partial, states } = route(rows)
    if (!slot) {
      assert.deepEqual(next('closed').states, states)
      stop = { reason: 'exhausted', no: null }
      break
    }
    if (events[index].kind === 'resume') {
      assert(!partial && events[index - 1].kind === 'complete')
      const e = next('resume')
      register(e.session)
      supervisor = e.session.identity
    }
    const no = slot.no
    if (events[index].kind === 'halt') {
      const now = events[index].at
      assert((!partial && !timeLeft(start, slot, now)) || now >= maxEnd(start))
      halt(no, 'time')
      break
    }
    const request = next('request', no)
    assert.deepEqual(request.supervisor, supervisor)
    const setup = next('setup', no)
    register(setup.meta)
    checkIdentity(setup.meta, slot, doc)
    assert.equal(setup.meta.identity.parent, supervisor.pid)
    assert(setup.meta.origin >= request.at - 1)
    safe(setup.start)
    const prepared = next('prepared', no)
    safe(prepared.point)
    if (!checkWindows(no)) break
    const calibration = next('calibration', no)
    const pre = load(dir, calibration.ref)
    assert.deepEqual(pre.slot, slot)
    safe(pre.before)
    if (!clockGuard(pre.clock)) {
      halt(no, 'clock')
      break
    }
    if (events[index]?.kind === 'halt') {
      assert(events[index].at >= maxEnd(start))
      halt(no, 'time')
      break
    }
    const pending = next('pending', no)
    assert(pending.at < maxEnd(start))
    const end = next('complete', no)
    const record = load(dir, end.ref)
    const row = checkResult(slot, record, pre.clock)
    assert.deepEqual(row, end.row)
    assert(pending.at <= record.arms[slot.order[0]].start.at)
    assert(record.arms[slot.order[1]].end.at < maxEnd(start))
    assert(Date.parse(record.after.at) <= end.at)
    rows.push(row)
    receipts.push({ slot, row, request, setup, prepared, calibration, pre, pending, end, record })
  }
  assert.equal(index, events.length, 'extra events after termination')
  assert.equal(tally(events).length, rows.length, 'missing receipt')
  if (terminal) assert(stop, 'unfinished host')
  else assert(!stop, 'host already terminal')
  const balances = {}
  for (const c of node) {
    const spent = receipts
      .filter((x) => x.slot.id === c.id)
      .map(({ slot }) => ({ id: String(slot.no), role: slot.role, state: 'complete' }))
    balances[c.id] = remaining(find(c.id), doc.history[c.id].prior, spent)
  }
  return { rows, receipts, host, checks, stop, balances, ...route(rows) }
}

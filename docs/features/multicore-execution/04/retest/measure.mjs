// Only this entry point can spend the registered Node pairs. The host and
// every pair share the same wall deadline, never a fresh budget on resume.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { reserve } from '../followup/environment.mjs'
import { inputId } from '../identity.mjs'
import { clockGuard } from '../../02/measurement/model.mjs'
import {
  data,
  root,
  work,
  archive,
  here,
  hash,
  registration,
  registered,
  read,
  details,
  baseline,
  build,
  slots,
  route,
} from './schedule.mjs'
import { journal, writer, save, tally, timeLeft, maxEnd, resumable } from './journal.mjs'
import {
  machine,
  stamp,
  safe,
  identify,
  calibrate,
  preflight,
  observe,
  windowState,
} from './environment.mjs'
import { checkResult, reference, ns, nameOf, checkIdentity, measuredClock } from './evidence.mjs'
import { replay } from './replay.mjs'

const startTime = Date.parse('2026-12-29T15:52:35Z')
const runner = join(here, 'measure.mjs')
const parentLock = join(work, '../active.lock')
function identity() {
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  const tree = inputId(root)
  const lockfile = hash(join(root, 'package-lock.json'))
  assert.equal(head, baseline.revision)
  assert.equal(tree, build.tree)
  assert.equal(lockfile, baseline.lockfile.sha256)
  return {
    head,
    tree,
    lockfile,
    build: build.source,
    conditionSet: hash(join(archive, 'conditions.mjs')),
    machine: machine(),
    identity: identify(),
    origin: performance.timeOrigin,
  }
}
async function guard(identities, append, no) {
  const state = await preflight(identities, (w) => {
    append('window', { no, w })
    console.log(
      'window',
      no,
      'idle minimum',
      Math.min(
        ...w.counters.slice(1).map((b, i) => {
          const a = w.counters[i]
          return (b.idle - a.idle) / (b.idle - a.idle + b.busy - a.busy)
        }),
      ).toFixed(3),
      'load',
      w.load[0],
      w.competitors,
    )
  })
  if (state !== 'ready') {
    append('halt', { no, reason: 'busy' })
    console.log('Host stopped at preflight limit', no)
    return false
  }
  return true
}
function verifyArtifacts(reg, name) {
  const { hashes } = reg.bundles[name]
  for (const [k, digest] of Object.entries(hashes))
    assert.equal(hash(join(work, name, k + '.mjs')), digest)
  return hashes
}
async function child(doc, no) {
  const events = journal()
  const append = writer(data, events)
  const request = events.at(-1)
  const slot = slots[no - 1]
  assert.equal(request.kind, 'request')
  assert.equal(request.no, no)
  assert.equal(read(parentLock).pid, process.ppid)
  assert.equal(request.supervisor.pid, process.ppid)
  assert.equal(events[0].registration, hash(registration))
  assert.equal(events[0].start, startTime)
  assert(Date.now() < maxEnd(startTime))
  assert(!events.some((e) => ['halt', 'closed', 'fault'].includes(e.kind)))
  const completed = events.filter((e) => e.kind === 'complete').map((e) => e.row)
  assert.equal(tally(events).length, completed.length)
  assert.equal(route(completed).next?.no, no)
  assert.equal(windowState(events.filter((e) => e.kind === 'window' && !e.no).map((e) => e.w)), 'ready')
  const start = stamp()
  const record = {}
  try {
    safe(start)
    const name = nameOf(slot)
    const meta = { ...identity(), name, hashes: verifyArtifacts(doc, name), cfg: details(slot.id).cfg }
    checkIdentity(meta, slot, doc)
    assert.equal(meta.identity.parent, request.supervisor.pid)
    reference(slot.id)
    append('setup', { no, meta, start })
    const mod = await import(pathToFileURL(join(work, name, 'main.mjs')))
    const run = await mod.setup({
      ...meta.cfg,
      build: build.source,
      host: meta.machine.node,
      platform: 'node',
      pilot: false,
    })
    const point = stamp()
    safe(point)
    append('prepared', { no, point })
    if (!(await guard([request.supervisor, meta.identity], append, no))) return
    const before = stamp()
    safe(before)
    const clock = calibrate()
    const ref = save(data, 'before-' + no, { slot, before, clock })
    append('calibration', { no, ref })
    if (!clockGuard(clock)) {
      append('halt', { no, reason: 'clock' })
      console.log('Pre-pair clock insufficient', measuredClock(clock))
      return
    }
    if (Date.now() >= maxEnd(startTime)) {
      append('halt', { no, reason: 'time' })
      return
    }
    // No estimates, inspection of the run or setup work between charge and execution.
    append('pending', { no })
    await observe(slot, meta.cfg, run, record)
    record.postClock = calibrate()
    record.after = stamp()
    record.ns = { A: ns(record.pair.A.elapsed), B: ns(record.pair.B.elapsed) }
    const checked = JSON.parse(JSON.stringify(record))
    const row = checkResult(slot, checked, clock)
    assert(Date.now() < maxEnd(startTime), 'time')
    const result = save(data, 'result-' + no, checked)
    append('complete', { no, ref: result, row })
    console.log(
      'complete',
      no,
      slot.id,
      slot.role,
      slot.block,
      slot.order,
      row.health,
      'guard ns',
      row.guard,
      'ratio',
      (row.raw[0] / row.raw[1]).toFixed(5),
    )
  } catch (error) {
    const ref = save(data, 'failure-' + no, { record, error: String(error.message), when: Date.now() })
    append('fault', { no, reason: error.message.slice(0, 300), ref })
    throw error
  }
}
async function supervisor(mode, doc) {
  const release = reserve('retest-v2')
  try {
    const session = identity()
    const supervisor = session.identity
    assert(Date.now() >= startTime && Date.now() < maxEnd(startTime), 'outside the fixed campaign')
    if (mode === '--start') {
      // Exclusive directory creation is the irreversible start of this campaign.
      mkdirSync(data)
      const append = writer(data)
      append('open', { registration: hash(registration), start: startTime, session })
      for (const name of Object.keys(doc.bundles)) verifyArtifacts(doc, name)
      const point = stamp()
      const clock = calibrate()
      append('host', { ref: save(data, 'host', { point, clock }) })
      safe(point)
      console.log('host clock', measuredClock(clock))
      if (!clockGuard(clock)) {
        append('halt', { no: 0, reason: 'clock' })
        return
      }
      if (!(await guard([supervisor], append, 0))) return
      append('ready')
    } else {
      const events = journal()
      resumable(events)
      replay(events, doc, data, false)
      assert.equal(events[0].start, startTime)
      assert.equal(events[0].registration, hash(registration))
      writer(data, events)('resume', { session })
    }
    for (;;) {
      const events = journal()
      const append = writer(data, events)
      const last = events.at(-1)
      if (last.kind === 'halt' || last.kind === 'fault') return
      assert(['ready', 'complete', 'resume'].includes(last.kind))
      const rows = events.filter((e) => e.kind === 'complete').map((e) => e.row)
      assert.equal(tally(events).length, rows.length)
      const { next, partial, states } = route(rows)
      if (!next) {
        append('closed', { states })
        console.log('exhausted eligible series', states)
        return
      }
      if ((!partial && !timeLeft(startTime, next)) || Date.now() >= maxEnd(startTime)) {
        append('halt', { no: next.no, reason: 'time' })
        return
      }
      append('request', { no: next.no, supervisor })
      console.log('requested', next)
      const result = spawnSync(process.execPath, ['--expose-gc', runner, '--pair', String(next.no)], {
        cwd: root,
        stdio: 'inherit',
        timeout: Math.max(1, maxEnd(startTime) - Date.now()),
      })
      const done = journal()
      if (result.status !== 0) {
        if (done.at(-1).kind !== 'fault')
          writer(data, done)('fault', {
            no: next.no,
            reason: result.error?.code ?? String(result.signal ?? result.status),
          })
        throw result.error ?? Error('child stopped at ' + next.no)
      }
      assert(['complete', 'halt'].includes(done.at(-1).kind))
    }
  } finally {
    release()
  }
}
if (import.meta.main) {
  const [mode, n] = process.argv.slice(2)
  assert(['--start', '--resume', '--pair'].includes(mode))
  const doc = registered()
  if (mode === '--pair') await child(doc, Number(n))
  else await supervisor(mode, doc)
}

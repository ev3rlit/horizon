// Files are write-once. A durable pending event spends the slot even if the
// process dies before the first arm. Raw data and event order are hash-bound.
import assert from 'node:assert/strict'
import {
  appendFileSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  openSync,
  closeSync,
  fsyncSync,
} from 'node:fs'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { sha } from '../verify.mjs'
import { hash, slots, data, plan, route } from './schedule.mjs'

const log = 'events.jsonl'
export function save(dir, name, body) {
  assert(/^[a-z0-9-]+$/.test(name))
  const bytes = gzipSync(JSON.stringify(body))
  const file = name + '.json.gz'
  writeFileSync(join(dir, file), bytes, { flag: 'wx', flush: true })
  const fd = openSync(dir, 'r')
  try {
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  return { file, digest: sha(bytes) }
}
export function load(dir, ref) {
  assert(/^[a-z0-9-]+\.json\.gz$/.test(ref.file))
  const bytes = readFileSync(join(dir, ref.file))
  assert.equal(sha(bytes), ref.digest, ref.file)
  return JSON.parse(gunzipSync(bytes))
}
export function journal(dir = data) {
  const file = join(dir, log)
  const all = readFileSync(file, 'utf8')
  assert(all.endsWith('\n'), 'partial event')
  const events = all.trimEnd().split('\n').map(JSON.parse)
  let previous = null,
    prior = 0
  const receipts = new Set([log])
  for (const [i, e] of events.entries()) {
    assert.equal(e.seq, i)
    assert.equal(e.previous, previous, 'broken event chain')
    assert(Number.isSafeInteger(e.at) && e.at >= prior)
    prior = e.at
    previous = sha(JSON.stringify(e))
    if (e.ref) {
      assert.match(e.ref.file, /^[a-z0-9-]+\.json\.gz$/)
      assert(!receipts.has(e.ref.file), 'reused receipt')
      receipts.add(e.ref.file)
      assert.equal(hash(join(dir, e.ref.file)), e.ref.digest)
    }
  }
  assert.deepEqual(readdirSync(dir).sort(), [...receipts].sort(), 'orphan receipt')
  return events
}
export function writer(dir, events = []) {
  return (kind, payload = {}) => {
    const prev = events.at(-1)
    const entry = {
      seq: events.length,
      previous: prev ? sha(JSON.stringify(prev)) : null,
      at: Date.now(),
      kind,
      ...payload,
    }
    assert(!prev || entry.at >= prev.at)
    appendFileSync(join(dir, log), JSON.stringify(entry) + '\n', {
      flag: prev ? 'a' : 'wx',
      flush: true,
    })
    events.push(entry)
    return entry
  }
}
export function tally(events) {
  const charged = new Set()
  for (const e of events.filter((e) => e.kind === 'pending')) {
    const slot = slots[e.no - 1]
    assert(slot && slot.no === e.no)
    assert(!charged.has(e.no), 'duplicate spending')
    charged.add(e.no)
  }
  assert(charged.size <= plan.limits.node.maxNew)
  return [...charged].map((no) => slots[no - 1])
}
export function resumable(events) {
  const rows = events.filter((e) => e.kind === 'complete').map((e) => e.row)
  assert.deepEqual(
    tally(events).map((s) => s.no),
    rows.map((r) => r.no),
    'pending/completion mismatch',
  )
  const state = route(rows)
  assert.equal(tally(events).length, rows.length, 'unfinished receipt')
  assert(
    events.at(-1).kind === 'complete' && !state.partial && state.next,
    'resume only at a confirmed block boundary',
  )
  assert(events.every((e) => !['halt', 'closed', 'fault'].includes(e.kind)))
  return state
}
export function maxEnd(start) {
  return start + 1000 * (plan.limits.node.maxSeconds - plan.limits.verificationReserveSeconds)
}
export function timeLeft(start, slot, now = Date.now()) {
  // A full new block needs both preparations, both minimal gates and all arms.
  const perPair = slot.id === 'worldProfile-100-4' ? 55000 : 20000
  return maxEnd(start) - now >= 2 * perPair
}

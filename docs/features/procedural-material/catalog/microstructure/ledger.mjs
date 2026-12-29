// Single writer. Charge a distinct closed definition and its inputs once,
// before linking or rendering. An interrupted or invalid submission remains charged.
import {
  appendFileSync,
  existsSync,
  readFileSync,
  writeFileSync,
  unlinkSync,
  openSync,
  closeSync,
} from 'node:fs'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { keyOf } from './prior.mjs'
export const ceiling = 4 * 8 * 608
export const records = (path) =>
  existsSync(path)
    ? readFileSync(path, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((v) => JSON.parse(v))
    : []
export function checkLedger(rows) {
  const charged = new Map()
  const revisions = new Set()
  const strategies = new Map()
  for (const [i, item] of rows.entries()) {
    const { serial, change, recipe, component, id, version, key, pin, previous, ...args } = item
    assert.equal(serial, i + 1)
    assert.equal(previous, rows[i - 1]?.pin ?? null)
    const { pin: _, ...rest } = item
    assert.equal(pin, keyOf(rest))
    assert.ok([4, 5, 6, 7].includes(change))
    assert.ok(component === 'structure' || component === 'numeric')
    assert.match(key, /^[0-9a-f]{64}$/)
    assert.match(version, /^[0-9a-f]{64}$/)
    const name = change + '/' + component
    if (!strategies.has(name)) strategies.set(name, new Set())
    strategies.get(name).add(recipe)
    assert.ok(strategies.get(name).size <= 4)
    assert.ok(args.params && Number.isFinite(Date.parse(args.submitted)))
    const identity = id + '/' + version + '/' + key
    assert.ok(!charged.has(identity))
    charged.set(identity, item)
    revisions.add(change)
  }
  assert.ok(revisions.size <= 4 && rows.length <= ceiling)
  return { charged, strategies }
}
export function submit(folder, run) {
  const guard = join(folder, 'writer.lock')
  const fd = openSync(guard, 'wx')
  try {
    writeFileSync(fd, String(process.pid))
    const path = join(folder, 'submissions.jsonl')
    const rows = records(path)
    const { charged, strategies } = checkLedger(rows)
    return run((entry) => {
      const { id, key, version, recipe, component, change } = entry
      const identity = id + '/' + version + '/' + key
      const previous = charged.get(identity)
      if (previous) return previous
      assert.ok([4, 5, 6, 7].includes(change))
      assert.ok(component === 'structure' || component === 'numeric')
      const name = change + '/' + component
      if (!strategies.has(name)) strategies.set(name, new Set())
      strategies.get(name).add(recipe)
      assert.ok(strategies.get(name).size <= 4 && rows.length < ceiling, '04B budget exhausted')
      const record = {
        serial: rows.length + 1,
        submitted: new Date().toISOString(),
        ...entry,
        previous: rows.at(-1)?.pin ?? null,
      }
      const next = { ...record, pin: keyOf(record) }
      appendFileSync(path, JSON.stringify(next) + '\n', { flush: true })
      rows.push(next)
      charged.set(identity, next)
      return next
    })
  } finally {
    closeSync(fd)
    unlinkSync(guard)
  }
}
export function event(folder, info) {
  appendFileSync(
    join(folder, 'observations.jsonl'),
    JSON.stringify({ time: new Date().toISOString(), ...info }) + '\n',
  )
}

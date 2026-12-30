// Materialize the two logical JSONL streams on demand. Only the compressed
// per-arm originals and their SHA-256 index are kept in the feature folder.
import { closeSync, mkdirSync, openSync, readFileSync, writeSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import assert from 'node:assert/strict'

const [phase = 'A', destination, only] = process.argv.slice(2)
assert(['A', 'B1', 'B2'].includes(phase))
const root = resolve(process.env.POLICY04_OUT ?? import.meta.dirname, phase)
const dir = resolve(destination ?? 'dist/policy-04/expanded/' + phase)
const index = readFileSync(join(root, 'record.sha256'), 'utf8').trim().split('\n')
const selected = index
  .map((line) => line.split('  '))
  .filter(([, file]) => !only || file.startsWith('data/' + only + '-'))
assert(selected.length && (!only || selected.length === 2), 'unknown pair')
mkdirSync(dir, { recursive: true })
const decisions = openSync(join(dir, 'decisions.jsonl'), 'wx')
const rounds = openSync(join(dir, 'rounds.jsonl'), 'wx')
const emit = (fd, row) => writeSync(fd, JSON.stringify(row) + '\n')
try {
  for (const [hash, name] of selected) {
    const bytes = readFileSync(join(root, name))
    assert.equal(createHash('sha256').update(bytes).digest('hex'), hash)
    const { trial, events, decisions: entries, ...metadata } = JSON.parse(gunzipSync(bytes))
    const { key, side, host, version, policy } = trial
    const ref = { key, side, host, version, policy }
    for (const [order, entry] of entries.entries()) {
      const { kind, probe, restored } = entry
      // Group composition, plan, deployment and nominal limits are constant within
      // each arm. This is the experiment's grouping key, never a runtime handle.
      const history = [key, side, kind, probe, restored]
      emit(decisions, {
        ...ref,
        order,
        history,
        rule: metadata.rule,
        limit: metadata.limit,
        lifetime: metadata.lifetime,
        ...entry,
      })
    }
    emit(rounds, { ...ref, op: 'metadata', trial, ...metadata })
    for (const event of events) emit(rounds, { ...ref, ...event })
  }
} finally {
  closeSync(decisions)
  closeSync(rounds)
}
console.log(selected.length, 'arms in', dir)

/** Independent cross-check of the sealed 04A run. Reads no report, grade code,
 * prompts from outside the archive or executable submission. Only aggregate data leaves the host. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = process.argv[2] ?? 'artifacts/api-document/v2/measurements'
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const address = (data) => 'sha256:' + digest(JSON.stringify(data))
const inputs = new Map()
function read(path) {
  const bytes = readFileSync(join(dir, path))
  inputs.set(path, digest(bytes))
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
}
const objects = new Map()
for (const name of readdirSync(join(dir, 'objects'))) {
  const path = 'objects/' + name
  const value = read(path)
  assert.equal(inputs.get(path), name)
  objects.set('sha256:' + name, value)
}
const used = new Set()
function get(ref) {
  assert.ok(objects.has(ref), 'Missing object ' + ref)
  used.add(ref)
  return objects.get(ref)
}
const { schedule } = JSON.parse(read('plan.json'))
const { attempts, limits } = schedule
const key = (t) => [t.condition, t.task, t.repeat].join('-')
const logs = readdirSync(dir)
  .filter((name) => name.endsWith('.jsonl'))
  .map((name) => {
    const data = read(name)
    assert.ok(data.endsWith('\n'))
    const events = data.trimEnd().split('\n').map(JSON.parse)
    assert.equal(name, events[0].trial.attemptId + '.jsonl')
    return events
  })
  .sort((a, b) => a[0].start.localeCompare(b[0].start))

const rows = []
const receipts = new Set()
for (const events of logs) {
  const { trial, base } = events[0]
  const end = events.at(-1)
  assert.equal(events[0].kind, 'start')
  assert.equal(end.kind, 'end')
  const planned = attempts.find((a) => key(a) === key(trial))
  assert.ok(planned)
  if (trial.retryOf) {
    assert.equal(rows.find((r) => r.trial.attemptId === trial.retryOf)?.reason, 'infraError')
    assert.deepEqual(trial, {
      ...planned,
      retryOf: planned.attemptId,
      attemptId: planned.attemptId.replace(/-1$/, '-2'),
    })
  } else assert.deepEqual(trial, planned)
  assert.equal(get(base), '[]')
  // These particular logs all ended before the first periodic sample.
  // Do not extrapolate this audit to a different capture schedule.
  assert.ok(end.atMs < limits.periodMs && end.atMs < limits.wallMs)
  assert.ok(['finished', 'infraError'].includes(end.reason))
  let final = null,
    cli = 0,
    at = 0
  const files = new Map()
  for (const e of events) {
    assert.ok(e.atMs >= at)
    at = e.atMs
    if (e.kind === 'request') get(e.prompt)
    if (e.kind === 'observation') {
      const { action, response, bytes } = e.detail
      assert.equal(Buffer.byteLength(response), bytes)
      if (action.op === 'write' && response === 'written')
        files.set(action.path, 'sha256:' + digest(action.text))
      if (action.op === 'remove' && response === 'removed') files.delete(action.path)
      if (action.op === 'cli') {
        cli++
        assert.deepEqual(action.args, ['--help'])
      }
    }
    if (e.kind !== 'capture') continue
    const { bundle, state, final: isFinal, atMs } = e.sample
    assert.ok(!final && isFinal && state === 'sealed' && atMs === end.atMs && e.atMs === atMs)
    const changes = [...files]
      .sort(([a], [b]) => Buffer.compare(Buffer.from(a), Buffer.from(b)))
      .map(([path, id]) => [path, 'put', id])
    assert.deepEqual(JSON.parse(get(bundle)), [base, changes])
    for (const [, id] of files) get(id)
    const receipt = 'verdicts/' + address([trial.evaluation, bundle]).slice(7) + '.json'
    receipts.add(receipt)
    const v = JSON.parse(read(receipt))
    assert.deepEqual([v.evaluation, v.bundle], [trial.evaluation, bundle])
    const { errors, support } = JSON.parse(get(v.code))
    const { claims } = JSON.parse(get(files.get('solution/claims.json')))
    const needs = schedule.tasks[Number(trial.task.slice(1)) - 1].needs
    const absent = needs.filter(
      (n) => !claims.some((c) => Object.keys(n).every((k) => c[k] === n[k])),
    ).length
    assert.equal(
      new Set(claims.map((c) => address([c.subject, c.input, c.predicate, c.value, c.scope]))).size,
      support.total,
    )
    const behavior = errors.length === 0
    final = {
      atMs,
      behavior,
      pass: behavior && !support.errors && !support.missing.length,
      errors: support.errors,
      claims: support.total,
      missing: support.missing.length,
      absent,
      unknown: claims.filter((c) => c.value === 'unknown').length,
    }
  }
  assert.equal(!!final, end.reason === 'finished')
  rows.push({ trial, reason: end.reason, cli, final })
}
assert.deepEqual(
  rows.filter((r) => !r.trial.retryOf).map((r) => r.trial),
  attempts,
)
assert.ok(rows.length <= limits.attempts && rows.filter((r) => r.trial.retryOf).length <= limits.retries)
assert.equal(receipts.size, readdirSync(join(dir, 'verdicts')).length)
assert.equal(used.size, objects.size)
const lanes = [...new Set(attempts.map((a) => a.condition))].sort().map((condition) => {
  const group = rows.filter((r) => r.trial.condition === condition)
  const slots = attempts.filter((a) => a.condition === condition).map(key)
  const finals = slots.map((id) => group.find((r) => key(r.trial) === id && r.final)?.final)
  assert.equal(finals.filter(Boolean).length, group.filter((r) => r.final).length)
  const sum = (k) => finals.reduce((n, f) => n + (f?.[k] ?? 0), 0)
  return {
    condition,
    attempts: group.length,
    retries: group.filter((r) => r.trial.retryOf).length,
    infraErrors: group.filter((r) => r.reason === 'infraError').length,
    pending: slots.filter((_, i) => !finals[i]),
    slots,
    behaviorMs: finals.map((f) => (f?.behavior ? f.atMs : null)),
    firstPassMs: finals.map((f) => (f?.pass ? f.atMs : null)),
    judged: finals.filter(Boolean).length,
    finalPass: sum('pass'),
    supportErrors: sum('errors'),
    claims: sum('claims'),
    unknown: sum('unknown'),
    absent: sum('absent'),
    unfulfilled: sum('missing'),
  }
})
console.log(
  JSON.stringify(
    {
      inputs: inputs.size,
      digest: address([...inputs].sort()),
      events: logs.flat().length,
      objects: objects.size,
      receipts: receipts.size,
      helpOnly: rows.reduce((n, r) => n + r.cli, 0),
      lanes,
    },
    null,
    2,
  ),
)

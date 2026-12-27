// Exercise the editor reader with the same callbacks as a real attached CLI run.
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHost, take } from '../../../../examples/spellimals/learning/host.ts'
import { space } from '../../../../examples/spellimals/learning/task.ts'
import { writeSpec } from '../../../../examples/spellimals/learning/spec.ts'
import { analyze } from '../../src/rl/records/index.ts'

const slots = ['A', 'B', 'C', 'D']
const encode = (rows) => Buffer.from(rows.map((row) => JSON.stringify(row) + '\n').join(''))
function evidence(t, options = {}) {
  const scratch = mkdtempSync(join(tmpdir(), 'rl-records-host-'))
  t.after(() => rmSync(scratch, { recursive: true, force: true }))
  const metadata = writeSpec(scratch)
  const records = [],
    attempts = []
  const host = createHost({
    record(row) {
      if (options.fail && row.token.decision) throw Error('disk full')
      records.push(row)
    },
    attempt(row) {
      attempts.push(row)
    },
    serial: !!options.fail,
    drop: options.drop,
  })
  t.after(async () => {
    await host.close()
    const { leases, sessions, rooms, workers, outstanding } = host.inspect()
    assert.deepEqual(
      { leases, sessions, rooms, workers, outstanding },
      { leases: 0, sessions: 0, rooms: 0, workers: 0, outstanding: 0 },
    )
  })
  const files = new Map([
    ['inputs.json', Buffer.from(JSON.stringify({ ...metadata, id: 'reader-test', purpose: 'check' }))],
    ...['space.json', 'spec.json'].map((name) => ['spec/' + name, readFileSync(join(scratch, name))]),
  ])
  async function inspect() {
    files.set('run/records.ndjson', encode(records))
    files.set('run/records.ndjson.attempts.ndjson', encode(attempts))
    const before = attempts.length
    const report = await analyze(files, { live: true, sourceRef: 'reader-test' })
    assert.equal(attempts.length, before)
    assert.deepEqual(report.issues, [])
    assert.equal(report.counts.attempts, before)
    assert.equal(report.trainer.length, 0)
    return report
  }
  return { host, records, inspect }
}

test('P0-C/P2-D a dropped partial reply advances D once and recovery does not invent A or a buffer row', async (t) => {
  const { host, records, inspect } = evidence(t, { drop: 2 })
  const api = host.sessions
  const { session, tokens } = take(api.openSession({ space, slots }))
  take(
    await api.resetBatch({
      session,
      request: 1,
      rows: tokens.map((token, i) => ({ token, seed: 101000 + i })),
    }),
  )
  const input = {
    session,
    request: 2,
    rows: [0, 3].map((i) => ({
      token: records[i].token,
      actions: [records[i].event.point.mask.indexOf(true)],
    })),
  }
  const pending = api.stepBatch(input)
  await Promise.resolve()
  assert.equal(host.inspect().outstanding, 2)
  await host.terminate(records[0].address.worker)
  await assert.rejects(pending, /injected response loss/)
  const batch = take(api.getResult({ session, request: 2 }))
  assert.deepEqual(
    batch.rows.map((r) => r.status),
    ['unknown', 'ready'],
  )
  assert.deepEqual(take(await api.stepBatch(input)), batch)
  const before = await inspect()
  assert.equal(before.counts.steps, 1)
  const confirmed = before.rows.filter((r) => r.decision > 0)
  assert.equal(confirmed[0].slot, 'D')
  assert.equal(confirmed[0].event.point.ticks, records[4].event.point.ticks)
  assert.equal(confirmed[0].event.seed, 101003)
  assert.equal(confirmed[0].event.point.ticks, batch.rows[1].point.ticks)
  t.diagnostic('D/101003 confirmed once at ' + confirmed[0].event.point.ticks + ' ticks')
  await api.closeSession(session)
  const next = await host.recover(records)
  assert.notEqual(next.session, session)
  const restored = await inspect()
  assert.deepEqual(restored.rows, before.rows)
  assert.equal(restored.counts.recoveries, 5)
  assert.equal(restored.counts.steps, 1)
  assert.deepEqual(
    next.tokens.map((r) => r.decision),
    [0, 0, 0, 1],
  )
})

test('P2-D a failed mandatory writer never adds the unsaved action to the editor or spectator', async (t) => {
  const { host, records, inspect } = evidence(t, { fail: true })
  const api = host.sessions
  const { session, tokens } = take(api.openSession({ space, slots: ['A'] }))
  take(await api.resetBatch({ session, request: 1, rows: [{ token: tokens[0], seed: 101000 }] }))
  const input = { session, request: 2, rows: [{ token: records[0].token, actions: [0] }] }
  for (const reply of [
    await api.stepBatch(input),
    api.getResult({ session, request: 2 }),
    await api.stepBatch(input),
  ])
    assert.equal(!reply.ok && reply.error.code, 'training.evidence')
  assert.equal(host.inspect().traceErrors, 1)
  assert.equal(host.snapshot().sequence, 1)
  const report = await inspect()
  assert.deepEqual([report.counts.preparations, report.counts.steps], [1, 0])
})

test(
  'P3-A/D damaged sample bytes or a wrong mask never become the selected input',
  {
    skip: !process.env.RL_MONITORED_EXAMPLE && 'Set RL_MONITORED_EXAMPLE to a completed managed trial.',
  },
  async () => {
    const { existsSync } = await import('node:fs')
    const { createHash } = await import('node:crypto')
    const { paths } = await import('../../src/rl/records/index.ts')
    const path = (name) => join(process.env.RL_MONITORED_EXAMPLE, name)
    const files = new Map(
      paths.filter((name) => existsSync(path(name))).map((name) => [name, readFileSync(path(name))]),
    )
    const key = 'editor/trainer.ndjson'
    const journal = files.get(key).toString().trimEnd().split('\n')
    const end = JSON.parse(files.get('editor/end.json'))
    for (const mode of ['nan', 'mask', 'revision']) {
      const first = JSON.parse(journal[0])
      assert.equal(first.kind, 'Selected')
      const sample = first.rows[0]
      if (mode === 'nan') {
        const bytes = Buffer.from(sample.input, 'base64')
        bytes.writeFloatLE(NaN, 0)
        sample.input = bytes.toString('base64')
      } else if (mode === 'mask') sample.mask[sample.action] = false
      else first.normRevision++
      const copy = new Map(files)
      const changed = Buffer.from([JSON.stringify(first), ...journal.slice(1), ''].join('\n'))
      copy.set(key, changed)
      // Update the fixture hash too: this exercises the data checks, not just byte integrity.
      end.files['trainer.ndjson'] = createHash('sha256').update(changed).digest('hex')
      copy.set('editor/end.json', Buffer.from(JSON.stringify(end)))
      const report = await analyze(copy)
      assert.equal(report.counts.steps, 64)
      assert(!report.trainer.some((e) => e.kind === 'Selected' && e.rowIndex === 0))
      assert(report.trainer.some((e) => e.kind === 'Gap' && e.first === 1 && e.last === 1))
      assert.equal(report.trainer.filter((e) => e.kind === 'Selected').length, 15)
      assert(report.issues.some((issue) => issue.file === key && issue.message.includes('묶음 불일치')))
    }
  },
)

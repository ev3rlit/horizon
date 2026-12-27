import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { manifest } from '../../../../examples/spellimals/learning/spec'
import { Simulation } from '../../../engine/src/simulation/driver'
import { analyze, arenaRows, LineReader, paths, type Issue } from '../../src/rl/records'
import { digest } from '../../src/rl/records/files'
import trace from '../../src/rl/tasks/arena71.json'

const root =
  process.env.RL_EXAMPLE ||
  fileURLToPath(new URL('../../../../artifacts/spellimals-learning/03/', import.meta.url))
const fixture = {
  skip: !existsSync(join(root, 'completed.json')) && 'Set RL_EXAMPLE to a completed smoke run.',
}
const read = () =>
  new Map<string, Uint8Array>(
    paths.filter((f) => existsSync(join(root, f))).map((f) => [f, readFileSync(join(root, f))]),
  )
const file = 'run/records.ndjson'
const json = (files: Map<string, Uint8Array>, name: string) =>
  JSON.parse(Buffer.from(files.get(name)!).toString())
const rows = (files: Map<string, Uint8Array>) =>
  Buffer.from(files.get(file)!)
    .toString()
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s))
const lines = (values: object[]) => Buffer.from(values.map((x) => JSON.stringify(x)).join('\n') + '\n')

test('P0-D read complete byte ranges once even inside a split codepoint or an oversize line', () => {
  const issues: Issue[] = [],
    reader = new LineReader(file, issues)
  const a = lines([{ text: '첫' }]),
    b = lines([{ text: '끝' }])
  const out: unknown[] = []
  reader.push(a.subarray(0, 11), (entry) => out.push(entry.value))
  assert.equal(reader.cursor, 0)
  reader.push(a.subarray(11), (entry) => out.push(entry.value))
  assert.equal(reader.cursor, a.length)
  reader.push(Buffer.concat([Buffer.alloc(262144, 32), Buffer.from('\n'), b]), (entry) =>
    out.push(entry.value),
  )
  assert.deepEqual(out, [{ text: '첫' }, { text: '끝' }])
  assert.equal(issues.length, 1)
  assert.equal(issues[0].line, 2)
  assert.equal(reader.cursor, a.length + 262145 + b.length)
})

test('P1-D the bundled joint trace is reproducible and only the previous masks explain the action', () => {
  const s = new Simulation('arena')
  try {
    const start = s.reset({ seed: 71 }),
      one = s.step(start.token, { blue: 1, red: 0 }),
      two = s.step(one.token, { blue: 0, red: 0 })
    assert.deepEqual(trace, JSON.parse(JSON.stringify([start, one, two])))
    const rows = arenaRows()
    assert.deepEqual(
      rows.map((r) => [r.start, r.end, ...r.seats.map((s) => s.action)]),
      [
        [0, 0, undefined, undefined],
        [1, 12, 1, 0],
        [13, 24, 0, 0],
      ],
    )
    assert(rows[1].seats[0].mask[1])
    assert(!rows[2].seats[0].mask[1])
  } finally {
    s.dispose()
  }
})

test(
  'P0-A and C hashes, sessions and completion are independent of per-journey replay',
  fixture,
  async () => {
    const files = read()
    const result = await analyze(files)
    assert.equal(manifest().spec_sha256, json(files, 'inputs.json').spec_sha256)
    assert.deepEqual(result.issues, [])
    assert.equal(result.status, '완료')
    assert.deepEqual(result.counts, {
      steps: 64,
      tails: 4,
      terminals: 16,
      preparations: 16,
      attempts: 21,
      recoveries: 0,
    })
    assert(!JSON.stringify(result).includes(json(files, 'run/train.json').session))
    const damaged = new Map(files)
    damaged.set('failed.json', Buffer.from(JSON.stringify({ id: result.runId })))
    assert((await analyze(damaged)).issues.some((x) => x.message.includes('충돌')))
    files.set('spec/spec.json', Buffer.concat([files.get('spec/spec.json')!, Buffer.from(' ')]))
    const mismatch = await analyze(files)
    assert.equal(mismatch.rows.length, 0)
    assert(mismatch.issues.length)
  },
)

test(
  'P0-B previous token joins interleaved rows. Source or attempt changes prevent alias collisions.',
  fixture,
  async () => {
    const files = read()
    const a = await analyze(files, { sourceRef: 'a' }),
      b = await analyze(files, { sourceRef: 'a', attemptId: 'other' })
    assert.notEqual(a.rows[0].key, b.rows[0].key)
    const edges = a.rows.filter((r) => r.decision > 0)
    assert.equal(edges.length, 64)
    assert(edges.every((r) => r.before!.point.mask[r.event.action!]))
    if (a.runId === '065e4840-0190-450b-8940-cafcafb5efac') {
      assert.equal(edges.filter((r) => !r.event.point.mask[r.event.action!]).length, 35)
      assert.deepEqual(
        [
          edges[0].slot,
          edges[0].event.seed,
          edges[0].request,
          edges[0].event.action,
          edges[0].event.point.ticks,
        ],
        ['A', 101000, 2, 0, 830],
      )
    }
  },
)

test(
  'P0-C and D each chain fails at its first broken predecessor, other slots still work',
  fixture,
  async () => {
    const files = read()
    for (const mode of [
      'missing',
      'order',
      'session',
      'duplicate',
      'generation',
      'slot',
      'tail',
      'recovery',
    ]) {
      const records = rows(files)
      const ix = records.findIndex((r) => r.slot === 'A' && r.request === 2)
      const step = records[ix]
      if (mode === 'missing') records.splice(ix, 1)
      if (mode === 'order') {
        const j = records.findIndex((r) => r.slot === 'A' && r.request === 3)
        records[ix] = records[j]
        records[j] = step
      }
      if (mode === 'session') step.session = 'other'
      if (mode === 'duplicate') records.splice(ix, 0, step)
      if (mode === 'generation') step.previous.generation++
      if (mode === 'recovery') records.push({ ...step, recoveryOf: 'old' })
      files.set(
        file,
        lines(
          records.filter((row) =>
            mode === 'slot' ? row.slot !== 'A' : mode === 'tail' ? !row.event.tailReset : true,
          ),
        ),
      )
      const result = await analyze(files)
      assert.equal(result.status, '검증 미완료', mode)
      assert.equal(result.rows.filter((r) => r.slot === 'D' && r.decision > 0).length, 16)
      if (mode === 'missing')
        assert(result.issues.some((issue) => issue.message.includes('선택 전 정보 없음')))
      if (mode === 'slot') assert.equal(result.counts.steps, 48)
      if (mode === 'tail') assert.equal(result.counts.tails, 0)
      if (mode === 'recovery') assert.equal(result.counts.recoveries, 1)
      if (['duplicate', 'recovery'].includes(mode)) assert.equal(result.counts.steps, 64)
      files.set(file, readFileSync(join(root, file)))
    }
  },
)

test('P0-D game replay detects damage on a complete line with a fresh byte hash', fixture, async () => {
  const files = read(),
    first = rows(files)[0]
  const sample = new Map(
    ['inputs.json', 'spec/spec.json', 'spec/space.json'].map((name) => [name, files.get(name)!]),
  )
  sample.set(file, lines([first]))
  const key = await digest(sample.get(file)!)
  const clean = await analyze(sample, { replay: true })
  assert.deepEqual(clean.issues, [])
  first.event.verdict.damage[0]++
  sample.set(file, lines([first]))
  assert.notEqual(key, await digest(sample.get(file)!))
  const corrupted = await analyze(sample, { replay: true })
  assert(corrupted.issues.some((i) => i.line === 1 && i.message.includes('재생 불일치')))
  assert.equal(corrupted.rows.length, 0)
})

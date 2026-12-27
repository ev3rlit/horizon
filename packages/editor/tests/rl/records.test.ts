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
    for (const field of ['mask', 'observation'] as const) {
      const damaged = structuredClone(trace)
      damaged[2].views.red[field].pop()
      assert.throws(() => arenaRows(damaged), /좌석/)
    }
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
    // The original 03 run predates the optional world observer.
    assert.equal(
      manifest().spec_sha256,
      '1a123c78d548fb2828bb6058f349b3e602ac15c39236ad53515891fdbe90ece2',
    )
    assert(
      [
        manifest().spec_sha256,
        'b1fcb9df59d75316cb3c039bb48e83b32c8784feec39971b07a5ffeb18e15d60',
      ].includes(json(files, 'inputs.json').spec_sha256),
    )
    assert.deepEqual(result.issues, [])
    assert.equal(result.status, '완료')
    assert.equal(result.adapter, 'spellimals')
    assert.equal(result.training, undefined)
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
    const wrongPurpose = new Map(files)
    wrongPurpose.set(
      'inputs.json',
      Buffer.from(JSON.stringify({ ...json(files, 'inputs.json'), purpose: 'unregistered' })),
    )
    const unsupported = await analyze(wrongPurpose)
    assert.equal(unsupported.adapter, undefined)
    assert.equal(unsupported.rows.length, 0)
    assert(unsupported.issues.length)
    files.set('spec/spec.json', Buffer.concat([files.get('spec/spec.json')!, Buffer.from(' ')]))
    const mismatch = await analyze(files)
    assert.equal(mismatch.rows.length, 0)
    assert.equal(mismatch.adapter, undefined)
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

test(
  'P4-A/B/C saved fixed inputs, a single fork and paired full games have different denominators',
  fixture,
  async () => {
    const files = read()
    const { comparison: c, runId } = await analyze(files)
    assert.equal(c.probes.length, 64)
    assert(c.modelVerified)
    assert.deepEqual(c.fork, [
      { actions: [8, 2, 0, 1], reward: -0.9 },
      { actions: [0, 2, 0, 2], reward: -0.7 },
    ])
    assert.equal(c.scores.length, 3)
    assert(c.scores.every((s) => s.total === 4 && s.wins + s.losses + s.draws === 4))
    if (runId === '065e4840-0190-450b-8940-cafcafb5efac') {
      assert.equal(c.changed, 40)
      assert.deepEqual(
        c.scores.map((r) => r.wins),
        [1, 0, 0],
      )
      assert.deepEqual([c.probes[6].before, c.probes[6].after], [15, 16])
      assert.match(c.probes[6].beforeLabel, /수수/)
      assert.match(c.probes[6].afterLabel, /누룽지/)
    }
  },
)

test(
  'P4-D incomplete models preserve saved answers, corrupt comparisons are quarantined',
  fixture,
  async () => {
    const noModel = read()
    noModel.delete('run/before/model.zip')
    const stored = await analyze(noModel)
    assert(!stored.comparison.modelVerified)
    assert.equal(stored.comparison.probes.length, 64)
    for (const filename of [
      'run/after/model.zip',
      'run/after/normalization.json',
      'run/before/spec.json',
    ]) {
      const files = read()
      files.set(filename, Buffer.from('incompatible'))
      assert.equal((await analyze(files)).comparison.probes.length, 0)
    }
    for (const field of ['mask', 'observation']) {
      const files = read(),
        p = json(files, 'probes.json')
      p[6][field][0] = field === 'mask' ? !p[6][field][0] : 0
      files.set('probes.json', Buffer.from(JSON.stringify(p)))
      const done = json(files, 'completed.json')
      done.files['probes.json'] = await digest(files.get('probes.json')!)
      files.set('completed.json', Buffer.from(JSON.stringify(done)))
      const result = await analyze(files)
      assert.equal(result.comparison.probes.length, 0)
      assert(result.issues.some((i) => i.message.includes('마스크 불일치')))
    }
    const duplicate = read()
    const original = json(duplicate, 'check-after/evaluation.json')
    original.journeys[2] = original.journeys[1]
    duplicate.set('check-after/evaluation.json', Buffer.from(JSON.stringify(original)))
    assert.equal((await analyze(duplicate)).comparison.scores.length, 0)
  },
)

test(
  'P4-B/D manual alternatives stay in a copied journey and disjoint probes cannot advise',
  fixture,
  async () => {
    const { branch, savedAdvice } = await import('../../src/rl/records/index')
    const report = await analyze(read())
    const row = report.rows.find((r) => r.decision === 1)!
    const snapshot = structuredClone(row)
    const other = row.before!.point.mask.findIndex((ok, i) => ok && i !== row.event.action)
    assert(other >= 0)
    assert.equal(savedAdvice(report, row, 'after'), undefined)
    assert.throws(() => branch(row, row.event.action!))
    assert.throws(() => branch(row, 42))
    const [actual, alternate] = branch(row, other)
    assert.equal(actual.actions[0], row.event.action)
    assert.equal(alternate.actions[0], other)
    assert.equal(actual.actions.length, 4)
    assert.equal(alternate.actions.length, 4)
    assert.deepEqual(row, snapshot)
  },
)

test(
  'P4-C exclude manually edited and missing games even if their byte digests were updated',
  fixture,
  async () => {
    for (const kind of ['auto', 'policy', 'missing']) {
      const data = read()
      const done = json(data, 'completed.json')
      const name = kind === 'auto' ? 'comparison/auto.ndjson' : 'check-after/evaluation.json'
      if (kind === 'auto') {
        const games = Buffer.from(data.get(name)!)
          .toString()
          .trim()
          .split('\n')
          .map((raw) => JSON.parse(raw))
        games[0].manual = true
        data.set(name, lines(games))
      } else {
        const evaluation = json(data, name)
        if (kind === 'missing') evaluation.journeys.pop()
        else evaluation.journeys[0].manual = true
        data.set(name, Buffer.from(JSON.stringify(evaluation)))
      }
      if (Object.hasOwn(done.files, name)) done.files[name] = await digest(data.get(name)!)
      data.set('completed.json', Buffer.from(JSON.stringify(done)))
      const report = await analyze(data)
      assert.equal(report.comparison.scores.length, 0, kind)
      assert.equal(report.comparison.probes.length, 64, kind)
      assert.equal(report.counts.steps, 64, kind)
    }
  },
)

test('P1-D read seat and observation labels without a dedicated game adapter', async () => {
  const task = 'two-seats'
  const contents = (data: unknown) => Buffer.from(JSON.stringify(data))
  const space = contents({
    protocol: 1,
    task,
    fields: ['blue.hp', 'red.hp'],
    seats: [
      { name: 'blue', actions: ['stay', 'move'] },
      { name: 'red', actions: ['stay'] },
    ],
  })
  const space_sha256 = await digest(space)
  const spec = contents({ task, space_sha256, game_sha256: '0'.repeat(64), mask: 'true=allowed' })
  const inputs = contents({
    id: 'generic',
    task,
    space_sha256,
    spec_sha256: await digest(spec),
    purpose: 'check',
  })
  const generic = await analyze(
    new Map([
      ['inputs.json', inputs],
      ['spec/spec.json', spec],
      ['spec/space.json', space],
    ]),
  )
  assert.equal(generic.status, '일반 표')
  assert.equal(generic.adapter, undefined)
  assert.equal(generic.training, undefined)
  assert.deepEqual(generic.fields, ['blue.hp', 'red.hp'])
  assert.deepEqual(generic.seats, [
    { name: 'blue', actions: 2 },
    { name: 'red', actions: 1 },
  ])
  assert.equal(generic.rows.length, 0)
})

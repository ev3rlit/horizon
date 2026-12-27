import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { analyze } from '../../src/rl/records/analyze'
import type { Report } from '../../src/rl/records/types'
import { arenaHistory, arenaRows } from '../../src/rl/tasks/arena'

const name = 'training.json'
const transition = {
  key: 'a',
  sessionRef: 'trial',
  slot: 'room',
  generation: 1,
  episode: 1,
  decision: 1,
  reward: -0.5,
  terminal: false,
}
const record = {
  kind: 'everlight.training',
  version: 1,
  runId: 'run-1',
  task: 'balance',
  fields: ['x'],
  steps: [transition],
}
const bytes = (data: unknown) => Buffer.from(JSON.stringify(data))
const input = (data: unknown) => new Map([[name, bytes(data)]])

test('The public joint Arena trace imports through the neutral format with its own masks and ticks', async () => {
  const history = arenaHistory(arenaRows())
  const fields = history.steps[0].observation!.map((_, i) => 'input.' + i)
  const report = await analyze(input({ ...record, task: 'arena', fields, ...history }), { replay: true })
  assert.deepEqual(report.training, history)
  assert.equal(report.counts.steps, 2)
  assert.equal(report.counts.terminals, 0)
  assert.deepEqual(report.fields, fields)
  assert.equal(report.adapter, undefined)
  assert.deepEqual(report.rows, [])
  assert.deepEqual(report.issues, [])
  assert.equal(report.status, '저장된 기록')
})

test('A task label cannot opt a portable file into the bundled game adapter', async () => {
  const history = {
    steps: [
      transition,
      { ...transition, key: 'b', slot: 'other', terminal: true },
      { ...transition, key: 'c', sessionRef: 'trial2' },
      { ...transition, key: 'd', generation: 2 },
      {
        ...transition,
        key: 'e',
        decision: 2,
        terminal: true,
        reason: 'goal',
        reward: 2.5,
        observation: [6],
      },
    ],
    metrics: [
      { step: 0, values: { loss: 0.5 } },
      { step: 5, values: { loss: 0.2, entropy: 0.1 } },
    ],
    checkpoints: [
      { id: 'start', step: 0 },
      { id: 'end', step: 5, label: '학습 후' },
    ],
    elapsedMs: 16.5,
    buffered: 4,
    updates: 1,
  }
  const report = await analyze(input({ ...record, task: 'spellimals-draft-v1', ...history }))
  assert.deepEqual(report.training, history)
  assert.equal(report.runId, record.runId)
  assert.equal(report.task, 'spellimals-draft-v1')
  assert.equal(report.adapter, undefined)
  assert.equal(report.counts.steps, 5)
  assert.equal(report.counts.terminals, 2)
  assert.equal(report.comparison.modelVerified, false)
  assert.deepEqual(report.trainer, [])
})

test('Malformed data, unsupported versions, extra capabilities and mixed manifests are rejected', async () => {
  const step = (extra: object) => ({ steps: [{ ...transition, ...extra }] })
  const bad: object[] = [
    { version: 2 },
    { kind: 'alt' },
    { runId: '' },
    { task: ' ' },
    { fields: ['x', 'x'] },
    { adapter: 'spellimals' },
    { token: 'secret' },
    { command: 'launch' },
    { elapsedMs: 0 },
    { buffered: 2 },
    { updates: -1 },
    { steps: Array(100001).fill(0) },
    step({ key: '' }),
    step({ reward: null }),
    step({ decision: 2 }),
    step({ terminal: 'false' }),
    step({ observation: [1, 2] }),
    step({ observation: ['1'] }),
    step({ session: 'secret' }),
    step({ agents: [{ name: 'm', mask: [false], action: 0 }] }),
    step({ agents: [{ name: 'm', mask: [true], action: 1 }] }),
    step({ agents: [{ name: 'm' }, { name: 'm' }] }),
    step({ agents: [{ name: 'm', mask: Array(65537).fill(true) }] }),
    { steps: [transition, { ...transition, decision: 2 }] },
    { steps: [transition, { ...transition, key: 'b' }] },
    {
      steps: [
        { ...transition, terminal: true },
        { ...transition, key: 'b', decision: 2 },
      ],
    },
    { metrics: [{ step: 2, values: { loss: 1 } }] },
    { metrics: [{ step: 1, values: {} }] },
    {
      metrics: [
        { step: 1, values: { loss: 1 } },
        { step: 0, values: { loss: 2 } },
      ],
    },
    { metrics: [{ step: 1, values: { loss: 1, ['__proto__']: 2 } }] },
    {
      checkpoints: [
        { id: 'same', step: 0 },
        { id: 'same', step: 1 },
      ],
    },
    { checkpoints: [{ id: 'model', step: 1, path: '../model' }] },
    { checkpoints: [{ id: 'model', step: 2 }] },
  ]
  for (const [i, patch] of bad.entries())
    await assert.rejects(
      analyze(input({ ...record, ...patch })),
      /training\.json/,
      'invalid record #' + i,
    )
  for (const legacy of [
    'inputs.json',
    'completed.json',
    'spec/space.json',
    'run/records.ndjson',
    'run/before/training.json',
  ]) {
    const mixed = input(record)
    mixed.set(legacy, bytes({}))
    await assert.rejects(analyze(mixed), /별도 폴더/)
  }
  const overflow = Buffer.from(JSON.stringify(record).replace('-0.5', '1e999'))
  for (const invalid of [Buffer.from('{'), Buffer.from([0xff]), overflow])
    await assert.rejects(analyze(new Map([[name, invalid]])), /training\.json/)
  await assert.rejects(analyze(new Map([[name, new Uint8Array(16 * 1024 ** 2 + 1)]])), /크기/)
})

test('The desktop picker and browser worker accept a folder with only the portable record', async (t) => {
  const { picker } = createRequire(import.meta.url)('../../../../desktop/rl-records.cjs')
  const root = await mkdtemp(join(tmpdir(), 'editor-rl-history-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const data = bytes(record)
  await writeFile(join(root, name), data)
  await writeFile(join(root, 'unrelated.ts'), '')
  const desktop = picker(() => root)
  const { id, files } = await desktop.run({ kind: 'open' })
  assert.deepEqual(files, [{ name, size: data.length }])
  const read = { kind: 'readRange', id, name, start: 0, length: data.length }
  const selected = await desktop.run(read)
  await desktop.run({ kind: 'close', id })
  await assert.rejects(desktop.run(read))

  type Reply = { report?: Report; error?: string }
  const replies: Reply[] = []
  const worker = {
    postMessage: (reply: Reply) => replies.push(reply),
    onmessage: undefined as
      | undefined
      | ((event: {
          data: { files: [string, Blob][]; sourceRef: string; replay: boolean }
        }) => Promise<void>),
  }
  const old = Object.getOwnPropertyDescriptor(globalThis, 'self')
  Object.defineProperty(globalThis, 'self', { value: worker, configurable: true })
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'self', old)
    else Reflect.deleteProperty(globalThis, 'self')
  })
  await import('../../src/rl/client/import.worker')
  const send = (files: [string, Blob][]) =>
    worker.onmessage!({ data: { files, sourceRef: 'folder', replay: true } })
  const blob = new Blob([selected])
  await send([
    [name, blob],
    ['unrelated.ts', new Blob()],
  ])
  assert.deepEqual(replies[0].report, await analyze(input(record)))
  await send([
    [name, blob],
    ['inputs.json', new Blob()],
  ])
  assert.match(replies[1].error!, /별도 폴더/)
  await send([
    [name, blob],
    [name, blob],
  ])
  assert.match(replies[2].error!, /중복/)
})

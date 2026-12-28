import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { registry } from '../../scripts/rl/runs.mjs'
import { serve } from '../../scripts/rl/server.mjs'
import { bridge } from '../../../../desktop/rl-bridge.cjs'
import { connect } from '../../src/rl/client/index.ts'

async function temp(t) {
  const folder = await mkdtemp(join(tmpdir(), 'editor-rl-presets-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  return folder
}

async function until(check) {
  const deadline = Date.now() + 15000
  while (!check()) {
    assert(Date.now() < deadline, 'manager response timed out')
    await wait(30)
  }
}

const start = { op: 'start', expectedRevision: 0, commandId: 'start', preset: 'test' }
const sample = {
  id: 'test',
  title: '테스트',
  prepare() {
    assert.fail('Should not launch')
  },
}
test('The local registry accepts only unique trusted entries and rejects renderer launch configuration', async (t) => {
  const base = await temp(t)
  const create = (presets) => registry({ base, presets, changed() {} })
  for (const presets of [
    [sample, sample],
    [{ ...sample, id: '../../task' }],
    [{ ...sample, title: '' }],
    [{ ...sample, prepare: undefined }],
  ])
    assert.throws(() => create(presets), /preset/)
  const host = create([sample])
  t.after(() => host.close())
  for (const args of [
    { preset: 'constructor' },
    { preset: 'spellimals-smoke' },
    { preset: ['test'] },
    { preset: '../test' },
    { path: 'file' },
    { args: ['--version'] },
    { command: 'test' },
  ])
    assert.throws(() => host.command({ ...start, ...args }), { status: 400 })
  assert.equal(host.revision, 0)
  assert.equal(host.runs.size, 0)
})

test('A trusted alternate trainer can run once and recover without reinstallation or relaunch', async (t) => {
  const base = await temp(t)
  let launched = 0
  const preset = {
    ...sample,
    path: '/local/path',
    prepare(folder) {
      launched++
      return {
        task: 'controller',
        spaceSha: '1'.repeat(64),
        specSha: '2'.repeat(64),
        args: [
          '--input-type=module',
          '-e',
          `import {mkdirSync,writeFileSync} from 'node:fs'
          import {join} from 'node:path'
          let payload = ''
          for await (const data of process.stdin) payload += data
          const {runId,task} = JSON.parse(payload)
          const folder = process.argv[1]
          mkdirSync(folder)
          writeFileSync(join(folder,'training.json'), JSON.stringify({kind:'everlight.training',version:1,runId,task,fields:[],steps:[]}))`,
          folder,
        ],
        async verify(phase) {
          const { task } = JSON.parse(await readFile(join(folder, 'training.json')))
          return phase === 'completed' && task === 'controller'
        },
      }
    },
  }
  const service = await serve({ base, presets: [preset] })
  try {
    const session = await fetch(service.origin + '/rl/v1/session').then((r) => r.json())
    assert.deepEqual(session.presets, [{ id: sample.id, title: sample.title }])
    const managed = service.runs
    const request = managed.command(start)
    assert.equal(managed.command(start).runId, request.runId)
    await until(() => !managed.busy)
    const run = managed.runs.get(request.runId)
    assert.equal(run.phase, 'completed')
    assert.equal(managed.publicRuns(true)[0].preset, sample.id)
    await until(() => run.reports.size)
    assert.deepEqual(run.reports.get(run.version).training.steps, [])
  } finally {
    await service.close()
  }
  const recovered = registry({ base, changed() {}, presets: [] })
  t.after(() => recovered.close())
  assert.equal(recovered.command(start).status, 'applied')
  assert.equal(launched, 1)
  assert.equal(recovered.publicRuns(true)[0].canControl, false)
  assert.throws(() => recovered.command({ ...start, commandId: 'next', expectedRevision: 1 }), {
    status: 400,
  })
})

const history = {
  kind: 'everlight.training',
  version: 1,
  runId: 'balancer',
  task: 'balance',
  fields: ['tilt'],
  steps: [
    {
      key: 'sample',
      sessionRef: 'env',
      slot: 'left',
      generation: 1,
      episode: 1,
      decision: 1,
      observation: [0.12],
      reward: 0.5,
      terminal: false,
    },
  ],
  metrics: [{ step: 1, values: { loss: 0.02, session: 2 } }],
  checkpoints: [{ id: 'check', step: 1 }],
  elapsedMs: 100,
  buffered: 1,
  updates: 1,
}

test('A desktop spectator follows bounded portable snapshots, fences stale versions and never acquires CLI control', async (t) => {
  const base = await temp(t)
  const source = await temp(t)
  const path = join(source, 'training.json')
  const other = join(source, 'inputs.json')
  async function replace(value) {
    await writeFile(path + '.tmp', JSON.stringify(value))
    await rename(path + '.tmp', path)
  }
  const masks = Array.from({ length: 4 }, (_, i) => ({
    name: 'agent-' + i,
    mask: Array(65536).fill(true),
  }))
  const initial = { ...history, steps: [{ ...history.steps[0], agents: masks }] }
  assert(Buffer.byteLength(JSON.stringify(initial)) > 1048576)
  await replace(initial)
  await writeFile(other, '{}')
  await assert.rejects(serve({ base, presets: [], attach: [source] }), /Ambiguous/)
  await rename(other, other + '.saved')
  const service = await serve({ base, presets: [], attach: [source] })
  let receive, state
  const desktop = bridge(
    () => assert.fail('no picker'),
    (data) => receive?.(data),
    new URL(service.origin).port,
  )
  const client = connect(
    (s) => {
      state = s
    },
    {
      subscribe(listener) {
        receive = listener
        return () => {
          receive = undefined
        }
      },
      run: desktop.run,
    },
  )
  t.after(async () => {
    client.close()
    desktop.dispose()
    await service.close()
  })
  const current = () => state?.runs[0]
  await until(() => current()?.version)
  assert.equal(state.owner, false)
  assert.deepEqual(state.presets, [])
  await client.claim(service.code)
  await assert.rejects(client.start())
  const original = current()
  assert.equal(original.canControl, false)
  assert.equal(original.steps, 1)
  assert.equal(original.buffered, 1)
  await assert.rejects(client.command(original, 'stop'))
  let report,
    invalidations = 0
  const off = client.select(
    original,
    (next) => {
      report = next
    },
    () => {
      invalidations++
      report = undefined
    },
  )
  await until(() => !!report)
  assert.deepEqual(report.fields, history.fields)
  assert.deepEqual(report.training.steps, initial.steps)
  assert.deepEqual(report.training.metrics, history.metrics)
  assert.deepEqual(report.training.checkpoints, history.checkpoints)
  assert.equal(report.training.elapsedMs, 100)
  assert.equal(report.detail, undefined)
  assert.equal(report.advice, undefined)
  assert.equal(report.adapter, undefined)
  const update = {
    ...history,
    steps: [...history.steps, { ...history.steps[0], key: 'last', decision: 2, terminal: true }],
  }
  await replace(update)
  await until(() => report?.training.steps.length === 2)
  assert.equal(report.counts.terminals, 1)
  assert.equal(current().steps, 2)
  assert(current().generation > original.generation)
  assert(invalidations > 0)
  const request = (run, offset = 0) =>
    desktop.run({
      kind: 'request',
      requestId: crypto.randomUUID(),
      path:
        '/runs/' +
        run.id +
        '/training?attempt=' +
        run.attemptId +
        '&version=' +
        run.version +
        '&offset=' +
        offset,
    })
  assert.equal((await request(original)).status, 410)
  assert.equal((await request(current(), -1)).status, 400)
  assert.equal((await request(current(), 1000000)).status, 400)
  for (const corrupt of [
    () => replace({ ...history, runId: 'other' }),
    () => replace({ ...history, steps: [{}] }),
    () => writeFile(other, '{}'),
  ]) {
    const previous = current()
    await corrupt()
    await until(() => !current().version && !report)
    assert.equal(current().steps, 0)
    assert.equal(current().buffered, 0)
    assert.equal(current().updates, 0)
    assert.equal((await request(previous)).status, 410)
    await rm(other, { force: true })
    await replace(history)
    await until(() => report?.training.steps.length === 1)
    assert.equal(current().error, undefined)
  }
  off()
})

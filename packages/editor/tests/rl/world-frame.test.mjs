import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, readdir, rm, symlink, writeFile, rename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { bridge } from '../../../../desktop/rl-bridge.cjs'
import { install } from '../../scripts/rl/presets.mjs'
import { serve } from '../../scripts/rl/server.mjs'
import { connect } from '../../src/rl/client/index.ts'

const sample = {
  id: 'frame-test',
  title: 'Frame test',
  worldView: { kind: 'test-view', slots: ['A', 'B'] },
  prepare(folder) {
    return {
      task: 'frames',
      spaceSha: '1'.repeat(64),
      specSha: '2'.repeat(64),
      args: [
        '--input-type=module',
        '-e',
        `
        import {existsSync, mkdirSync,writeFileSync,renameSync} from 'node:fs'
        import {join} from 'node:path'
        import {setTimeout as wait} from 'node:timers/promises'
        const directory=process.env.EVERLIGHT_WORLD_FRAMES
        const folder=process.argv[1]
        mkdirSync(folder)
        writeFileSync(join(directory,'A.pending'),JSON.stringify({slot:'A',episode:1,generation:1,decision:0,sequence:1,scene:{frame:24},ignored:'not public'}))
        renameSync(join(directory,'A.pending'),join(directory,'A.json'))
        const timeout=Date.now()+15000
        while(Date.now()<timeout && !existsSync(join(folder,'done')))await wait(25)
        `,
        folder,
      ],
      verify: (phase) => phase === 'completed',
    }
  },
}
async function until(predicate) {
  const deadline = Date.now() + 20000
  while (!predicate()) {
    assert(Date.now() < deadline, 'timeout')
    await wait(30)
  }
}
test('Only trusted presets can opt in and slot names cannot cross the frame folder', () => {
  assert.deepEqual(install().get('spellimals-smoke').worldView, {
    kind: 'spellimals-v1',
    slots: ['A', 'B', 'C', 'D'],
  })
  assert.throws(
    () => install([{ ...sample, worldView: { ...sample.worldView, kind: 'spellimals-v1' } }]),
    /world view/,
  )
  for (const slots of [[], ['..'], ['/tmp'], ['one', 'one'], ['A/B'], [''], Array(33).fill('valid')]) {
    assert.throws(() => install([{ ...sample, worldView: { kind: 'other', slots } }]), /world view/)
  }
  assert.equal(install([{ ...sample, worldView: undefined }]).get(sample.id).worldView, undefined)
})

test('A desktop spectator reads only published frames of its live attempt, before any commit', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'editor-frame-test-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const checked = Promise.withResolvers()
  const preset = {
    ...sample,
    prepare(folder) {
      return { ...sample.prepare(folder), verify: () => checked.promise }
    },
  }
  const service = await serve({ base, presets: [preset] })
  let receive, state, run
  const desktop = bridge(
    () => assert.fail('no picker'),
    (data) => receive?.(data),
    new URL(service.origin).port,
  )
  const client = connect((s) => (state = s), {
    run: desktop.run,
    subscribe(fn) {
      receive = fn
      return () => (receive = undefined)
    },
  })
  t.after(async () => {
    checked.resolve(true)
    client.close()
    desktop.dispose()
    if (run && existsSync(run.folder)) await writeFile(join(run.folder, 'done'), '')
    await until(() => !service.runs.busy)
    await service.close()
  })
  await until(() => state?.connected)
  const { runId } = service.runs.command({
    op: 'start',
    commandId: 'new-job',
    preset: sample.id,
    expectedRevision: 0,
  })
  run = service.runs.runs.get(runId)
  await until(() => state.runs[0]?.worldView && existsSync(join(run.frames.directory, 'A.json')))
  const selected = state.runs[0]
  const directory = run.frames.directory
  assert.equal(selected.version, 0)
  assert.equal(state.owner, false)
  assert(!JSON.stringify(selected).includes(directory))
  assert.deepEqual(selected.worldView, sample.worldView)
  assert(!directory.startsWith(base))
  const read = (slot, after = 0, signal = new AbortController().signal) =>
    client.worldFrame(selected, slot, after, signal)
  assert.deepEqual(await read('A'), {
    slot: 'A',
    episode: 1,
    generation: 1,
    decision: 0,
    sequence: 1,
    scene: { frame: 24 },
  })
  assert.equal(await read('B'), undefined)
  assert.equal(await read('A', 1), undefined)
  await assert.rejects(read('A', 0, AbortSignal.abort()), { name: 'AbortError' })
  await assert.rejects(read('../A'))
  await assert.rejects(read('A', -1))
  const url =
    service.origin + '/rl/v1/runs/' + runId + '/frame?attempt=' + run.attemptId + '&slot=A&after=0'
  assert.equal((await fetch(url)).status, 403)
  const session = await fetch(service.origin + '/rl/v1/session')
  const headers = { cookie: session.headers.get('set-cookie').split(';')[0] }
  const status = async (path) => (await fetch(path, { headers })).status
  assert.equal(await status(url.replace(run.attemptId, 'stale')), 409)
  assert.equal(await status(url.replace('slot=A', 'slot=..')), 400)
  assert.equal(await status(url.replace('after=0', 'after=-1')), 400)
  assert.equal(await status(url + '&slot=B'), 400)
  const next = join(directory, 'B.json')
  await writeFile(next, await readFile(join(directory, 'A.json')))
  await assert.rejects(read('B'), { status: 400 })
  await writeFile(next, Buffer.alloc(512 * 1024 + 1))
  await assert.rejects(read('B'), { status: 413 })
  await rename(next, next + '.old')
  await symlink(next + '.old', next)
  await assert.rejects(read('B'), { status: 400 })
  const update = join(directory, 'next')
  await writeFile(
    update,
    JSON.stringify({
      slot: 'A',
      episode: 2,
      generation: 2,
      decision: 1,
      sequence: 6,
      scene: { frame: 19 },
    }),
  )
  await rename(update, join(directory, 'A.json'))
  assert.equal((await read('A', 1)).scene.frame, 19)
  // Hold a successful frame read until after the channel has retired.
  const opened = Promise.withResolvers()
  const unblocked = Promise.withResolvers()
  const readFrame = run.frames.read
  run.frames.read = async (...args) => {
    const frame = await readFrame(...args)
    opened.resolve(frame)
    await unblocked.promise
    return frame
  }
  const late = fetch(url, { headers })
  assert.equal((await opened.promise).sequence, 6)
  await writeFile(join(run.folder, 'done'), '')
  await until(() => run.phase === 'checking' && !state.runs[0].worldView)
  assert(!existsSync(directory))
  unblocked.resolve()
  for (const res of [await late, await fetch(url, { headers })]) {
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), {
      instance: state.instance,
      runId,
      attemptId: run.attemptId,
      slot: 'A',
    })
  }
  assert.equal(await status(url.replace(run.attemptId, 'stale')), 409)
  assert.equal(await status(url.replace('slot=A', 'slot=X')), 400)
  assert.equal(await status(url.replace('after=0', 'after=99999999999999999999')), 400)
  checked.resolve(true)
  await until(() => !service.runs.busy && !state.runs[0].worldView)
  assert.equal(run.phase, 'completed')
  assert(!existsSync(directory))
  assert.deepEqual(await readdir(run.folder), ['done'])
  assert.equal(await status(url), 404)
  await assert.rejects(read('A'))
  assert(!(await readFile(join(base, 'commands.ndjson'), 'utf8')).includes(directory))
})

test('An old reply cannot paint a different slot, manager, attempt, or a retired view', async () => {
  let receive, state, respond
  const run = { id: 'job', attemptId: 'first', worldView: sample.worldView, version: 0 }
  const client = connect((s) => (state = s), {
    subscribe(fn) {
      receive = fn
      return () => {}
    },
    async run(cmd) {
      if (cmd.kind !== 'request') return
      if (cmd.path === '/session')
        return { status: 200, value: { major: 1, instance: 'manager', csrf: 'test' } }
      return new Promise((resolve) => {
        respond = (value) => resolve({ status: 200, value })
      })
    },
  })
  try {
    await until(() => receive)
    const summary = {
      instance: 'manager',
      epoch: 'a',
      seq: 1,
      revision: 1,
      owner: false,
      runs: [run],
      skipped: 0,
    }
    receive(summary)
    assert(state.connected)
    const read = () => client.worldFrame(run, 'A', 0, new AbortController().signal)
    const valid = {
      instance: 'manager',
      runId: 'job',
      attemptId: 'first',
      slot: 'A',
      frame: { slot: 'A', episode: 1, generation: 1, decision: 1, sequence: 1, scene: {} },
    }
    for (const wrong of [
      { slot: 'B' },
      { attemptId: 'stale' },
      { instance: 'other' },
      { runId: 'stale' },
      { frame: { ...valid.frame, slot: 'B' } },
      { frame: { ...valid.frame, sequence: 0 } },
    ]) {
      const pending = read()
      respond({ ...valid, ...wrong })
      await assert.rejects(pending)
    }
    const pending = read()
    receive({ ...summary, seq: 2, runs: [{ ...run, worldView: undefined }] })
    respond(valid)
    await assert.rejects(pending)
  } finally {
    client.close()
  }
})

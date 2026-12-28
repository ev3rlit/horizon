// Characterize the existing worker, recorded battle and local observation contracts.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { authorize, pin, valid } from '../../../packages/engine/src/observation/index.ts'
import { observeWorld } from '../../../packages/editor/src/rl/platform/worldFrames.ts'
import { readFrame } from '../../../packages/editor/src/rl/spellimals/frame.ts'
import { open, replay, resume, verdict } from '../../../examples/spellimals/journey.ts'
import { project } from '../../../examples/spellimals/learning/frame.ts'
import { createHost, take } from '../../../examples/spellimals/learning/host.ts'
import { space } from '../../../examples/spellimals/learning/task.ts'

const json = (v) => JSON.parse(JSON.stringify(v))

function permissions() {
  const query = {
    source: 'public',
    scope: 'room',
    generation: 1,
    revision: 2,
    at: 6,
    committedThrough: 6,
    values: { hp: 5, hidden: 9 },
    fields: ['hp'],
  }
  const grant = authorize({ id: 'test', scope: 'room', generation: 1, span: [0, 10], fields: ['hp'] })
  const denied = [
    pin(query, json(grant)),
    pin({ ...query, fields: ['hidden'] }, grant),
    pin({ ...query, generation: 2 }, grant),
    pin({ ...query, at: 7 }, grant),
  ].map((r) => r.error.code)
  assert.deepEqual(denied, ['cine.authority', 'cine.authority', 'cine.generation', 'cine.future'])
  const read = take(pin(query, grant))
  assert.deepEqual(read.values, { hp: 5 })
  assert(valid(read))
  assert(!valid({ ...read }))
  grant.revoke()
  assert(!valid(read))
  assert.equal(read.values.hp, 5)
  assert.equal(pin(query, grant).error.code, 'cine.authority')
  read.release()
  console.log('pin', { denied, validAfterRevoke: valid(read), retained: read.values.hp })
}

// Inject two valid, complete frames in reverse tick order. Only the third sequence is a duplicate.
async function pollOrder(newer, older) {
  const inputs = [newer, older, newer].map((sample, i) => ({ ...sample, sequence: i ? 2 : 1 }))
  const accepted = []
  const done = Promise.withResolvers()
  const previous = globalThis.document
  globalThis.document = new EventTarget()
  const close = observeWorld(
    'A',
    async () => inputs.shift() ?? done.resolve(),
    (frame) => accepted.push(readFrame(frame).frame),
    () => done.reject(Error('failed to read frame')),
    () => done.reject(Error('no frames received')),
  )
  const timer = setTimeout(() => done.reject(Error('poll timeout')), 5000)
  try {
    await done.promise
    assert.deepEqual(accepted, [newer.scene.frame, older.scene.frame])
    console.log('poll', { sequences: [1, 2, 2], accepted })
  } finally {
    close()
    clearTimeout(timer)
    if (previous === undefined) delete globalThis.document
    else globalThis.document = previous
  }
}

// No editor, monitor or subscription. Read the file only after each reset, then during step 1.
export async function battleProbe() {
  const dir = await mkdtemp(join(tmpdir(), 'viewport-analysis-'))
  const records = []
  const host = createHost({ frames: dir, record: (r) => records.push(r) })
  const api = host.sessions
  const session = () => take(api.openSession({ space, slots: ['A'] }))
  async function frame(seed, decision, final) {
    const until = performance.now() + 20000
    do {
      const raw = await readFile(join(dir, 'A.json'), 'utf8').catch((error) => {
        if (error.code !== 'ENOENT') throw error
      })
      if (raw) {
        const f = JSON.parse(raw)
        if (f.scene.seed === seed && f.decision === decision && !!f.scene.outcome === final) return f
      }
      await delay(2)
    } while (performance.now() < until)
    assert.fail('missing frame ' + JSON.stringify({ seed, decision, final }))
  }
  const reset = (s, seed) =>
    api.resetBatch({ session: s.session, request: 1, rows: [{ token: s.tokens[0], seed }] })
  try {
    const one = session(),
      two = session()
    assert.notEqual(one.session, two.session)
    const first = take(await reset(one, 47341)).rows[0]
    const a = await frame(47341, 0, true)
    const second = take(await reset(two, 102)).rows[0]
    const b = await frame(102, 0, true)
    assert.deepEqual(first.token, second.token)
    assert.equal(records.length, 2)
    assert(records.every((r) => r.threadId > 0))
    assert.notDeepEqual(records[0].address, records[1].address)
    assert(b.sequence > a.sequence)
    for (const f of [a, b]) {
      assert.deepEqual(Object.keys(f).sort(), [
        'decision',
        'episode',
        'generation',
        'scene',
        'sequence',
        'slot',
      ])
      for (const key of Object.keys(first.token)) assert.equal(f[key], first.token[key])
    }
    assert.deepEqual(await readdir(dir), ['A.json'])
    assert.deepEqual(
      host.snapshot().rows.map((r) => r.event.seed),
      [102],
    )
    console.log('two sessions', {
      token: first.token,
      seeds: [a.scene.seed, b.scene.seed],
      files: await readdir(dir),
    })

    const pending = api.stepBatch({
      session: one.session,
      request: 2,
      rows: [{ token: first.token, actions: [8] }],
    })
    const live = await frame(47341, 1, false)
    const before = host.inspect().transitions
    const result = take(await pending)
    assert.equal(before, 0)
    assert.equal(result.rows[0].token.decision, 1)
    assert.equal(host.inspect().transitions, 1)
    const terminal = await frame(47341, 1, true)
    const { event } = records[2]
    assert.equal(records[2].session, one.session)
    assert.equal(event.log.turns.length, 1)
    const changed = structuredClone(event.log)
    changed.turns[0].damage[0]++
    assert.throws(() => replay(changed), /diverged at round 1/)
    assert.deepEqual(resume(changed).party, resume(event.log).party)
    const play = open(replay(event.log))
    const copy = open(resume(event.log))
    try {
      for (const sample of [live, terminal]) {
        const scene = readFrame(sample)
        for (const battle of [play, copy]) {
          while (battle.frame < scene.frame) assert(battle.tick())
          const state = ({ x, z, hp, steps }) => [x, z, hp, steps]
          assert.deepEqual(battle.fighters.map(state), scene.fighters.map(state))
          assert.equal(battle.missiles.length, scene.missiles.length)
          assert.deepEqual(json(project(battle)), json(scene))
        }
      }
      assert.deepEqual(verdict(play.result()), event.verdict)
      assert.deepEqual(verdict(copy.result()), event.verdict)
      console.log('step', {
        before,
        live: live.scene.frame,
        after: host.inspect().transitions,
        verdict: event.verdict,
      })
    } finally {
      play.dispose()
      copy.dispose()
    }
    return { live, terminal, log: event.log }
  } finally {
    await host.close()
    const { leases, sessions, workers, outstanding } = host.inspect()
    assert.deepEqual([leases, sessions, workers, outstanding], [0, 0, 0, 0])
    await rm(dir, { recursive: true, force: true })
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  permissions()
  const { live, terminal } = await battleProbe()
  await pollOrder(terminal, live)
}

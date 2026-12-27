import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { open, start } from '../journey'
import { project, type GameFrame } from './frame'
import { createHost, take, type RecordRow } from './host'
import { createLease, space } from './task'

type Frame = {
  slot: string
  episode: number
  generation: number
  decision: number
  sequence: number
  scene: GameFrame
}

async function frame(dir: string, slot: string, ready: (f: Frame) => boolean) {
  const until = performance.now() + 10000
  do {
    const raw = await readFile(join(dir, slot + '.json'), 'utf8').catch((e) => {
      if (e.code !== 'ENOENT') throw e
    })
    if (raw) {
      const f: Frame = JSON.parse(raw)
      assert.deepEqual(Object.keys(f).sort(), [
        'decision',
        'episode',
        'generation',
        'scene',
        'sequence',
        'slot',
      ])
      assert.equal(f.slot, slot)
      assert.equal(f.generation, f.episode)
      assert.equal(f.scene.round, f.decision + 1)
      assert(f.sequence > 0)
      if (ready(f)) return f
    }
    await delay(2)
  } while (performance.now() < until)
  assert.fail('Missing frame for ' + slot)
}

test('worker snapshots show the running battle before the batch commits, without changing any result', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'spellimals-view-'))
  const records: RecordRow[] = []
  const host = createHost({ frames: dir, record: (r) => records.push(r) })
  const reference = createLease()
  t.after(async () => {
    reference.close()
    await host.close()
    await rm(dir, { recursive: true, force: true })
  })
  const api = host.sessions
  const slots = ['A', 'B', 'C', 'D']
  const seeds = [47341, 102, 110000, 110001]
  const { session, tokens } = take(api.openSession({ space, slots }))
  const rows = tokens.map((token, i) => ({ token, seed: seeds[i] }))
  let request = 1
  const pending = api.resetBatch({ session, request, rows })
  const active = await frame(dir, 'A', () => true)
  assert(!active.scene.outcome)
  assert.equal(records.length, 0)
  const fight = open(start(seeds[0]))
  try {
    while (fight.frame < active.scene.frame) assert(fight.tick())
    assert.deepEqual(active.scene, JSON.parse(JSON.stringify(project(fight))))
  } finally {
    fight.dispose()
  }
  const first = take(await pending)
  const results = await Promise.all(slots.map((slot) => frame(dir, slot, (f) => !!f.scene.outcome)))
  for (const [i, f] of results.entries()) {
    const row = records.find((r) => r.slot === f.slot)!
    assert(row.threadId > 0)
    assert.equal(f.scene.seed, seeds[i])
    assert.equal(f.episode, 1)
    assert.equal(f.decision, 0)
    assert.equal(f.scene.frame, row.event.verdict.frame)
    assert.equal(f.scene.outcome, row.event.verdict.outcome)
  }
  assert.deepEqual(records[0].event.point, reference.reset(seeds[0]))
  let token = first.rows[0].token
  let last = results[0]
  assert(last.sequence > active.sequence)
  for (const action of [8, 2, 0, 1]) {
    const step = { session, request: ++request, rows: [{ token, actions: [action] }] }
    token = take(await api.stepBatch(step)).rows[0].token
    const f = await frame(dir, 'A', (f) => f.decision === token.decision && !!f.scene.outcome)
    assert(f.sequence > last.sequence)
    assert.equal(f.scene.frame, records.at(-1)!.event.verdict.frame)
    assert.deepEqual(records.at(-1)!.event.point, reference.step([action]))
    take(await api.stepBatch(step))
    last = f
  }
  const reset = { session, request: ++request, rows: [{ token, seed: seeds[0] }] }
  take(await api.resetBatch(reset))
  assert(records.at(-1)!.event.tailReset)
  let other = first.rows[1].token
  for (const action of [14, 0, 14, 0]) {
    const rows = [{ token: other, actions: [action] }]
    other = take(await api.stepBatch({ session, request: ++request, rows })).rows[0].token
  }
  const next = { session, request: ++request, rows: [{ token: other, seed: 110002 }] }
  take(await api.resetBatch(next))
  const second = await frame(dir, 'B', (f) => f.episode === 2 && !!f.scene.outcome)
  assert.equal(second.scene.seed, 110002)
  assert.equal(second.decision, 0)
  assert(second.sequence > results[1].sequence)
  take(await api.closeSession(session))
  const recovery = await host.recover(records)
  take(await api.closeSession(recovery.session))
  assert.deepEqual(await frame(dir, 'A', () => true), last)
  assert.equal(host.inspect().traceErrors, 0)
})

test('a failed spectator write does not fail the training batch', async (t) => {
  const host = createHost({ frames: join(import.meta.filename, 'missing') })
  t.after(() => host.close())
  const { session, tokens } = take(host.sessions.openSession({ space, slots: ['A'] }))
  const reset = { session, request: 1, rows: [{ token: tokens[0], seed: 47341 }] }
  assert.equal(take(await host.sessions.resetBatch(reset)).rows[0].status, 'ready')
  assert.equal(host.inspect().traceErrors, 0)
})

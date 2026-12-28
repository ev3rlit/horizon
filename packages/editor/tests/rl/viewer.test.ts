import assert from 'node:assert/strict'
import { test } from 'node:test'
import { open, start } from '../../../../examples/spellimals/journey'
import { project } from '../../../../examples/spellimals/learning/frame'
import { readFrame } from '../../src/rl/spellimals/frame'
import { observeWorld } from '../../src/rl/platform/worldFrames'
import type { WorldFrame } from '../../src/rl/client'

const sample = (sequence: number): WorldFrame => ({
  slot: 'B',
  sequence,
  generation: 2,
  episode: 2,
  decision: 2,
  scene: {},
})

test('a viewer only accepts the selected battle and known, finite game data', () => {
  const battle = open(start(101001))
  try {
    for (let i = 0; i < 40; i++) battle.tick()
    const scene = project(battle)
    const frame = { ...sample(1), decision: 0, scene }
    assert.deepEqual(readFrame(frame), scene)
    assert.throws(() => readFrame({ ...frame, decision: 1 }), /스텝/)
    for (const patch of [{ kind: 'unknown' }, { coat: 10000 }, { x: Infinity }, { hp: NaN }]) {
      const invalid = structuredClone(frame)
      Object.assign(invalid.scene.fighters[0], patch)
      assert.throws(() => readFrame(invalid))
    }
    assert.throws(() => readFrame({ ...frame, scene: { ...scene, frame: 500000 } }))
  } finally {
    battle.dispose()
  }
})

test('the latest-frame reader discards previous worlds, stale episodes and hidden requests', async (t) => {
  const visibility = Object.assign(new EventTarget(), { hidden: false })
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', { value: visibility, configurable: true })
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'document', descriptor)
    else Reflect.deleteProperty(globalThis, 'document')
  })
  const change = (hidden: boolean) => {
    visibility.hidden = hidden
    visibility.dispatchEvent(new Event('visibilitychange'))
  }
  const reads: { after: number; signal: AbortSignal; send: (frame: WorldFrame) => void }[] = []
  const seen: number[] = []
  const stop = observeWorld(
    'B',
    (after, signal) => new Promise((send) => reads.push({ after, signal, send })),
    (frame) => seen.push(frame.sequence),
    () => assert.fail(),
    () => assert.fail(),
  )
  assert.equal(reads.length, 1)
  change(true)
  assert(reads[0].signal.aborted)
  reads[0].send(sample(12))
  await Promise.resolve()
  assert.deepEqual(seen, [])
  for (const next of [
    sample(3),
    { ...sample(4), slot: 'C' },
    sample(2),
    { ...sample(5), generation: 1 },
    { ...sample(6), episode: 1 },
    { ...sample(7), decision: 1 },
    { ...sample(8), generation: 3, episode: 3, decision: 0 },
  ]) {
    change(false)
    reads.at(-1)!.send(next)
    await Promise.resolve()
    change(true)
  }
  assert.deepEqual(seen, [3, 8])
  assert.deepEqual(
    reads.map((r) => r.after),
    [0, 0, 3, 3, 3, 3, 3, 3],
  )
  change(false)
  const last = reads.at(-1)!
  stop()
  assert(last.signal.aborted)
  last.send({ ...sample(10), generation: 4 })
  change(false)
  await Promise.resolve()
  assert.equal(reads.at(-1), last)
  assert.deepEqual(seen, [3, 8])
})

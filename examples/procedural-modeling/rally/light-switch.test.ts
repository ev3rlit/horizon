import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecordingDevice } from '../../../packages/rendering/src/backend'
import { camera } from './camera'
import { buildV4 } from './car'
import { markedEnvironment } from './specimens'
import { photoWorld } from './photography'
import { replacement, requests } from './light-switch'
import { base } from './parts'
test('Only the most recent light is eligible to present and superseded resources are retired', async () => {
  const d = createRecordingDevice({ compute: false })
  const car = buildV4(),
    env = markedEnvironment('constant')
  const world = photoWorld(env)(car, car.artifact(), base, 'studio')
  const pending = requests()
  const open = (current: () => boolean) =>
    replacement(d, env, 'studio', 'photo', world, camera('Bfront'), [320, 180], current, (_, fn) => fn())
  try {
    const old = pending.next(),
      b = open(pending.next()),
      c = pending.next()
    assert.equal(old(), false)
    assert.equal(await b, undefined)
    assert.deepEqual(d.live, [])
    const next = await open(c)
    assert.ok(next)
    const { renderer, view } = next
    try {
      view.render({ time: 1, delta: 1 / 60, cut: true })
      const record = view.inspect()
      assert.ok(record.passes.some((p) => p.pass === 'present.show' && p.state === 'ran'))
      assert.equal(record.metrics['render.probes.faces'] ?? 0, 0)
      pending.cancel()
      assert.ok(!c())
    } finally {
      view.dispose()
      renderer.dispose()
    }
    assert.deepEqual(d.live, [])
  } finally {
    d.dispose()
  }
})

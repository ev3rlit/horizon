import { test } from 'node:test'
import assert from 'node:assert/strict'
import { evaluateField, sampleRaster } from '@everlight/rendering/features'
import { coast } from '../coast'
import { channels, currents, inlet, levelAt, estuaryLevel } from './ridge'

test('D08 both river beds stay submerged along the entire 512 m descent and split around the dry bar', () => {
  const height = inlet()
  const flow = currents()
  const mean = evaluateField(estuaryLevel)
  const floor = (x: number, z: number) => sampleRaster(height, x, z, { filter: 'cubic' })
  for (let z = 512; z >= 0; z--) {
    const level = levelAt(z)
    assert.ok(level >= levelAt(z - 1))
    assert.ok(Math.abs(Number(mean(0, 0, z)) - level) < 1e-5)
    const [west, east] = channels(z)
    for (const x of [west, east]) {
      assert.ok(floor(x, z) < level - 1, 'dry bed at ' + z)
      if (z >= 64) assert.ok(sampleRaster(flow, x, z, { channel: 1 }) < 0, 'inverted flow at ' + z)
    }
    if (z >= 75 && z <= 195) assert.ok(floor((west + east) * 0.5, z) > level, 'submerged bar at ' + z)
  }
  assert.equal(levelAt(-5), 0)
  assert.ok(height.data.every(Number.isFinite))
  assert.ok(height.data.some((y) => y > 600))
})

test('D08 the full walk has one mean-water crossing regardless of frame rate or changes in lighting, waves and cover', () => {
  for (const rate of [24, 60, 120]) {
    const next = coast.create()
    const tick = (action?: string) => next({ action, time: 0, dt: 1 / rate, keys: new Set<string>() })
    assert.equal(tick('능선').metrics.입수, '0회')
    let frame = tick('자동 이동')
    for (let i = 0; i < 27 * rate; i++) frame = tick()
    assert.equal(frame.metrics.입수, '1회')
    assert.ok(frame.eye[2] <= -12)
    for (const action of ['파고 변경', '시간대 변경', '건조 / 초지']) {
      const changed = tick(action)
      assert.equal(changed.metrics.지면, frame.metrics.지면)
      assert.equal(changed.metrics.수위, frame.metrics.수위)
      assert.equal(changed.metrics.입수, '1회')
      assert.equal(changed.scene!.world.instances, frame.scene!.world.instances)
    }
  }
})

test('D08 the gallery opening shot can be replayed as one input without duplicating the water entry', () => {
  const step = coast.create()
  const shot = () => step({ time: 0, dt: 0, keys: new Set(), action: '해질녘 물가' })
  const frame = shot()
  assert.equal(frame.metrics.시각, '해질녘')
  assert.equal(frame.metrics.입수, '1회')
  assert.equal(frame.metrics.풍속, '8 m/s')
  assert.deepEqual(shot().metrics, frame.metrics)
})

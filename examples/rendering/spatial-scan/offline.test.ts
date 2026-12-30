import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRenderer } from '@everlight/rendering/host'
import { createRecordingDevice } from '@everlight/rendering/device'
import { captureFrame, restoreFrame, output, realtime } from '@everlight/rendering/offline'
import { scanFrame, scanPlayback, sweep, shaftDistance } from './offline'
import { fields, evaluateField } from '@everlight/rendering/features'
import { readFileSync } from 'node:fs'

const shots = JSON.parse(
  readFileSync(
    new URL(
      '../../../docs/features/rendering/offline-path-tracing/fixtures/02/shots.json',
      import.meta.url,
    ),
    'utf8',
  ),
)
const sensors = JSON.parse(
  readFileSync(
    new URL(
      '../../../docs/features/rendering/offline-path-tracing/fixtures/02/native.json',
      import.meta.url,
    ),
    'utf8',
  ),
)
for (const i of [0, 1, 2] as const)
  test('Offline input ' + i + ' keeps the frozen view on both raster plans', async () => {
    const frame = scanFrame(i === 0 ? 0 : 1, { detail: i === 2 })
    const saved = captureFrame(frame)
    assert.deepEqual(saved.scene.camera, shots.views[i].camera)
    assert.deepEqual(frame.size, sensors.views[i].size)
    assert.deepEqual(restoreFrame(saved), frame)
    const preview = await output(frame, realtime())
    assert.equal(preview.scene.world.instances.length, i ? 1593 : 3946)
    assert.equal(preview.scene.document.materials.length, i ? 7 : 14)
    assert.equal(preview.viewKey, frame.viewKey)
    for (const language of ['wgsl', 'glsl'] as const) {
      const device = createRecordingDevice({ language, compute: language === 'wgsl' })
      const renderer = createRenderer({ device })
      try {
        const view = await renderer.view({ ...preview.scene, id: 'shared' })
        view.render({ time: preview.time, delta: 0, cut: true })
        assert(device.commands.some((c) => c.kind === 'raster' && c.label === 'bloom.apply'))
      } finally {
        renderer.dispose()
        device.dispose()
      }
    }
  })

test('Playback matches fresh camera, clock, edit and shot observations', () => {
  const play = scanPlayback()
  for (const shot of [0, 1] as const) {
    const size = shot ? ([344, 144] as const) : ([160, 240] as const)
    const initial = play(shot, { frame: 0, size })
    const moving = { frame: 184, size, dx: 0.002, shutter: 2 }
    const next = play(shot, moving)
    assert.equal(next.sourceKey, initial.sourceKey)
    assert.notEqual(next.viewKey, initial.viewKey)
    assert.deepEqual(next, scanFrame(shot, moving))
    const changed = { ...moving, gain: 0, sunSide: -1 }
    assert.deepEqual(play(shot, changed), scanFrame(shot, changed))
    assert.deepEqual(play(shot, { frame: 0, size }), initial)
  }
})

test('Shared spatial waves for arbitrary seeking, edits, reset and signal-off', () => {
  const ground = fields.distance(0, 0)
  const sample = (wave: ReturnType<typeof sweep>, time: number, strength = 1) =>
    evaluateField(wave.front, { inputs: { 'time.seconds': time, 'survey.gain': strength } })
  for (const radius of [64, 80, 64]) {
    const wave = sweep(ground, radius)
    assert.equal(sample(wave, 7.68)(radius * 0.64, 0, 0), 1)
    assert.equal(sample(wave, 7.68, 0)(radius * 0.64, 0, 0), 0)
    const values = Array.from({ length: 288 }, (_, n) => sample(wave, n / 24)((n * radius) / 288, 0, 0))
    for (let n = 287; n >= 0; n--)
      assert.equal(sample(wave, n / 24)((n * radius) / 288, 0, 0), values[n])
    for (const {
      position: [x, , z],
    } of shots.desert.marks) {
      const time = (12 * Math.hypot(x, z)) / radius
      assert.equal(sample(wave, time)(x, 0, z), 1)
    }
  }
  for (const weight of [0.66, 1, 0.66])
    assert.equal(sample(sweep(shaftDistance(weight), 108), 7.68)(0, 72 + 69.12 / weight, -60), 1)
  assert.throws(() => sweep(ground, 0))
  assert.throws(() => shaftDistance(0))
})

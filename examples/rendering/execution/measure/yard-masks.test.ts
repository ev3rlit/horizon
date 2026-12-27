import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRecordingDevice } from '@everlight/rendering/device'
import { day, type Frame } from './day'
import { maskDepth, traceMasks } from './yard-masks'
import { maskTape, packMask, readTape } from './yard-regions'

test('The two day geometry programs receive mask tags only in a retained diagnostic view', async () => {
  for (const language of ['wgsl', 'glsl'] as const) {
    const device = createRecordingDevice({ language, compute: language === 'wgsl' })
    const build = device.createPipeline
    const tagged: string[] = []
    device.createPipeline = (desc) => {
      const p = desc.program
      if (p.key.endsWith('/diagnostic/yard-mask')) {
        const code = language === 'wgsl' ? p.wgsl!.source.code : p.glsl!.fragment.code
        assert.match(
          code,
          p.label === 'geometry.draw/ground'
            ? /yardBed = amount >= 0\.7/
            : /surface_pack_normal\(surface\)\.xyz, -2\.0/,
        )
        const directory = process.env.EVERLIGHT_GRAVEL_SHADERS
        if (directory) {
          mkdirSync(directory, { recursive: true })
          writeFileSync(join(directory, 'mask-' + p.label.split('/').at(-1) + '.' + language), code)
        }
        tagged.push(p.label)
      }
      return build.call(device, desc)
    }
    const before = device.createPipeline
    const restore = traceMasks(device)
    const replay = await day(device, 'half', true)
    try {
      restore()
      assert.equal(device.createPipeline, before)
      assert.deepEqual([...new Set(tagged)].sort(), ['geometry.draw/ground', 'geometry.draw/stone'])
      await replay.next(false)
    } finally {
      replay.close()
      assert.deepEqual(device.live, [])
      device.dispose()
    }
  }
})

test('Signed masks preserve exact depth, original visibility, camera and frame identity', async () => {
  const d = Float32Array.of(0.1234, 0.5678, 0.1888, 0)
  const n = new Float32Array(16)
  n[3] = -1
  n[7] = -2
  const { out, shore, rock } = maskDepth(d, n)
  assert.deepEqual(Array.from(out), [d[0], -d[1], 0, 0])
  assert.deepEqual([shore, rock], [1, 1])
  const device = createRecordingDevice()
  const replay = await day(device, 'half', false)
  let capture: Frame
  try {
    const { data } = await replay.next(false)
    capture = { ...data, renderSize: [2, 2], outputSize: [2, 2] }
  } finally {
    replay.close()
    assert.deepEqual(device.live, [])
    device.dispose()
  }
  const row = { data: capture, bytes: Buffer.from(out.buffer).toString('base64'), shore, rock }
  const key = { run: 'a', session: 'b', generation: 1 }
  const packed = maskTape(key, 2, 2, [packMask(row, capture)])
  const raw = JSON.stringify(packed)
  const { targets } = readTape(raw, [capture]).frames[0]
  assert.deepEqual([...targets.shore!.projection], [[0, 0, d[0], true]])
  assert.deepEqual([...targets.rock!.projection], [[1, 0, d[1], true]])
  assert.equal(targets.wheel, null)
  assert.equal(targets.rock!.firstRevision, 1)
  assert.throws(() => packMask(row, { ...capture, seq: 1 }))
  assert.throws(() => readTape(raw, [{ ...capture, position: [1, 2, 4] }]))
  packed.frames[0].sha256 = 'wrong'
  assert.throws(() => readTape(JSON.stringify(packed), [capture]).frames[0].targets)
  n[15] = -1
  assert.throws(() => maskDepth(d, n))
  n[3] = -3
  assert.throws(() => maskDepth(d, n))
})

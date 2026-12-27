import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRecordingDevice } from '@everlight/rendering/device'
import { day, scenes } from './day'
import { nativeFrame, validatePredecessor } from './resolution'
import { tape } from '../battle'
import type { DeviceInfo } from './page'

test('Each original resolution has a 60 Hz reference and a single-variable 30 Hz candidate', () => {
  for (const [base, reference, candidate] of [
    [scenes.half, scenes.referenceHalf, scenes.whole30Half],
    [scenes.base, scenes.reference, scenes.whole30],
    [scenes.base720, scenes.reference720, scenes.whole30_720],
    [scenes.base1080, scenes.reference1080, scenes.whole30_1080],
  ]) {
    assert.deepEqual(reference, { ...base, hz: 60, parts: 1 })
    assert.deepEqual(candidate, { ...reference, hz: 30 })
    const size = [base.width, base.height] as const
    const viewport = { width: base.width, height: base.height, dpr: 1 }
    const data = { renderSize: size, outputSize: size }
    nativeFrame(base, viewport, data)
    assert.throws(() => nativeFrame(base, { ...viewport, dpr: 2 }, data))
    assert.throws(() => nativeFrame(base, { ...viewport, width: 1 }, data))
    assert.throws(() => nativeFrame(base, viewport, { ...data, renderSize: [1, 1] }))
    assert.throws(() => nativeFrame(base, viewport, { ...data, outputSize: [1, 1] }))
  }
})

test('1080p requires a complete native 720p replay on the same API, browser, adapter and policy', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'everlight-resolution-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const path = join(folder, 'previous.json')
  const adapter = {
    adapter: { name: 'simulated', vendor: 'test', fallback: false },
    viewport: { width: 1280, height: 720, dpr: 1 },
  } as DeviceInfo
  const sequence = Array.from({ length: 31 }, (_, seq) => ({
    seq,
    through: Math.round((seq * 1e6) / 60),
    tick: 2 * seq,
    revision: 2 * seq + 1,
    submitMs: 1,
    idleMs: 2,
    renderSize: [1280, 720],
    outputSize: [1280, 720],
    readbackMs: 4,
    gpu: 1,
    missing: null,
  }))
  const runs = ['warmup', 'measure', 'measure', 'measure', 'measure', 'capture'].map((role) => ({
    role,
    sequence,
  }))
  const evidence = {
    kind: 'day',
    api: 'webgpu',
    browser: 'test',
    adapter,
    data: {
      config: scenes.base720,
      tape,
      extent: 'full',
      runs,
      first: { total: 4, valid: 4, missing: {} },
      later: { total: 120, valid: 120, missing: {} },
    },
  }
  writeFileSync(path, JSON.stringify(evidence))
  assert.equal(validatePredecessor('webgpu', scenes.base720), undefined)
  assert.throws(() => validatePredecessor('webgpu', scenes.base1080), /EVERLIGHT_GPU_720/)
  assert.throws(() => validatePredecessor('webgl2', scenes.base1080, path))
  assert.throws(() => validatePredecessor('webgpu', scenes.reference1080, path))
  const check = validatePredecessor('webgpu', scenes.base1080, path)!
  check('test', adapter)
  assert.throws(() => check('different', adapter))
  assert.throws(() => check('test', { ...adapter, adapter: { ...adapter.adapter, name: 'changed' } }))
  runs.pop()
  writeFileSync(path, JSON.stringify(evidence))
  assert.throws(() => validatePredecessor('webgpu', scenes.base1080, path))
})

test('A failed day pipeline releases every resource and restores the instrumented commands', async () => {
  for (const compute of [true, false]) {
    const device = createRecordingDevice({ compute })
    const { begin, writeBuffer, writeTexture, createPipeline } = device
    let count = 0
    device.createPipeline = async (description) => {
      if (++count === 2) throw Error('injected pipeline rejection')
      return createPipeline.call(device, description)
    }
    try {
      await assert.rejects(day(device, 'base'), /injected pipeline rejection/)
      assert.deepEqual(device.live, [])
      assert.equal(device.begin, begin)
      assert.equal(device.writeBuffer, writeBuffer)
      assert.equal(device.writeTexture, writeTexture)
    } finally {
      device.dispose()
    }
  }
})

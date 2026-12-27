import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { tape } from '../battle'
import type { DeviceInfo } from './page'
import type { Frame, scenes, Scene } from './day'
import { counts } from './timing'

type Setting = (typeof scenes)[Scene]

export function nativeFrame(
  { width, height }: Pick<Setting, 'width' | 'height'>,
  viewport: DeviceInfo['viewport'],
  data: Pick<Frame, 'renderSize' | 'outputSize'>,
) {
  assert.deepEqual(viewport, { width, height, dpr: 1 }, 'The viewport or pixel ratio differs')
  assert.deepEqual(data.renderSize, [width, height], 'The scene is upscaled')
  assert.deepEqual(data.outputSize, [width, height], 'The output size differs')
}

/** Reject missing or partial evidence before opening a browser. Verify the actual
 * adapter as soon as it is known, before opening a 1080p scene. Timer reliability
 * has a separate gate, so a device without timestamps can still be checked visually. */
export function validatePredecessor(api: string, config: Setting | undefined, path?: string) {
  if (config?.height !== 1080) return
  if (!path) throw Error('Set EVERLIGHT_GPU_720 to the completed 720p full run on the same path')
  const previous: {
    kind: string
    api: string
    partial?: boolean
    browser: string
    adapter: DeviceInfo
    data: {
      config: Setting
      tape: typeof tape
      extent: string
      first: ReturnType<typeof counts>
      later: ReturnType<typeof counts>
      runs: { role: string; sequence: Frame[] }[]
    }
  } = JSON.parse(readFileSync(path, 'utf8'))
  assert.ok(!previous.partial && previous.kind === 'day' && previous.api === api)
  const { data, adapter } = previous
  assert.equal(data.extent, 'full')
  assert.deepEqual(data.config, { ...config, width: 1280, height: 720 })
  assert.deepEqual(data.tape, tape)
  assert.deepEqual(
    data.runs.map((r) => r.role),
    ['warmup', 'measure', 'measure', 'measure', 'measure', 'capture'],
  )
  for (const run of data.runs) {
    assert.equal(run.sequence.length, 31)
    for (const [i, frame] of run.sequence.entries()) {
      nativeFrame(data.config, adapter.viewport, frame)
      assert.equal(frame.seq, i)
      assert.equal(frame.through, Math.round((i * 1e6) / 60))
      assert.equal(frame.tick, 2 * i)
      assert.equal(frame.revision, 2 * i + 1)
      assert.notEqual(frame.missing, 'identity')
      assert.notEqual(frame.missing, 'lost')
      assert.notEqual(frame.missing, 'replaced')
      assert.ok(frame.idleMs !== null && frame.idleMs >= frame.submitMs)
      if (run.role === 'capture') assert.ok(frame.readbackMs !== null && frame.readbackMs >= 0)
    }
  }
  const measured = data.runs.filter((r) => r.role === 'measure')
  assert.deepEqual(data.first, counts(measured.map((r) => r.sequence[0])))
  assert.deepEqual(data.later, counts(measured.flatMap((r) => r.sequence.slice(1))))
  return (browser: string, current: DeviceInfo) => {
    assert.equal(previous.browser, browser)
    assert.deepEqual(adapter.adapter, current.adapter)
  }
}

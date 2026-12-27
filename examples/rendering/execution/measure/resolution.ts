import assert from 'node:assert/strict'
import type { DeviceInfo } from './page'
import type { Frame, scenes, Scene } from './day'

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

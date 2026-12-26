import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EngineFault } from '../src/engine'
import { createRecordingDevice } from '../src/device/recording'
import { autoExposure, bloom, depthOfField, filmGrain, lensEffects, motionBlur } from '../src/features'
import { toneMapping } from '../src/features'
import {
  compilePlan,
  feature,
  pass,
  read,
  remove,
  render,
  serializeDocument,
  wgsl,
  write,
} from '../src/index'
import type { DocumentPart } from '../src/index'
import { photograph } from './gpu/camera.world'

const { capabilities } = createRecordingDevice()
const compile = (...parts: readonly DocumentPart[]) => compilePlan(photograph(...parts), capabilities)
const all = (): readonly DocumentPart[] => [
  filmGrain(),
  lensEffects(),
  bloom(),
  motionBlur(),
  depthOfField(),
  autoExposure(),
]
const codeOf = (run: () => unknown) => {
  try {
    run()
  } catch (error) {
    assert.ok(error instanceof EngineFault, String(error))
    return error.data.code
  }
  assert.fail('It compiled.')
}
/** Reads one stage of the resolved scene and writes another. */
const effect = (from: string, to: string) =>
  feature(
    'mine.effect',
    { category: 'post', description: 'An effect with its own place.' },
    pass.image('mine.effect', {
      reads: [read('scene.resolved', { as: 'source', stage: from })],
      writes: [write('scene.resolved', { as: 'color', stage: to })],
      program: wgsl`
        fn kernel(id: vec3u) -> Out { return Out(textureLoad(source, vec2i(id.xy), 0)); }
      `,
    }),
  )

test('the effects run in the order of light through a camera, however they are listed', () => {
  const plan = compilePlan(
    render.define('all', photograph(...all()), remove('toneMapping.simple', 'feature'), toneMapping()),
    capabilities,
  )
  const order = plan.passes.map((item) => item.pass.id)
  const chain = [
    ...['temporal.accumulate', 'temporal.sharpen', 'depthOfField.apply', 'motionBlur.apply'],
    ...['bloom.apply', 'lensEffects', 'filmGrain', 'toneMapping'],
  ]
  assert.deepEqual(
    order.filter((id) => chain.includes(id)),
    chain,
  )
})

test('each effect works without the others', () => {
  for (const part of all()) {
    const { passes } = compile(part)
    assert.ok(passes.some((item) => item.pass.id === 'temporal.sharpen'))
  }
  assert.ok(compile().passes.length < compile(...all()).passes.length)
})

test('an effect in a wrong place is an error and not another picture', () => {
  // Two effects for one place, and one that waits for itself, directly or through bloom.
  assert.equal(
    codeOf(() => compile(...all(), effect('depthOfField', 'motionBlur'))),
    'render.ambiguousOrder',
  )
  assert.equal(
    codeOf(() => compile(effect('motionBlur', 'motionBlur'))),
    'render.readsOwnWrite',
  )
  assert.equal(
    codeOf(() => compile(bloom(), effect('bloom', 'depthOfField'))),
    'render.readsOwnWrite',
  )
  assert.equal(
    codeOf(() => compile(effect('resolve', 'grading'))),
    'render.unknownStage',
  )
})

test('the effects leave the jitter to the resolve', () => {
  // Whoever names the jitter of the view switches it on, and without a temporal resolve the whole
  // picture would shake.
  const text = JSON.stringify([depthOfField(), motionBlur(), lensEffects(), filmGrain()])
  assert.ok(!text.includes('view.jitter'))
  assert.ok(serializeDocument(photograph()).includes('view.jitter'))
})

test('options outside of what a camera can do are refused', () => {
  assert.throws(() => depthOfField({ sensorHeight: 0 }))
  // @ts-expect-error Two blades have no area between them.
  assert.throws(() => depthOfField({ blades: 2 }))
  assert.throws(() => motionBlur({ shutterAngle: -1 }))
  assert.throws(() => lensEffects({ vignette: 2 }))
})

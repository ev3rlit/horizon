import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRecordingDevice } from '../src/device/recording'
import { cascadedShadows, localShadows, shadowHost, shadowMask } from '../src/features'
import {
  createRenderer,
  type Camera,
  type HostModule,
  type InputValue,
  type RenderWorld,
} from '../src/host'
import type { Feature } from '../src/index'
import { modules, shadowDocument } from './gpu/shadow.kit'
import { camera, shapes, shapeWorld, type Shape } from './gpu/shadow.world'

/** Runs a document without a GPU and tells which passes each frame draws. */
async function start(...features: Feature[]) {
  return startWith(modules, ...features)
}
async function startWith(modules: readonly HostModule[], ...features: Feature[]) {
  const renderer = createRenderer({ device: createRecordingDevice(), modules })
  const document = shadowDocument('policy', ...features)
  const view = await renderer.view({
    id: 'main',
    document,
    world: shapeWorld(),
    camera: camera(),
    size: [320, 180],
  })
  let frame = 0
  return async (change: Partial<{ world: RenderWorld; camera: Camera }> = {}) => {
    if (Object.keys(change).length) await view.update(change)
    view.render({ time: frame / 60, delta: 1 / 60 })
    frame++
    return view.inspect().metrics
  }
}
const drawn = 'render.shadow.cascades.drawn'
const moved = (step: number): Shape[] =>
  shapes.map((shape) =>
    shape.id === 'ball' ? { ...shape, center: [2.6 - step * 0.01, 0.7, 0.8] } : shape,
  )

test('cascades of a world at rest are drawn once', async () => {
  const step = await start(cascadedShadows({ lod: 'finest' }), shadowMask())
  assert.equal((await step())[drawn], 4)
  for (let i = 0; i < 5; i++) assert.equal((await step())[drawn], 0)
  // A small step of the camera stays inside the margin of the maps.
  assert.equal((await step({ camera: camera([3.51, 3.2, 8]) }))[drawn], 0)
  // A walk of 200 m does not.
  assert.equal((await step({ camera: camera([203.5, 3.2, 8], [199, 0.5, -1]) }))[drawn], 4)
})

test('while a caster moves, near cascades follow in every frame and far ones less often', async () => {
  const step = await start(cascadedShadows({ lod: 'finest', interval: 4 }), shadowMask())
  await step()
  const counts: number[] = []
  for (let i = 1; i <= 16; i++)
    counts.push((await step({ world: shapeWorld({ revision: 1 + i, shapes: moved(i) }) }))[drawn])
  const sum = counts.reduce((a, b) => a + b)
  assert.ok(
    counts.every((count) => count >= 1),
    `${counts}`,
  )
  // Intervals of 1 to 4 frames, against 64 maps if all were drawn.
  assert.ok(sum >= 16 + 4 && sum < 48, `${counts}`)
})

test('maps wait for the sun to turn far enough, and nothing is drawn at night', async () => {
  const step = await start(cascadedShadows({ lod: 'finest', sunStep: 0.01 }), shadowMask())
  await step()
  const sun = (angle: number, revision: number) =>
    shapeWorld({ revision, toward: [Math.sin(angle), Math.cos(angle), 0.1] })
  await step({ world: sun(0.5, 2) })
  for (let i = 0; i < 6; i++) await step()
  assert.equal((await step({ world: sun(0.501, 3) }))[drawn], 0)
  let turned = 0
  await step({ world: sun(0.52, 4) }).then((metrics) => (turned += metrics[drawn]))
  for (let i = 0; i < 4; i++) turned += (await step())[drawn]
  assert.equal(turned, 4)
  assert.equal((await step({ world: shapeWorld({ revision: 5, lamps: [] }) }))[drawn], 0)
})

test('a lamp draws its tiles once', async () => {
  const step = await start(cascadedShadows({ lod: 'finest' }), localShadows())
  const world = shapeWorld({
    revision: 2,
    lamps: [
      { kind: 'point', id: 'lamp', position: [0, 3, 3], color: [1, 1, 1], candela: 900, range: 20 },
    ],
  })
  assert.equal((await step({ world }))['render.shadow.tiles.drawn'], 6)
  assert.equal((await step())['render.shadow.tiles.drawn'], 0)
})

/** Modules in which a feature with its own casters announces `value()` as its changes. */
const announcing = (value: () => InputValue): HostModule[] => [
  ...modules.filter(({ id }) => id !== 'shadow'),
  shadowHost({ changes: ['ground.changes'] }),
  { id: 'ground', inputs: { 'ground.changes': value } },
]
const lamp = {
  kind: 'point',
  id: 'lamp',
  position: [0, 3, 3],
  color: [1, 1, 1],
  candela: 900,
  range: 20,
} as const

test('maps are drawn again where a feature with its own casters says they changed', async () => {
  let changes: number[] = []
  const step = await startWith(
    announcing(() => changes),
    cascadedShadows({ lod: 'finest', interval: 1 }),
    localShadows(),
  )
  const tiles = 'render.shadow.tiles.drawn'
  await step({ world: shapeWorld({ revision: 2, lamps: [...shapeWorld().lights, lamp] }) })
  const after = async (...change: number[]) => {
    changes = change
    const now = await step()
    changes = []
    const counts = [now[drawn], now[tiles]]
    const later = await step()
    assert.deepEqual([later[drawn], later[tiles]], [0, 0], 'nothing is drawn without a change')
    return counts
  }
  assert.deepEqual(await after(), [0, 0])
  // Everything, whether it is in the maps of what stands still or not.
  assert.deepEqual(await after(0, 0, 0, Infinity, 1), [4, 6])
  assert.deepEqual(await after(0, 0, 0, Infinity, 0), [4, 6])
  // Below the lamp, and beside the light of both.
  const [cascades, faces] = await after(0, 0, 3, 0.2, 0)
  assert.ok(cascades > 0 && faces > 0 && faces < 6, `${cascades} ${faces}`)
  assert.deepEqual(await after(90000, 0, 90000, 1, 0), [0, 0])
})

test('changes that nobody supplies or that make no sense are errors', async () => {
  const features = [cascadedShadows({ lod: 'finest' }), shadowMask()]
  const others = modules.filter(({ id }) => id !== 'shadow')
  await assert.rejects(
    startWith([...others, shadowHost({ changes: ['ground.changes'] })], ...features),
    /No host module supplies the input ground\.changes/,
  )
  for (const wrong of [[1, 2, 3, 4], 5, [0, 0, 0, NaN, 1]])
    await assert.rejects(
      startWith(
        announcing(() => wrong),
        ...features,
      ),
      /ground\.changes must be/,
    )
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { render } from '../src/index'
import { createRecordingDevice } from '../src/backend'
import * as f from '../src/features'
import {
  createRenderer,
  sceneData,
  lookAt,
  deformationUsage,
  type DeformationRetention,
} from '../src/host'
import { characterGeometry, deformWorld, createDisplayGroup } from '../src/integration'
import { fault } from '../src/ir/fault'
import { EngineFault } from '../src/engine'

function world(tick: number, bindingRevision = 1) {
  return deformWorld(
    {
      id: 'stage',
      revision: tick,
      meshes: [],
      textures: [],
      lights: [],
      environment: {},
      surfaces: [{ id: 'cloth', program: 'standard' }],
      instances: [{ id: 'flag', mesh: 'shape', surface: 'cloth', position: [0, 0, 0] }],
    },
    {
      scope: 'sim',
      generation: 1,
      tick,
      at: tick,
      path: 'cpu',
      instances: [
        {
          instance: 'flag',
          generation: 2,
          mappingRevision: 1,
          bindingRevision,
          sample: {
            key: 'fabric',
            revision: 1,
            topology: 1,
            positions: [
              [tick / 10, 0, 0],
              [1, 0, 0],
              [0, 1, 0],
            ],
            corners: [0, 1, 2],
            normals: [
              [0, 0, 1],
              [0, 0, 1],
              [0, 0, 1],
            ],
          },
        },
      ],
    },
  )
}
const frame = (tick: number) => ({ time: tick / 60, delta: 1 / 60 })
const capacity = (e: unknown) => e instanceof EngineFault && e.data.code === 'animation.capacity'
function setup(compute: boolean, limits?: DeformationRetention) {
  const device = createRecordingDevice({ compute })
  const fences: (() => void)[] = []
  device.idle = () => new Promise<void>((resolve) => fences.push(resolve))
  const renderer = createRenderer({ device, deformationRetention: limits })
  const initial = world(1)
  const document = render.define(
    'cloth',
    sceneData({ textureSize: 4 }),
    f.frame(),
    f.environmentSlots(),
    f.surfaces(),
    f.standardMaterial(),
    characterGeometry({ prepass: true, occlusion: false }, 'cpu'),
    f.lightingSlots(),
    f.surfaceShading(),
    f.deferredLighting(),
    f.bilinearResolve(),
    f.simpleToneMap(),
    f.present(),
  )
  const make = (id: string, host = renderer) =>
    host.view({
      id,
      world: initial,
      document,
      size: [160, 90],
      camera: { position: [0, 0, 5], rotation: lookAt([0, 0, 5], [0, 0, 0]), fov: 1, near: 0.04 },
    })
  const usage = () => deformationUsage(device)
  async function finish() {
    assert.ok(fences.length)
    fences.shift()!()
    await Promise.resolve()
  }
  return { renderer, make, device, usage, fences, finish }
}
for (const compute of [true, false])
  test('G | group preflight, scoped sample sharing and queue completion ' + compute, async () => {
    const { renderer, make, device, usage, fences, finish } = setup(compute, { groups: 1 })
    const a = await make('a'),
      b = await make('b'),
      group = createDisplayGroup()
    assert.deepEqual(group.render({ views: [a, b], seq: 0, ...frame(1) }).views, ['a', 'b'])
    assert.equal(fences.length, 1)
    assert.equal(usage().groups, 1)
    assert.equal(usage().samples, 1)
    assert.equal(usage().views, 2)
    assert.equal(usage().historyBytes, 2 * 3 * 3 * 8)
    const before = device.commands.length
    assert.throws(() => a.render(frame(2)), capacity)
    assert.equal(device.commands.length, before)
    assert.equal(a.inspect().execution.adopted, 1)
    await finish()
    assert.equal(usage().groups, 0)
    await a.update({ world: world(2) })
    a.render(frame(2))
    assert.equal(usage().peak, 2)
    assert.equal(a.inspect().metrics['render.deformation.history'], 1)
    b.dispose()
    a.dispose()
    assert.equal(usage().views, 0)
    assert.equal(usage().samples, 2)
    await finish()
    assert.equal(usage().bytes, 0)
    group.dispose()
    renderer.dispose()
    assert.deepEqual(device.live, [])
  })
test('G | bytes are inclusive and a group refusal happens before any frame command', async () => {
  const probe = setup(true, {})
  const group = createDisplayGroup()
  const views = [await probe.make('a'), await probe.make('b')]
  group.render({ views, seq: 1, ...frame(1) })
  const bytes = probe.usage().bytes
  assert.equal(bytes, 3 * 36 + 2 * 4 * 16)
  await probe.finish()
  group.dispose()
  probe.renderer.dispose()
  for (const allowed of [bytes - 1, bytes]) {
    const env = setup(true, { bytes: allowed })
    const views = [await env.make('left'), await env.make('right')],
      group = createDisplayGroup()
    const before = env.device.commands.length
    const run = () => group.render({ views, seq: 1, ...frame(1) })
    if (allowed === bytes) {
      run()
      assert.equal(env.usage().bytes, bytes)
      await env.finish()
    } else {
      assert.throws(run, capacity)
      assert.equal(env.device.commands.length, before)
      assert.equal(env.usage().views, 0)
      assert.equal(env.usage().groups, 0)
    }
    group.dispose()
    env.renderer.dispose()
  }
})
test('G | a new binding cannot evict an accepted sample and a cut retains pending references', async () => {
  const { renderer, make, usage, finish } = setup(true, { samples: 2 })
  const a = await make('a'),
    b = await make('b')
  a.render(frame(1))
  await finish()
  await b.update({ world: world(2, 2) })
  b.render(frame(2))
  await finish()
  await a.update({ world: world(3, 3) })
  assert.throws(() => a.render(frame(3)), capacity)
  assert.equal(usage().samples, 2)
  b.dispose()
  a.render({ ...frame(3), cut: true })
  assert.equal(usage().samples, 2)
  assert.equal(a.inspect().metrics['render.deformation.history'], 0)
  await finish()
  assert.equal(usage().samples, 1)
  renderer.dispose()
})
test('G | device generations share pending limits across renderers and retire on loss', async () => {
  const { device, renderer, make, usage, finish } = setup(true, { groups: 1 })
  const v = await make('first')
  v.render(frame(1))
  renderer.dispose()
  const next = createRenderer({ device, deformationRetention: { groups: 1 } })
  const b = await make('second', next)
  assert.throws(() => b.render(frame(1)), capacity)
  await finish()
  b.render(frame(1))
  assert.equal(usage().groups, 1)
  device.dispose()
  await Promise.resolve()
  assert.equal(usage().bytes, 0)
  assert.equal(usage().groups, 0)
  next.dispose()
})
test('G | dropped candidates release immediately while unknown submissions remain fenced', async () => {
  const { device, renderer, make, usage, finish } = setup(false, {})
  const a = await make('a')
  const begin = device.begin.bind(device)
  device.begin = (n) => ({
    ...begin(n),
    submit() {
      throw fault('frameDropped', [], 'no commands')
    },
  })
  assert.throws(() => a.render(frame(1)), /no commands/)
  assert.equal(usage().groups, 0)
  device.begin = (n) => ({
    ...begin(n),
    submit() {
      throw Error('unknown')
    },
  })
  assert.throws(() => a.render(frame(1)), /unknown/)
  assert.equal(usage().groups, 1)
  assert.equal(usage().views, 0)
  device.begin = begin
  assert.throws(() => a.render(frame(1)), capacity)
  await finish()
  a.render(frame(1))
  await finish()
  renderer.dispose()
})
test('G | no retention request incurs no fence and no held data', async () => {
  const { renderer, make, fences, usage } = setup(false)
  const a = await make('a')
  a.render(frame(1))
  a.render(frame(2))
  assert.equal(usage().bytes, 0)
  assert.equal(fences.length, 0)
  renderer.dispose()
})

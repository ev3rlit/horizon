import assert from 'node:assert/strict'
import { test } from 'node:test'
import { demand, cellCenter } from '../../src/lighting/cache-demand'
import { boxMesh, type RenderWorld } from '../../src/host'
import { freezeFrame, reframeFrame, dataOf } from '../../src/offline/frame'
import { projector } from '../../src/lighting/project'
import { progressive } from '../../src/lighting/policy'
import { changedInstances, instanceLayout } from '../../src/scene/changes'
import { playback, view } from '../../../../examples/rendering/spatial-scan/hybrid-observations'
import * as room from '../gpu/lighting.world'

const mesh = boxMesh('unit')
const camera = {
  projection: 'orthographic',
  height: 0.001,
  near: 0.1,
  far: 80,
  position: [0, 0, 0],
  rotation: [0, 0, 0, 1],
} as const
type Instance = RenderWorld['instances'][number]
const item = (id: string, x: number, z: number, surface = 'solid'): Instance => ({
  id,
  surface,
  mesh: 'unit',
  position: [x, 0, z],
  scale: [-2, 2, 2],
})
const empty: RenderWorld = {
  id: 'bounds',
  revision: 0,
  lights: [],
  environment: {},
  textures: [],
  surfaces: [
    { id: 'solid', program: 'plain' },
    { id: 'hole', program: 'plain', baseColor: [1, 1, 1, 0], alphaCutoff: 0.5 },
  ],
  meshes: [mesh],
  instances: [],
}
const requests = (instances: readonly Instance[], limit = 16) =>
  demand(camera, { ...empty, instances }, 2, 3, limit)

test('ordered cell queries ignore empty, parallel, eye-containing, clipped and transparent boxes even across tree splits', () => {
  const hidden = [
    item('behind', 0, 12),
    item('clipped', 0, -100),
    item('origin', 0, 0),
    item('cut', 0, -2, 'hole'),
    ...Array.from({ length: 121 }, (_, i) => item('off' + i, i % 2 ? -9 : 11, -i)),
  ]
  const visible = item('near', 0, -10)
  const farther = Array.from({ length: 36 }, (_, i) => item('far' + i, 0, -(i + 12)))
  assert.deepEqual(requests([]), [])
  assert.deepEqual(requests(hidden), [])
  const all = [...hidden, ...farther, visible]
  for (const limit of [1, 4, 8, 16, 64]) {
    const expected = requests([visible], limit)
    assert.ok(expected.length)
    assert.deepEqual(requests(all, limit), expected)
    assert.deepEqual(requests([...all].reverse(), limit), expected)
  }
  assert.deepEqual(requests(all, 0), [])
  assert.throws(() => requests(all, -1))
})

test('a replacement mesh, surface mask or instance stream invalidates visible bounds independently', () => {
  const instances = [item('masked', 0, -3, 'hole'), item('hit', 0, -33)]
  const world = { ...empty, instances }
  const collect = (w: RenderWorld) => demand(camera, w, 1, 1, 4).map((k) => cellCenter(k, 1)[2])
  const far = collect(world)
  assert.ok(far.length && far.every((z) => z < -30))
  const opaque = { ...world, surfaces: [empty.surfaces[0], { id: 'hole', program: 'plain' }] }
  assert.ok(collect(opaque).every((z) => z > -5))
  assert.deepEqual(collect(world), far)
  const positions = mesh.positions.map((v, i) => (i % 3 === 0 ? v + 40 : v))
  assert.deepEqual(collect({ ...world, meshes: [{ ...mesh, positions }] }), [])
  assert.deepEqual(collect(world), far)
  assert.deepEqual(collect({ ...world, instances: [instances[0]] }), [])
})

test('light-only changes keep an immutable cut, while a new transform stream invalidates it', () => {
  const world = room.sphereWorld()
  const camera = room.sphereCamera
  const source = { world, camera, document: room.lit('static'), size: [1920, 1080] as const }
  const a = freezeFrame(source, { time: 0 })
  const owner = projector()
  const policy = progressive()
  try {
    const b = reframeFrame(a, { camera, time: 1, frame: 60 })
    const aRows = dataOf(a).scene.world.instances
    const first = owner.project(a, policy, { inputs: { level: 0 } }).scene.world
    const second = owner.project(b, policy, { inputs: { level: 1 } }).scene.world
    assert.notEqual(first.revision, second.revision)
    assert.notEqual(first.instances, aRows)
    assert.deepEqual(first.instances, aRows)
    assert(Object.isFrozen(first.instances) && instanceLayout(first.instances))
    assert.equal(first.instances, second.instances)
    assert.deepEqual(changedInstances(first.instances, second.instances), [])
    const instances = world.instances.map((x, i) =>
      i === 0 ? { ...x, position: [3, 2, -8] as const } : x,
    )
    const c = freezeFrame(
      { ...source, world: { ...world, instances, revision: world.revision + 1 } },
      { time: 2 },
    )
    const updated = owner.project(c, policy)
    assert.equal(updated.stats.rebuilds, 2)
    assert.notEqual(first.instances, updated.scene.world.instances)
    assert.deepEqual(updated.scene.world.instances[0].position, [3, 2, -8])
  } finally {
    owner.dispose()
  }
})

test('an observation owns its own stills, edits and moving clock', () => {
  const target = view('tower-fhd')
  const play = playback(target)
  const a = play('cold')
  const edit = play('edit')
  // Gain is a per-view input. Geometry and source programs are unchanged.
  assert.equal(a.sourceKey, edit.sourceKey)
  assert.notEqual(a.viewKey, edit.viewKey)
  assert.equal(dataOf(a).scene.world.environment['survey.gain'], 1)
  assert.equal(dataOf(edit).scene.world.environment['survey.gain'], 0)
  assert.equal(play('undo'), a)
  assert.equal(play('edit'), edit)
  const frame = play('edit', 0)
  assert.equal(frame.sourceKey, edit.sourceKey)
  assert.equal(dataOf(frame).options.frame, 0)
  assert.notEqual(frame.viewKey, edit.viewKey)
  assert.equal(play('edit'), edit)
  assert.equal(play('revisit'), a)
  const fresh = playback(target)('cold')
  assert.deepEqual(fresh, a)
  assert.notEqual(fresh, a)
})

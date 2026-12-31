import assert from 'node:assert/strict'
import { test } from 'node:test'
import { refine } from '../../src/offline/geometry/displace'
import type { Height } from '../../src/offline/types'
import type { Instance, Mesh, RenderWorld, Vec3 } from '../../src/scene/types'
import { observeReceivers } from '../../src/lighting/receivers-source'
import { receive, type ReceiverHit, type ReceiverOptions } from '../../src/lighting/receivers'
import { receiverGeometry } from '../../src/lighting/receivers-geometry'

const source: Mesh = {
  id: 'floor',
  positions: new Float32Array([0, 0, 0, 8, 0, 0, 8, 8, 0, 0, 8, 0]),
  normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
  indices: new Uint32Array([0, 1, 2, 2, 3, 0]),
}
const lift: Height['sample'] = ({ rest: [x, y] }) => 0.001 + 0.0003 * Math.sin(2 * x + y)
function scene(edge: number, sample = lift, change: Partial<Instance> = {}): RenderWorld {
  const mesh = refine(
    source,
    'subdivision-' + edge,
    { sample, bounds: [-0.2, 0.2], maxEdgeM: edge },
    edge,
    8192,
  )
  return {
    id: 'bay',
    revision: 1,
    meshes: [mesh],
    instances: [{ id: 'floor.1', position: [0, 0, 0], mesh: mesh.id, surface: 'stone', ...change }],
    textures: [],
    lights: [],
    environment: {},
    surfaces: [{ id: 'stone', program: 'stone' }],
  }
}
function hit(position: Vec3, normal: Vec3 = [0, 0, 1]): ReceiverHit {
  return { instance: 0, position, normal, area: 4, tile: 0, group: 0 }
}
const options: ReceiverOptions = {
  spacing: 2,
  levels: 3,
  placement: 'surface',
  priority: 'uncovered',
  maxErrorM: 0.005,
}
const a = hit([2.83, 2.21, 0.001])
const b = hit([2.13, 3.62, 0.001])
test('P2 original addresses survive refinement, each anchor and barrier use the live cut', () => {
  const coarse = scene(2),
    fine = scene(0.4)
  const charts = [coarse, fine].flatMap((world) =>
    observeReceivers(world, [a, { ...b, group: 1 }], options),
  )
  assert.equal(charts.length, 4)
  assert(charts.every((c) => c.original && c.patch === charts[0].patch))
  assert(new Set(charts.map((c) => c.face)).size >= 3)
  const lo = receive(coarse, [a], options),
    hi = receive(fine, [a], options)
  assert(lo.length > 0)
  assert.deepEqual(
    lo.map((c) => c.key),
    hi.map((c) => c.key),
  )
  for (const c of hi) {
    assert(Math.abs(c.anchor[2] - liftAt(c.anchor)) < 2e-7)
    assert(c.position[2] > c.anchor[2])
    const scene = receiverGeometry(fine)
    assert(scene.visible(c.position, c.anchor))
  }
  function liftAt([x, y]: Vec3) {
    return 0.001 + 0.0003 * Math.sin(2 * x + y)
  }
})
test('P2 lack of source authority or excessive displacement never adopts a shared parent', () => {
  const world = scene(0.75)
  const [ok] = observeReceivers(world, [a], options)
  assert(ok.original)
  const expired = { ...world, meshes: world.meshes.map((m) => ({ ...m })) }
  const [lost] = observeReceivers(expired, [a], options)
  assert(!lost.original)
  assert.notEqual(lost.patch, ok.patch)
  const large = scene(1, () => 0.003)
  const [moved] = observeReceivers(large, [hit([2, 2, 0.003])], options)
  assert(!moved.original)
  assert.notEqual(moved.patch, ok.patch)
  const strict = observeReceivers(world, [a], { ...options, maxErrorM: 0.0005 })
  assert(strict.every((c) => !c.original))
  const [flipped] = observeReceivers(world, [{ ...a, normal: [0, 0, -1] }], options)
  assert.notEqual(flipped.patch, ok.patch)
  assert.deepEqual(receive(world, [{ ...a, cut: false }], options), [])
})
test('P2 a steep child or a remote corner over the error limit splits the component', () => {
  const tilted = scene(0.25, ({ rest: [x] }) => (x > 2.95 ? 0.02 : 0))
  const model = receiverGeometry(tilted).models[0]
  let count = 0
  for (let i = 0; i < model.mesh.indices.length; i += 3) {
    const face = i / 3
    const n = model.normal(face)
    if (n[2] >= Math.cos(Math.PI / 72)) continue
    const pos = model.point(model.mesh.indices[i])
    const [r] = observeReceivers(tilted, [{ ...hit(pos, n), face }], options)
    assert(r && !r.original)
    count++
    break
  }
  assert.equal(count, 1)
  const corner = scene(2, ({ rest: [x, y] }) => (x === 0 && y === 0 ? 0.004 : 0.001))
  const [r] = observeReceivers(corner, [hit([0.08, 0.025, 0.004])], options)
  assert(r && !r.original)
})
test('P2 mirrored non-uniform scale keeps the original plane oriented and the clearance local', () => {
  const world = scene(1, () => 0.001, { position: [1e5, 4, 3], scale: [-2, 0.75, 1.5] })
  const [chart] = observeReceivers(world, [hit([1e5 - 3, 5, 3.0015], [0, 0, -1])], options)
  assert(chart.original)
  assert.equal(chart.normal[2], -1)
  const opposite: Instance = { ...world.instances[0], position: [1e5, 4, 2.99], id: 'ceiling' }
  const cells = receive(
    { ...world, instances: [...world.instances, opposite] },
    [hit([1e5 - 3, 5, 3.0015], [0, 0, -1])],
    options,
  )
  assert.deepEqual(cells, [])
})

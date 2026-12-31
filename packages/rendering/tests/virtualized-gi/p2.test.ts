import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  receive,
  receiverIndexBytes,
  type ReceiverHit,
  type ReceiverOptions,
} from '../../src/lighting/receivers'
import type { Instance, Mesh, RenderWorld, Vec3 } from '../../src/scene/types'
import { add, axisRotation, dot, normalize, rotate, scaleVector } from '../../src/scene/math'
import { receiverGeometry } from '../../src/lighting/receivers-geometry'
import { observeReceivers } from '../../src/lighting/receivers-source'

const panel: Mesh = {
  id: 'wall',
  positions: new Float32Array([0, 0, 0, 8, 0, 0, 8, 8, 0, 0, 8, 0]),
  normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
  indices: new Uint32Array([0, 1, 2, 2, 3, 0]),
}
const front: Instance = { id: 'left', mesh: 'wall', surface: 'lime', position: [0, 0, 0] }
const room: RenderWorld = {
  id: 'corridor',
  revision: 4,
  meshes: [panel],
  instances: [front],
  textures: [],
  lights: [],
  environment: {},
  surfaces: [{ id: 'lime', program: 'stone' }],
}
const hit: ReceiverHit = {
  instance: 0,
  position: [1.25, 0.75, 0],
  normal: [0, 0, 1],
  area: 8,
  tile: 2,
  group: 0,
}
const options: ReceiverOptions = {
  spacing: 2,
  levels: 1,
  placement: 'surface',
  priority: 'ordered',
  maxErrorM: 0.005,
}
const keys = (w: RenderWorld, h: ReceiverHit = hit, o: ReceiverOptions = options) =>
  receive(w, [h], o).map((c) => c.key)
test('P2: original vertex and oriented side survive camera, draw slot and triangulation changes', () => {
  const expected = keys(room)
  assert.equal(expected.length, 4)
  const swapped = { ...room, meshes: [{ ...panel, indices: new Uint32Array([1, 2, 3, 1, 3, 0]) }] }
  assert.deepEqual(keys(swapped), expected)
  const other: Instance = { ...front, id: 'right', position: [20, 0, 0] }
  assert.deepEqual(keys({ ...room, instances: [other, front] }, { ...hit, instance: 1 }), expected)
  assert.deepEqual(keys(room, { ...hit, position: [0.75, 1.25, 0] }), expected)
  assert.notDeepEqual(keys(room, { ...hit, normal: [0, 0, -1] }), expected)
  for (const edit of [{ origin: 1 }, { frame: 'sector' }, { scope: 'other' }, { generation: 2 }]) {
    assert.notDeepEqual(keys(room, hit, { ...options, ...edit }), expected)
  }
  assert.ok(receiverIndexBytes(room) > panel.positions.byteLength)
})
test('P2: every clearance and coverage path uses both sides of the actual geometry', () => {
  const gap = (z: number) =>
    receive(
      { ...room, instances: [front, { ...front, id: 'back', position: [0, 0, z] }] },
      [hit],
      options,
    )
  assert.ok(gap(1).every((c) => c.offset === 0.25))
  assert.equal(gap(0.08).length, 4)
  assert.ok(gap(0.08).every((c) => c.offset === 0.02))
  assert.equal(gap(0.02).length, 0)
  const rail: Instance = {
    ...front,
    id: 'rail',
    position: [1, 0, 1],
    rotation: axisRotation([0, 1, 0], Math.PI / 2),
  }
  const visible = receive({ ...room, instances: [front, rail] }, [hit], options)
  assert.equal(visible.length, 2)
  assert.ok(visible.every((c) => c.anchor[0] === 2))
  const away = receive(room, [{ ...hit, normal: [0, 0, -1] }], options)
  assert.equal(away.length, 4)
  assert.ok(away.every((c) => c.position[2] === -0.25 && c.iv <= 0))
})
test('P2: mirrored non-uniform scales, large origins and exact lattice boundaries', () => {
  const origin: Vec3 = [1e8, 1e8, 1e8]
  const scaled: Instance = { ...front, position: origin, scale: [-2, 0.5, 1] }
  const target: Vec3 = [origin[0] - 2, origin[1] + 2, origin[2]]
  const cells = receive({ ...room, instances: [scaled] }, [{ ...hit, position: target }], options)
  assert.equal(cells.length, 1)
  assert.deepEqual(cells[0].anchor, target)
  assert.equal(cells[0].iu, -1)
  assert.equal(cells[0].iv, 1)
  assert.deepEqual(cells[0].position, [target[0], target[1], target[2] + 0.25])
})
test('P2: no disconnected region, expired origin, or unknown price can supply a new vote', () => {
  const mesh: Mesh = {
    ...panel,
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0, 0, 3, 0, 0, 2, 1, 0]),
    indices: new Uint32Array([0, 1, 2, 3, 4, 5]),
  }
  const cut = receive({ ...room, meshes: [mesh] }, [{ ...hit, position: [0.25, 0.25, 0] }], options)
  assert.equal(cut.length, 1)
  assert.deepEqual(cut[0].anchor, [0, 0, 0])
  const previous = receive(room, [hit], options)
  assert.equal(receive(room, [hit], { ...options, previous, cost: () => undefined }).length, 0)
  const rotated = { ...hit, tile: 7, position: [5, 5, 0] as Vec3 }
  const reused = receive(room, [rotated], { ...options, previous })
  assert.equal(reused.length, 8)
  assert.equal(receive(room, [rotated], { ...options, previous, origin: 1 }).length, 4)
  assert.deepEqual(receive(room, [], { ...options, previous }), [])
})
test('P2: grid control keeps the same ordered corner ledger without inheriting surface radiance', () => {
  const a = receive(room, [hit], { ...options, levels: 3 })
  const b = receive(room, [hit], { ...options, levels: 3, placement: 'grid' })
  const order = ({ order, level, iu, iv }: (typeof a)[number]) => [order, level, iu, iv]
  assert.deepEqual(a.map(order), b.map(order))
  assert.notDeepEqual(a[0].position, b[0].position)
  assert.deepEqual(a[0].position, [0, 0, 0.25])
  assert.deepEqual(b[0].position, [1, 1, 1])
})
test('P2: parent bits track visible finest corners and never cross a rail', () => {
  const control = { ...options, levels: 3 }
  const rows = receive(room, [hit], control)
  assert.equal(rows.find((c) => c.level === 1)?.mask, 0b1111)
  assert.equal(rows.find((c) => c.level === 2)?.mask, 0b1110_1110_1110_0000)
  const rail: Instance = {
    ...front,
    id: 'rail',
    position: [1, 0, 1],
    rotation: axisRotation([0, 1, 0], Math.PI / 2),
  }
  const w = { ...room, instances: [front, rail] }
  const visible = receive(w, [{ ...hit, position: [0.5, 0.5, 0] }], control)
  assert.equal(visible.find((c) => c.level === 1)?.mask, 0b0101)
  assert.equal(visible.find((c) => c.level === 2)?.mask, 0b0010_0010_0010_0000)
})

// Optional source-only experiment. Ray locations are native pixel centres. This measures
// neither GPU visibility/coverage nor GI quality; no frame is reconstructed from the samples.
if (process.env.EVERLIGHT_GI_SCENE_PROBES === '1') {
  for (const id of ['tower-fhd', 'basin-fhd'])
    test('P2: camera rays on original ' + id + ' source geometry', async (t) => {
      const { playback, view } =
        await import('../../../../examples/rendering/spatial-scan/hybrid-observations')
      const { rasterBindings } = await import('../../../../examples/rendering/spatial-scan/offline')
      const { surveyLighting } =
        await import('../../../../examples/rendering/spatial-scan/hybrid-renderer')
      const lighting = await import('@everlight/rendering/lighting')
      const frame = playback(view(id))('cold')
      const { scene } = lighting
        .projector()
        .project(frame, surveyLighting().virtual, rasterBindings(frame))
      const { world, camera } = scene
      assert(camera.projection !== 'orthographic')
      const [width, height] = frame.size
      const span = Math.tan(camera.fov / 2)
      const source = receiverGeometry(world)
      const hits: ReceiverHit[] = []
      for (let j = 0; j < 8; j++)
        for (let i = 0; i < 12; i++) {
          const x = (Math.floor((width * (i + 0.5)) / 12) + 0.5) / width
          const y = (Math.floor((height * (j + 0.5)) / 8) + 0.5) / height
          const d = rotate(
            camera.rotation,
            normalize([((2 * x - 1) * span * width) / height, (1 - 2 * y) * span, -1]),
          )
          let best: ReceiverHit | undefined,
            dist = Infinity
          for (const [instance, model] of source.models.entries()) {
            const h = model.cast(camera.position, d, camera.near, dist)
            if (!h) continue
            dist = h.distance
            const normal = model.normal(h.face)
            best = {
              instance,
              normal: dot(normal, d) > 0 ? scaleVector(normal, -1) : normal,
              position: add(camera.position, scaleVector(d, dist)),
              tile: j * 12 + i,
              group: 0,
              area: 1,
            }
          }
          if (best) hits.push(best)
        }
      const settings = { ...options, levels: 3, priority: 'uncovered' } as const
      const confirmed = observeReceivers(world, hits, settings)
      const cells = receive(world, hits, settings)
      t.diagnostic(
        JSON.stringify({
          id,
          width,
          height,
          rays: 96,
          hits: hits.length,
          confirmed: confirmed.length,
          cells: cells.length,
          indexBytes: receiverIndexBytes(world),
        }),
      )
      assert.ok(confirmed.length > 0 && confirmed.length <= hits.length && hits.length <= 96)
      assert.equal(new Set(cells.map((c) => c.key)).size, 16)
      assert.ok(cells.every((c) => c.mask > 0 && c.offset >= 0.02 && c.position.every(Number.isFinite)))
    })
}

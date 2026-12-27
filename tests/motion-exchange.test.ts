import { test } from 'node:test'
import assert from 'node:assert/strict'
import { exchange, type UsdSkelTable } from '@everlight/motion-exchange'
import { transform } from 'everlight-engine/spatial'
import {
  decodeAnimatedGltf,
  sampleAnimatedGltf,
  deformWorld,
} from '../packages/rendering/src/integration/index.ts'
import { fixture, reference } from '../docs/features/character-animation/triangle.mts'

test('decoded GLB → geometry → morph → skin → per-instance mesh matches all 108 independent positions', async () => {
  for (const options of [
    {},
    { pivotX: 1 },
    { parentX: 10 },
    { meshX: 7 },
    { pivotX: 1, parentX: 10, meshX: 7 },
    { turn: true },
  ])
    for (const reversed of [false, true]) {
      const data = fixture({ ...options, reversed })
      const result = await decodeAnimatedGltf(data, {
        scene: 0,
        meshNode: 4,
        primitive: 0,
        clip: 0,
        revision: 3,
      })
      assert.ok(result.ok)
      const asset = result.value
      const bound = exchange.bind(asset)
      const expected = await reference(data)
      for (const time of [0, 0.5, 1]) {
        const { sample, vertex } = bound.sample(sampleAnimatedGltf(asset, time))
        const world = deformWorld(
          {
            id: 'sim',
            revision: time * 2,
            instances: [{ id: 'actor', mesh: 'body', surface: 'skin', position: [0, 0, 0] }],
            surfaces: [{ id: 'skin', program: 'standard' }],
            meshes: [],
            textures: [],
            lights: [],
            environment: {},
          },
          {
            scope: 'run',
            generation: 1,
            tick: time * 2,
            at: time * 1e6,
            path: 'vertex',
            instances: [{ generation: 0, instance: 'actor', mappingRevision: 1, sample, vertex }],
          },
        )
        expected(time).forEach((v, i) =>
          assert.ok(v.distanceTo(v.clone().fromArray(world.meshes[0].positions, i * 3)) < 1e-6),
        )
      }
    }
})
test('BVH channel order, axis and length units survive neutral JSON', () => {
  const text =
    'HIERARCHY ROOT hip { OFFSET 0 0 0 CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation JOINT wrist { OFFSET 0 100 0 CHANNELS 3 Yrotation Zrotation Xrotation End Site { OFFSET 2 0 0 } } } MOTION Frames: 1 Frame Time: 0.02 100 0 0 90 90 0 0 0 0'
  const source = exchange.decode(text, {
    format: 'bvh',
    axis: transform.identity(),
    metersPerUnit: 0.01,
  })
  assert.deepEqual(source.joints[1].rest.translation, [0, 1, 0])
  const p = transform.applyPoint(source.frames[0].local.hip, [0, 0, 1])
  assert.ok(Math.hypot(p[0] - 2, p[1], p[2]) < 1e-10)
  const encoded = exchange.encode(source, { format: 'json' })
  const decoded = exchange.decode(encoded.bytes, { format: 'json' })
  assert.equal(exchange.diff(source, decoded).equal, true)
  assert.throws(() => exchange.encode(source, { format: 'baked' }))
  const baked = exchange.encode(source, { format: 'baked', allow: ['baked'] })
  assert.equal(exchange.diff(source, exchange.decode(baked.bytes, { format: 'json' })).equal, false)
  assert.throws(() => exchange.bvh(text + ' 7', { axis: transform.identity(), metersPerUnit: 1 }))
  assert.throws(() => exchange.bvh(text, { axis: [], metersPerUnit: 1 }))
})
test('UsdSkel partial TRS resolves from rest and constraint loss requires approval', () => {
  const data: UsdSkelTable = {
    joints: [
      {
        key: 'root',
        parent: null,
        rest: { translation: [1, 2, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      },
    ],
    frames: [{ at: 1, local: { root: { scale: [2, 1, 1] } } }],
    unsupported: ['constraint'],
  }
  const asset = exchange.decode(data, {
    format: 'usdSkel',
    metersPerUnit: 1,
    axis: transform.identity(),
  })
  assert.deepEqual(transform.applyPoint(asset.frames[0].local.root, [1, 0, 0]), [3, 2, 0])
  assert.throws(() => exchange.encode(asset, { format: 'json' }))
  assert.throws(() =>
    exchange.encode(asset, { format: 'json', allow: ['unsupported'], required: ['constraint'] }),
  )
  assert.equal(exchange.encode(asset, { format: 'json', allow: ['unsupported'] }).losses.length, 1)
})

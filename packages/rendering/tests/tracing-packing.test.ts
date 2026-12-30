import assert from 'node:assert/strict'
import { test } from 'node:test'
import { render } from '../src/render'
import { standardMaterial } from '../src/features'
import type { RenderScene } from '../src/host'
import { freezeFrame } from '../src/offline'
import { sequenceBase } from '../src/offline/transport/camera'
import { createPacker } from '../src/tracing/packing'

function quad(dx = 0, height = 1, paint = 1): RenderScene {
  return {
    camera: { position: [0, 0, 2], rotation: [0, 0, 0, 1], near: 0.1, fov: 0.8 },
    size: [12, 8],
    document: render.define('packing', standardMaterial('lamp', { emissive: true })),
    world: {
      id: 'table',
      revision: 0,
      textures: [],
      environment: { dust: 0.4 },
      lights: [
        { kind: 'directional', id: 'sun', direction: [0, -2, 0], color: [1, 0, 0], illuminance: 42 },
      ],
      meshes: [
        {
          id: 'plate',
          positions: Float32Array.of(-1, 0, 0, 1, 0, 0, 1, height, 0, -1, height, 0),
          normals: Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1),
          indices: Uint32Array.of(0, 1, 2, 0, 2, 3),
        },
      ],
      surfaces: [{ id: 'metal', program: 'lamp', emissive: [paint, 0, 0] }],
      instances: Array.from({ length: 10 }, (_, index) => ({
        id: 'pair' + (9 - index),
        mesh: 'plate',
        surface: 'metal',
        position: [dx + index * 4, 0, 0] as const,
        scale: [-2, 3, 1] as const,
        castShadow: index !== 9,
      })),
    },
  }
}
const options = { time: 2.15, sky: { horizon: [0, 1, 0], zenith: [1, 0, 0] } } as const

test('packed leaves visit every instance, preserve original triangles and share area distributions', () => {
  const p = createPacker().pack(freezeFrame(quad(), options), { sky: 1, lights: 6, emitters: 1 }, 78)
  const { scene, geometry } = p
  const visited: number[] = []
  function visit(node: number) {
    const low = scene[4 * node + 3],
      high = scene[4 * node + 7]
    if (low >= 0) {
      visit(low)
      visit(high)
      return
    }
    for (let i = 0; i < high; i++) {
      const row = (-low - 1 + 4 * i) * 4
      const id = scene[row + 12]
      visited.push(id)
      assert.equal(scene[row + 15], +(id !== 9))
      assert.equal(scene[row + 13], 12)
      const blas = scene[row + 3]
      assert.equal(geometry[4 * blas + 7], 2)
      const tri = -geometry[4 * blas + 3] - 1
      assert.equal(geometry[4 * tri + 3], 0)
      assert.equal(geometry[4 * (tri + 1) + 3], 1)
      assert.equal(geometry[4 * geometry[4 * tri]], -1)
      assert(geometry[4 * blas] < -1 && geometry[4 * blas + 4] > 1)
    }
  }
  visit(scene[0])
  assert.deepEqual(visited.sort(), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
  assert.deepEqual(Array.from(scene.slice(32, 36)), [1, 6, 1, 8])
  assert.equal(scene[6] + 65536 * scene[7], sequenceBase({ ...options, seed: 78 }))
  assert.equal(scene[44], 42)
  assert.equal(scene[41], 10)
  const entry = scene[2] * 4
  assert.equal(scene[scene[entry] * 4 + 12], 9)
  assert.equal(scene[entry + 1], scene[entry + 5])
  assert.equal(scene[4 * scene[entry + 1]], 6)
  assert.equal(scene[4 * scene[entry + 1] + 4], 12)
})

test('sample, transform and emission edits retain local BVHs, vertex edits invalidate them', () => {
  const p = createPacker()
  const original = freezeFrame(quad(), options)
  const a = p.pack(original),
    b = p.pack(original, undefined, 7)
  assert.equal(a.builds, 1)
  assert.equal(b.builds, 0)
  assert.equal(a.geometry, b.geometry)
  assert.equal(a.sceneKey, b.sceneKey)
  assert.notDeepEqual(a.scene.slice(4, 8), b.scene.slice(4, 8))
  assert.deepEqual(a.scene.subarray(a.scenePrefix), b.scene.subarray(b.scenePrefix))
  const c = p.pack(freezeFrame(quad(1), options))
  assert.equal(c.builds, 0)
  assert.notEqual(c.placementKey, a.placementKey)
  assert.equal(c.geometry, a.geometry)
  const d = p.pack(freezeFrame(quad(1, 1, 0), options))
  assert.equal(d.builds, 0)
  assert.equal(d.scene[41], 0)
  assert.notEqual(d.sceneKey, c.sceneKey)
  const e = p.pack(freezeFrame(quad(1, 2, 0), options))
  assert.equal(e.builds, 1)
  assert.notEqual(e.geometryKey, d.geometryKey)
  p.clear()
  assert.equal(p.pack(original).builds, 1)
})
test('reject unrepresentable inputs before submission and handle an empty world', () => {
  const p = createPacker()
  const s = quad()
  const empty = { ...s, world: { ...s.world, instances: [] } }
  const a = p.pack(freezeFrame(empty, options))
  assert.equal(a.scene[0], -1)
  assert.equal(a.triangles, 0)
  assert.throws(
    () => p.pack(freezeFrame(s, { ...options, inputs: { dust: 1e50 } })),
    /Non-finite f32 input/,
  )
})

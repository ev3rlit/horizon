import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import * as T from 'three/webgpu'
import type { Boulder } from '../../../packages/engine/src/rocks'
import type { Vec3 } from '../../../packages/engine/src/world'
import { cragErrors, cragTier, projectedCrags } from '../../../src/three/crag-lod'
import { readCrags } from '../../../src/three/crags'
import { rockBatch } from '../../../src/three/rocks'

test('crag tiers use the coarsest level satisfying the measured error and stay monotone', () => {
  for (const tolerance of [0.25, 1.4, 8]) {
    let previous = 0
    for (let pixels = 0; pixels < 4000; pixels++) {
      const tier = cragTier(pixels, tolerance)
      assert.ok(cragErrors[tier] * pixels <= tolerance)
      assert.ok(tier >= previous)
      if (tier) assert.ok(cragErrors[tier - 1] * pixels > tolerance)
      previous = tier
    }
    assert.equal(previous, 3)
  }
})

const bytes = Uint8Array.from(readFileSync('examples/studio/assets/alpine/crags.bin')).buffer
const sample = (id: string, center: Vec3): Boulder => ({
  id,
  center,
  scale: [0.28, 0.13, 0.2],
  yaw: -2.1,
  tilt: 0.3,
})

test('the same small scanned rock gains detail as its projection grows and survives rebasing', () => {
  const library = readCrags(bytes)
  const material = new T.MeshBasicMaterial()
  const rock = sample('bar/54', [8192.00017, 1.2, 0])
  const batch = projectedCrags([rock], library, material, 128)
  const origin = new T.Vector3()
  const draw = (distance: number, fov = 60, height = 800, tolerance = 1.4) => {
    batch.update([8192.00017, 1.2, distance], fov, height, tolerance, origin)
    const drawn = batch.meshes.filter((mesh) => mesh.visible)
    assert.equal(drawn.length, 1)
    assert.equal(drawn[0].count, 1)
    assert.equal(drawn[0].castShadow, false)
    assert.equal(drawn[0].receiveShadow, true)
    assert.deepEqual(drawn[0].userData.generators, ['bar'])
    return batch.meshes.indexOf(drawn[0])
  }
  assert.equal(draw(40), 0)
  assert.equal(draw(0.61), 3)
  assert.equal(draw(0), 3)
  assert.equal(draw(5, 100), 0)
  assert.ok(draw(5, 20) > 0)
  assert.ok(draw(5, 60, 2160) > draw(5, 60, 360))
  assert.ok(draw(5, 60, 800, 0.5) > draw(5, 60, 800, 8))
  for (const fov of [38, 67]) {
    const estimates = [360, 720, 1440].map((height) => {
      const tier = draw(6, fov, height)
      const focal = height / (2 * Math.tan((fov * Math.PI) / 360))
      const near = 6 - Math.hypot(...rock.scale) / 2
      return +((cragErrors[tier] * Math.max(...rock.scale) * focal) / near).toFixed(4)
    })
    assert.deepEqual(estimates, fov === 38 ? [1.3842, 1.0218, 0.8355] : [0.7201, 0.5315, 1.0631])
  }
  const original = rockBatch([rock], material, batch.meshes[0].geometry)
  assert.equal(draw(40), 0)
  const matrix = batch.meshes[0].instanceMatrix
  assert.deepEqual(matrix.array, original.instanceMatrix.array)
  const versions = () => batch.meshes.map((m) => m.instanceMatrix.version)
  const saved = versions()
  draw(41)
  assert.deepEqual(versions(), saved)
  origin.set(8192, 0, 0)
  assert.equal(draw(41), 0)
  assert.equal(matrix.array[12], Math.fround(rock.center[0] - 8192))
  origin.set(0, 0, 0)
  draw(41)
  assert.deepEqual(matrix.array, original.instanceMatrix.array)
  for (const resource of [...batch.meshes, ...library.shapes, original, material]) resource.dispose()
})

test('a camera cut or resize neither drops nor duplicates a rock or its pick ID', () => {
  const library = readCrags(bytes)
  const material = new T.MeshBasicMaterial()
  const rocks = Array.from({ length: 400 }, (_, i) => sample('patch' + i + '/1', [i / 10, i % 3, -2]))
  const batch = projectedCrags(rocks, library, material, 17)
  const origin = new T.Vector3()
  const draw = (x: number) => {
    batch.update([x, 0, 0], 45, 1080, 1.4, origin)
    const picks = new Map<string, number>()
    for (const mesh of batch.meshes) {
      assert.ok(mesh.count <= 17)
      assert.equal(mesh.visible, mesh.count > 0)
      assert.equal(mesh.userData.generators.length, mesh.count)
      for (let j = 0; j < mesh.count; j++) {
        const id = mesh.userData.generators[j]
        assert.ok(!picks.has(id))
        const i = Number(id.slice(5))
        assert.equal(mesh.instanceMatrix.array[16 * j + 12], Math.fround(rocks[i].center[0]))
        const shape = library.shapes.indexOf(mesh.geometry)
        assert.equal(shape % library.variants, library.index(rocks[i]) % library.variants)
        picks.set(id, shape)
      }
    }
    assert.equal(picks.size, rocks.length)
    return picks
  }
  const a = draw(0)
  assert.notDeepEqual(draw(33), a)
  assert.deepEqual(draw(0), a)
  for (const resource of [...batch.meshes, ...library.shapes, material]) resource.dispose()
})

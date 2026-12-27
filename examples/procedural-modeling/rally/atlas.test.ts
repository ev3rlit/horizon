import assert from 'node:assert/strict'
import test from 'node:test'
import { bakeDoorAtlas, verifyDoorMips } from './atlas'
import { buildCar } from './car'
import { motion } from './camera'
import { rallyLod } from './lod'
import type { ArtifactInstance } from '../../../packages/engine/src/modeling'

const car = buildCar()
const { state, camera } = motion(399)
const reduced = rallyLod(car).update(state, camera)

test('Both Rally roundels transfer every texel and keep isolated colors and padding through mip 3', () => {
  assert.equal(reduced.level, 1)
  const atlas = bakeDoorAtlas(car, reduced.artifact)
  assert.equal(atlas.coverage, 2 * 512 ** 2)
  assert.deepEqual(
    atlas.islands.map((i) => [i.part, i.x, i.y]),
    [
      ['LeftDoorNumber', 8, 8],
      ['RightDoorNumber', 536, 8],
    ],
  )
  assert.deepEqual(
    verifyDoorMips(atlas),
    [0, 1, 2, 3].map((level) => ({ level, tested: 2 * (528 / 2 ** level) ** 2 })),
  )
  // Replace one RGB texel on the left island's outward extrusion.
  atlas.texture.pixels[4 * (527 + 222 * 2048)] = 0
  assert.throws(() => verifyDoorMips(atlas), /Mip contamination LeftDoorNumber 0/)
})

test('A required chart cannot silently switch material, omit a triangle or miss its source surface', () => {
  function changed(fn: (item: ArtifactInstance) => ArtifactInstance) {
    const target = reduced.artifact
    return bakeDoorAtlas(car, {
      ...target,
      instances: target.instances.map((i) => (i.id === 'LeftDoorNumber' ? fn(i) : i)),
    })
  }
  assert.throws(() => changed((i) => ({ ...i, material: 'steel' })), /incompatible chart/)
  assert.throws(
    () => changed((i) => ({ ...i, mesh: { ...i.mesh, faces: [] } })),
    /Missing textured face/,
  )
  assert.throws(
    () =>
      changed((i) => {
        const positions = i.mesh.positions.slice()
        for (let v = 0; v < positions.length; v += 3) positions[v] += 0.01
        return { ...i, mesh: { ...i.mesh, positions } }
      }),
    /projection/,
  )
})

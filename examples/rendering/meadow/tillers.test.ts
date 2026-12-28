import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { farSurface } from '@everlight/rendering/features'
import { vantage } from './camera'
import { visible } from './patches'
import { bands } from './planting'
import {
  bladesIn,
  clumpCapacity,
  farClump,
  grassyIslands,
  nearClumps,
  perClump,
  tillerIntervals,
} from './tillers'
import { topology } from './topology'

const hillside = {
  trees: new Float32Array(),
  data: new Uint16Array(),
  height: (x: number, z: number) => 0.08 * x + 0.13 * Math.sin(z * 1.1),
  shadeAtEye: () => 0,
}

test('textured stems retain each parent clump across signed cells, climbs and changes of heading', () => {
  const tufts = bands[3]
  const step = tufts.step
  for (const offset of [-1025.06, -3.29, -0.02, 0, 3.24, 1024.52]) {
    const pose = { ...vantage(2), x: offset, z: -offset * 1.5, yaw: offset * 0.47, height: 0.28 }
    const data = nearClumps(visible(tufts, pose, hillside), pose, hillside)
    const roots = new Set<string>()
    for (let i = 0; i < data.length; i += 4) roots.add(data[i] + ',' + data[i + 1])
    assert.equal(roots.size, data.length / 4)
    assert.ok(roots.size > 0 && roots.size <= clumpCapacity)
    const eye = hillside.height(pose.x, pose.z) + pose.height
    for (let x = Math.floor((pose.x - farClump) / step); x <= (pose.x + farClump) / step; x++)
      for (let z = Math.floor((pose.z - farClump) / step); z <= (pose.z + farClump) / step; z++) {
        const u = (x + farSurface.white(x, z, 419)) * step
        const v = (z + farSurface.white(x, z, 1897)) * step
        if (Math.hypot(u - pose.x, hillside.height(u, v) - eye, v - pose.z) < farClump)
          assert.ok(roots.has(x + ',' + z))
      }
    assert.equal(nearClumps(visible(tufts, pose, hillside), { ...pose, height: 6 }, hillside).length, 0)
  }
})
test('each of the ten meadow specimen patterns owns independent curved strips', () => {
  assert.deepEqual(
    Array.from({ length: grassyIslands }, (_, i) => bladesIn(i)),
    [236, 236, 236, 236, 236, 236, 236, 236, 136, 136],
  )
  assert.equal(bladesIn(grassyIslands), 57)
  const indices = topology.tillerIndices
  const span = tillerIntervals * 6
  assert.equal(indices.length, perClump * span)
  for (let i = 0; i < perClump; i++) {
    const strip = indices.subarray(i * span, (i + 1) * span)
    const offset = (tillerIntervals + 1) * 2
    assert.equal(Math.min(...strip), i * offset)
    assert.equal(Math.max(...strip), (i + 1) * offset - 1)
  }
})

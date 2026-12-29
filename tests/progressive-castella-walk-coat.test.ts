import assert from 'node:assert/strict'
import test from 'node:test'
import { modelWorld } from '@everlight/rendering/host'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { compileModelProject } from 'everlight-engine/modeling'
import type { Result } from 'everlight-engine/result'
import { castellaProject } from '../examples/procedural-modeling/castella/design.ts'
import { bindLegCoat } from '../examples/procedural-modeling/castella/coat.ts'
import { bindStride, period, strideAt } from '../examples/procedural-modeling/castella/stride.ts'

function read<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}

test('Castella | leg spots retain rest coordinates through stance and swing at both densities', () => {
  const source = read(readModelProjectSync(castellaProject('legs')))
  const plan = read(compileModelProject(source))
  for (const preview of [true, false]) {
    const { meshes } = modelWorld(read(plan.evaluate(source.root.values, preview)).artifact)
    const bound = meshes.map(bindLegCoat)
    const animate = bindStride(bound)
    const frames = [0, 0.23, 0.53, 0.8].map((p) => animate(strideAt(p * period)))
    const changed = bound.filter((mesh, i) => mesh !== meshes[i]).map((m) => m.id)
    assert.deepEqual(changed.sort(), ['forelegs_coat', 'hindlegs_coat'])
    for (const [k, mesh] of bound.entries()) {
      if (mesh === meshes[k]) continue
      const { positions, uvs, colors } = mesh
      assert.ok(uvs && colors)
      // Reproduce the scene's UNORM8 packing before decoding the two depth channels.
      for (let i = 0; i < positions.length / 3; i++) {
        assert.equal(uvs[2 * i], positions[3 * i])
        assert.equal(uvs[2 * i + 1], positions[3 * i + 1])
        const r = Math.round(255 * colors[4 * i]),
          g = Math.round(255 * colors[4 * i + 1])
        assert.ok(r >= 0 && r <= 255 && g >= 0 && g <= 255)
        const z = -0.6 + (1.2 * (r + g / 255)) / 255
        assert.ok(Math.abs(z - positions[3 * i + 2]) < 0.00001)
      }
      for (const frame of frames) {
        assert.notEqual(frame[k].positions, positions)
        assert.equal(frame[k].uvs, uvs)
        assert.equal(frame[k].colors, colors)
      }
    }
  }
})

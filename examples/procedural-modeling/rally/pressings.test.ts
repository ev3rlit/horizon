import test from 'node:test'
import assert from 'node:assert/strict'
import { buildV4, changeWing } from './car'
import { base } from './parts'
import { patchMap, subpatch, tooling } from './pressings'
import { checkSeams } from './seams'
import { surfaceNetworkSchema } from '../../../packages/engine/src/modeling'
import { Vector3 } from 'three'

test('Authored G2 strips keep their hull, parent charts, and exact fixed borders at both qualities', () => {
  const car = buildV4()
  assert.equal(patchMap(tooling).length, 56)
  for (const source of Object.values(tooling)) {
    const n = surfaceNetworkSchema.parse(source.program.compose[0].options)
    assert.ok(n.seams.every((s) => s.continuity === 'G2'))
  }
  assert.deepEqual(subpatch(tooling, 'front', 'aftFoot', 0.375, 0.5), {
    patch: 'aftFootS3',
    parameter: [0, 0.5],
  })
  assert.equal(subpatch(tooling, 'front', 'aftFoot', 1, 1).patch, 'aftFootS7')
  for (const flare of [0, 6, 12]) {
    const s = { ...base, flare },
      full = changeWing(car, s, false),
      preview = changeWing(car, s, true)
    const target = full.parts.find((p) => p.id === 'LeftFrontFender')!.mesh
    assert.equal(target.indices.length, 2048 * 3)
    assert.equal(checkSeams(full).pass, true)
    for (const c of [full, preview]) {
      const m = c.parts.find((p) => p.id === 'LeftFrontFender')!.mesh
      assert.equal(m.indices.length, (c === full ? 2048 : 560) * 3)
      assert.equal(m.charts!.length, m.indices.length / 3)
      assert.ok(
        Math.abs(Math.min(...m.positions.filter((_, i) => i % 3 === 0)) + 0.92 + flare / 1000) < 1e-7,
      )
      const border = (mesh: typeof m) => {
        const rows = new Map<string, number[]>()
        for (let i = 0; i < mesh.positions.length / 3; i++) {
          const u = mesh.uvs![2 * i],
            v = mesh.uvs![2 * i + 1]
          if (u === 0 || u === 1 || v === 1)
            rows.set(u + ',' + v, Array.from(mesh.positions.slice(i * 3, i * 3 + 3)))
        }
        return rows
      }
      assert.deepEqual(border(m), border(target))
      for (let i = 0; i < m.indices.length; i += 3) {
        const [a, b, c] = Array.from(m.indices.slice(i, i + 3), (j) =>
          new Vector3().fromArray(m.positions, 3 * j),
        )
        assert.ok(b.sub(a).cross(c.sub(a)).length() > 1e-12)
      }
      assert.deepEqual(
        c.parts.filter((p, j) => p.mesh !== car.parts[j].mesh).map((p) => p.id),
        ['LeftFrontFender', 'LeftFrontLip', 'LeftFrontReturn'],
      )
    }
  }
})

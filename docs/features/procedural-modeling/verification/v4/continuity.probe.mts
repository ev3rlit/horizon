// CPU witness for the G1 fender authoring contract at 0e21e824.
// Do not treat these rejected G2 requests as permanent product requirements.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { wingSource } from '../../../../../examples/procedural-modeling/rally/fender.ts'
import {
  offsetSurface,
  surfaceNetworkSchema,
  surfaceNetworkSolid,
  surfaceOffsetSchema,
} from '../../../../../packages/engine/src/modeling/index.ts'
import { differential } from '../../../../../packages/engine/src/modeling/surface-differential.ts'
import { minus, times } from '../../../../../packages/engine/src/modeling/topology.ts'
import { EngineFault } from '../../../../../packages/engine/src/result.ts'

// A positive control exercises the same validator with a reversed G2 join.
const file = new URL('../v3/design/joint.source.json', import.meta.url)
const joint = JSON.parse(readFileSync(file, 'utf8')).program.compose[0]
const control = surfaceNetworkSchema.parse(joint.options)
assert.equal(control.seams[0].continuity, 'G2')
assert.equal(control.seams[0].reverse, true)
assert.equal(surfaceNetworkSolid(control).faces.length, 256)

function inspect(end: 1 | -1, flareMm: number) {
  const { id, program } = wingSource(end, flareMm)
  const [net, edit] = program.compose
  const wing = offsetSurface(
    surfaceNetworkSchema.parse(net.options),
    surfaceOffsetSchema.parse(edit.options),
  )
  assert.equal(wing.seams.length, end === 1 ? 3 : 5)
  assert.ok(wing.seams.every((s) => s.continuity === 'G1'))
  for (const preview of [true, false]) assert.ok(surfaceNetworkSolid(wing, preview).faces.length)

  return wing.seams.map((s, i) => {
    // Change only one requirement, keeping all control points and the other seams fixed.
    const strict = structuredClone(wing)
    strict.seams[i].continuity = 'G2'
    let lip: number
    try {
      surfaceNetworkSolid(strict)
      assert.fail('Revisit the G2 baseline for ' + id + '/' + s.id)
    } catch (error) {
      if (!(error instanceof EngineFault)) throw error
      assert.equal(error.data.code, 'model.continuity')
      assert.deepEqual(error.data.path, ['seams', i])
      const { seam, required, failed, t, expected, actual } = error.data.context
      assert.deepEqual([seam, required, failed, t, expected], [s.id, 'G2', 'G2', 0, 0.05])
      assert.ok(typeof actual === 'number' && Number.isFinite(actual) && actual > 0.05)
      lip = actual
    }

    // The validator stopped at the lip. Sample v=1/2 on the analytic patches
    // before smoothing, in the same three tangent-plane directions as verifySeam.
    const a = wing.patches[i],
      b = wing.patches[i + 1]
    assert.deepEqual([s.a, s.b, s.reverse], [[a.id, 'u1'], [b.id, 'u0'], false])
    const p = differential(wing.points, a, i)(1, 0.5)
    const q = differential(wing.points, b, i + 1)(0, 0.5)
    assert.ok(Math.hypot(...minus(p.position, q.position)) < 1e-12)
    const normalDelta = Math.hypot(...minus(p.normal, q.normal))
    assert.ok(normalDelta < 1e-12)
    const along = times(p.dv, 1 / Math.hypot(...p.dv))
    const left = p.curvatures(along),
      right = q.curvatures(along)
    const middle = Math.max(...left.map((k, j) => Math.abs(k - right[j])))
    assert.ok(Number.isFinite(middle))
    return { id, flareMm, seam: s.id, lip, middle, normalDelta }
  })
}

const samples = [...inspect(1, 0), ...inspect(-1, 0), ...inspect(1, 12)]
assert.equal(samples.filter((r) => r.middle > 0.05).length, 9)
console.log(JSON.stringify({ curvatureUnit: '1/m', lipV: 0, middleV: 0.5, samples }, null, 2))

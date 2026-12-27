import assert from 'node:assert/strict'
import test from 'node:test'
import { armorSource } from '../examples/procedural-modeling/armor.js'
import { crateSource, industrialCrate } from '../examples/procedural-modeling/crate.js'
import { openModelSource, solidVolume, validateSolid } from '../packages/engine/src/modeling/index.js'
import { value } from './support/operation.js'

test('P1-D: the through hole stays clear of the edited and unedited panels at both widths', () => {
  for (const width of [8, 10]) {
    const [left, right, body] = industrialCrate(width)
    assert.deepEqual([left, right], value(openModelSource(armorSource('edited', width))).parts)
    assert.equal(body.id, 'casing')
    validateSolid(body.solid)
    assert.ok(Math.abs(solidVolume(body.solid) - (24 * 4 * 9 - 1.2 * 4 * 4)) < 1e-6)
    for (const face of body.solid.faces) {
      const corners = face.vertices.map((i) => body.solid.vertices[i])
      // The open Y ray through the bore cannot cross any cap of a cell.
      const crosses = (axis: number) =>
        Math.min(...corners.map((v) => v[axis])) < 0 && Math.max(...corners.map((v) => v[axis])) > 0
      assert.ok(!crosses(0) || !crosses(2))
    }
    const raw = crateSource(width)
    raw.program.compose.reverse()
    assert.deepEqual(value(openModelSource(raw)).parts, [left, right, body])
  }
})

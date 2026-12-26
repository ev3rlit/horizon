import assert from 'node:assert/strict'
import test from 'node:test'
import { interior } from './interior.js'
import { kettle } from './kettle.js'
import { openProject, project } from './project.js'

const near = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1e-7, actual + ' != ' + expected)

test('Room edits preserve the opening, finish levels and furniture clearances at both limits', () => {
  const original = project('interior', interior())
  for (const width of [4, 4.2, 5.8, 6]) {
    const room = project('interior', interior(width))
    assert.deepEqual(room.assets, original.assets)
    const { model, artifact } = openProject(JSON.parse(JSON.stringify(room)))
    assert.deepEqual(
      model.parts.map((part) => part.id),
      original.source.outputs,
    )
    assert.ok(artifact.meshes.length < artifact.instances.length)
    const parts = new Map(model.parts.map((part) => [part.id, part]))
    const bounds = (id: string, axis = 0) => {
      const part = parts.get(id)
      assert.ok(part, id)
      const m = part.matrix
      const values = part.solid.vertices.map(
        ([x, y, z]) => m[9 + axis] + m[axis] * x + m[3 + axis] * y + m[6 + axis] * z,
      )
      return [Math.min(...values), Math.max(...values)]
    }
    const bottom = (id: string) => bounds(id, 1)[0]
    const top = (id: string) => bounds(id, 1)[1]
    const [left, right] = bounds('floor')
    near(left, -width / 2)
    near(right, width / 2)
    near(bottom('floor'), 0)
    near(top('floor'), bottom('board0'))
    near(bounds('floor', 2)[0], -1.8)
    near(bounds('floor', 2)[1], 1.8)
    for (const { id } of model.parts) {
      const [min, max] = bounds(id)
      assert.ok(min >= left - 1e-7 && max <= right + 1e-7, id + ' stays inside the floor width')
    }
    near(bounds('sideWall')[0], left)
    near(bounds('sideWall')[1], bounds('backLeft')[0])
    near(bounds('backRight')[1], right)
    near(bounds('windowGlass')[0], bounds('backLeft')[1])
    near(bounds('windowGlass')[1], bounds('backRight')[0])
    near(bottom('windowGlass'), top('windowApron'))
    near(top('windowGlass'), bottom('windowHeader'))
    near(bounds('windowSill')[1] - bounds('windowSill')[0], width * 0.44 + 0.3)

    for (const id of ['sideWall', 'caseBase', 'lampBase', 'planter', 'rug'])
      near(bottom(id), top('board0'))
    near(bounds('caseBack')[0], bounds('sideSkirt')[1])
    near(bottom('bay0Side0Book0'), top('shelf0'))
    assert.ok(bounds('caseBase')[1] < bounds('rug')[0])
    assert.ok(bounds('armRight')[1] < bounds('tableTop')[0])
    const planter = parts.get('planter')!.matrix
    const gap = Math.hypot(planter[9] - bounds('rug')[1], planter[11] - bounds('rug', 2)[0])
    assert.ok(gap >= 0.2, 'The planter base clears the corner of the rug')
    near(parts.get('chairSeat')!.matrix[9], -0.14 * width)
    near(parts.get('tableTop')!.matrix[9], 0.16 * width + 0.15)
    near(parts.get('tableLeg0')!.matrix[10], top('weave'))
    near(bottom('teafoot'), top('tableTop'))
    near(bottom('cup'), top('tableTop'))
  }
  for (const bad of [3.999, 6.001, NaN, Infinity]) assert.throws(() => interior(bad))
})

test('The complete enamel kettle travels with the tea table as a rigid assembly', () => {
  const original = kettle(0.18)
  for (const width of [4.2, 5.8]) {
    const parts = new Map(interior(width).map((piece) => [piece.id, piece]))
    const origin = parts.get('teafoot')!.position
    const table = parts.get('tableTop')!.position
    near(origin[0] - table[0], -0.115)
    near(origin[2] - table[2], -0.133)
    for (const piece of original) {
      const placed = parts.get('tea' + piece.id)
      assert.ok(placed, piece.id)
      assert.deepEqual({ ...placed, id: piece.id, position: piece.position }, piece)
      piece.position.forEach((v, i) => near(placed.position[i] - origin[i], v))
    }
  }
})

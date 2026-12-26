import assert from 'node:assert/strict'
import test from 'node:test'
import type { V } from './kit.js'
import { openProject, project } from './project.js'
import { robot } from './robot.js'

const near = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1e-7, actual + ' != ' + expected)
function same(a: V, b: V) {
  a.forEach((value, i) => near(value, b[i]))
}

test('Both ends of the arm travel preserve the mount, link lengths, wrist and claw alignment', () => {
  const base = project('robot', robot())
  assert.deepEqual(robot(), robot(0.25))
  for (const lift of [0, 0.25, Math.PI / 2, 1.7, 2]) {
    const doc = project('robot', robot(lift))
    assert.deepEqual(doc.source.outputs, base.source.outputs)
    assert.deepEqual(doc.assets, base.assets)
    const { model, artifact } = openProject(JSON.parse(JSON.stringify(doc)))
    const parts = new Map(model.parts.map((part) => [part.id, part]))
    function at(id: string, [x, y, z]: V = [0, 0, 0]): V {
      const part = parts.get(id)
      assert.ok(part, id)
      const m = part.matrix
      const axis = (i: number) => m[9 + i] + x * m[i] + y * m[3 + i] + z * m[6 + i]
      return [axis(0), axis(1), axis(2)]
    }
    const mesh = (id: string) => artifact.instances.find((i) => i.part === id)?.mesh
    assert.ok(mesh('rightPalm') !== undefined)
    assert.equal(mesh('rightPalm'), mesh('leftPalm'))
    const shoulder = at('rightShoulder')
    same(shoulder, [0.211, 0.448, 0])
    same(at('rightAxle', [0, 1, 0]), shoulder)
    for (const [link, start, end, length, angle] of [
      ['rightUpperArm', 'rightShoulder', 'rightElbow', 0.146, lift],
      ['rightForearm', 'rightElbow', 'rightWrist', 0.135, 1.45 * lift + 0.1],
    ] as const) {
      const a = at(start),
        b = at(end)
      same(at(link), a)
      same(at(link, [0, 1, 0]), b)
      const dx = b[0] - a[0],
        dy = b[1] - a[1]
      near(Math.hypot(dx, dy), length)
      near(Math.atan2(dx, -dy), angle)
    }

    // Test local offsets in the reopened palm frame, so a detached or unrotated finger fails.
    same(at('rightPalm', [0, 0.026, 0]), at('rightWrist'))
    same(at('rightPalm', [0, 0.161, 0]), at('rightElbow'))
    for (const [dir, name] of [
      [1, 'Outer'],
      [-1, 'Inner'],
    ] as const) {
      const finger = 'right' + name + 'Finger',
        tip = 'right' + name + 'Tip'
      same(at(finger, [0, 0.034, 0]), at('rightPalm', [dir * 0.032, 0, 0]))
      same(at(tip, [dir * 0.007, 0.031, 0]), at(finger))
      same(at(tip, [0, -0.0125, 0]), at('rightPalm', [dir * 0.025, -0.0775, 0]))
    }
    same(at('helmet'), [0, 0.682, 0])
    same(at('torso'), [0, 0.388, 0])
    for (const sole of ['leftSole', 'rightSole']) near(at(sole, [0, -0.0215, 0])[1], 0)
    for (const part of parts.values()) {
      for (const vertex of part.solid.vertices) assert.ok(at(part.id, vertex)[1] >= -1e-7, part.id)
    }
  }
})

test('A lift edit only moves right arm placements and rejects values outside its travel', () => {
  const raised = new Map(robot(1.7).map((piece) => [piece.id, piece]))
  for (const piece of robot()) {
    if (
      !/^right(UpperArm|Sleeve|Cuff|Elbow|Forearm|Gauntlet|Band|Wrist|Palm|Outer|Inner)/.test(piece.id)
    )
      assert.deepEqual(raised.get(piece.id), piece)
  }
  for (const input of [NaN, Infinity, -0.01, 2.01]) assert.throws(() => robot(input), RangeError)
})

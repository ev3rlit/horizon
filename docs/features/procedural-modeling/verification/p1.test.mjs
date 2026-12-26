import assert from 'node:assert/strict'
import test from 'node:test'
import { Ray, Vector3 } from 'three'
import {
  boxBoolean,
  combineAssembly,
  materializeModel,
  openModelSession,
  openModelSource,
  pickModelFace,
} from 'everlight-engine/modeling'
import { armorSource } from '../../../../examples/procedural-modeling/armor.ts'
import { crateSource } from '../../../../examples/procedural-modeling/crate.ts'
import { engineShapes, engineSource } from '../../../../examples/procedural-modeling/engine.ts'

function read(result) {
  assert.ok(result.ok, JSON.stringify(result.error))
  return result.value
}
function near(actual, expected, tolerance = 1e-5) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} ≠ ${expected}`)
}
const display = ({ parts, plan }) => read(materializeModel(parts, plan.revision))
const draw = (frame, id) => frame.instances.find((item) => item.part === id)

// Reconstruct triangles from the indexed display buffers, without consulting the editing topology.
function triangles({ mesh: { indices, positions } }) {
  const vertex = (i) => new Vector3().fromArray(positions, 3 * indices[i])
  return Array.from({ length: indices.length / 3 }, (_, i) => [
    vertex(3 * i),
    vertex(3 * i + 1),
    vertex(3 * i + 2),
  ])
}
function volume(faces) {
  return faces.reduce((sum, [a, b, c]) => sum + a.dot(new Vector3().crossVectors(b, c)) / 6, 0)
}

function checkPanels(frame, width, height, expected, count) {
  const port = draw(frame, 'port')
  const left = triangles(port)
  assert.equal(left.length, count)
  near(volume(left), expected, 1e-4)
  near(volume(triangles(draw(frame, 'starboard'))), width * 24, 1e-4)
  // Find the lid by position, then check the reverse lookup and original box UV projection.
  const cap = left.flatMap((points, i) =>
    points.every((p) => Math.abs(p.y - height) < 1e-5) ? [i] : [],
  )
  assert.equal(cap.length, 2)
  for (const triangle of cap) {
    const hit = { instance: port.id, revision: frame.revision, triangle }
    const picked = read(pickModelFace(frame, hit))
    assert.equal(picked.part, 'port')
    assert.deepEqual(picked.face, ['lift', 'cap', ['border', 'inner', ['plate', 'face', '+Y']]])
    left[triangle].forEach(({ x, z }, corner) => {
      const index = port.mesh.indices[3 * triangle + corner]
      near(port.mesh.uvs[2 * index], 0.5 + x / width)
      near(port.mesh.uvs[2 * index + 1], 0.5 - z / 6)
    })
  }
}

test('P1-A–C: display geometry and UVs survive a rejected edit and undo inside B01', (t) => {
  checkPanels(display(read(openModelSource(armorSource('reference', 10)))), 10, 2.5, 266.88, 28)
  const session = read(openModelSession(crateSource(8)))
  t.after(() => session.dispose())
  const edit = (call, field, value) =>
    session.edit({
      document: 'industrialCrate',
      revision: session.read().plan.revision,
      call,
      field,
      value,
    })
  checkPanels(display(session.read()), 8, 2.5, 209.32266667, 60)
  const wide = display(read(edit('plate', 'width', 10)))
  checkPanels(wide, 10, 2.5, 262.36266667, 60)
  const low = display(read(edit('lift', 'distance', 0.3)))
  checkPanels(low, 10, 2.3, 262.36266667 - 0.2 * 9.2 * 5.2, 60)
  assert.equal(edit('border', 'distance', 2.8).error.code, 'model.collapsedFace')
  assert.deepEqual(display(session.read()), low)
  const restored = display(read(session.undo(low.revision)))
  assert.deepEqual(restored, { ...wide, revision: low.revision + 1 })
})

test('P1-D: oriented surface integrals for union, intersection and difference', () => {
  const block = { center: [0, 0, 0], size: [4, 2, 2] }
  const tool = { center: [0, 0, 0], size: [1, 4, 1] }
  for (const [operation, expected] of Object.entries({ union: 18, intersection: 2, difference: 14 })) {
    const shape = boxBoolean('test', operation, block, tool)
    // Integrate x dy dz over the outward quads. Only the +/- X faces contribute.
    let integral = 0
    for (const face of shape.faces) {
      const corners = face.vertices.map((i) => shape.vertices[i])
      const x = corners[0][0]
      if (!corners.every((p) => p[0] === x)) continue
      for (const [i, [, y, z]] of corners.entries()) {
        const [, nextY, nextZ] = corners[(i + 1) % corners.length]
        integral += (x * (y * nextZ - z * nextY)) / 2
      }
    }
    near(integral, expected, 1e-9)
  }
})

test('P1-D: B01 rays pass through the bore and meet stock on all four sides', () => {
  const frame = display(read(openModelSource(crateSource())))
  const casing = triangles(draw(frame, 'casing'))
  near(volume(casing), 4 * (24 * 9 - 1.2 * 4), 1e-4)
  function hits(x, z) {
    const ray = new Ray(new Vector3(x, 8, z), new Vector3(0, -1, 0))
    const ys = new Set()
    for (const [a, b, c] of casing) {
      const hit = ray.intersectTriangle(a, b, c, false, new Vector3())
      if (hit) ys.add(Number(hit.y.toFixed(5)))
    }
    return [...ys].sort((a, b) => a - b)
  }
  for (const x of [-0.59, 0, 0.59])
    for (const z of [-1.99, 0, 1.99]) {
      assert.deepEqual(hits(x, z), [])
      if (x) assert.deepEqual(hits(Math.sign(x) * 0.61, z), [-6, -2])
      if (z) assert.deepEqual(hits(x, Math.sign(z) * 2.01), [-6, -2])
    }
})

test('P1-E: all 36 named gaps agree with world placements and the analytic bolt circle', () => {
  const radius = 0.8
  const source = engineSource({ boltRadius: radius, tallBolt: 'bolt6' }, -0.7, 1.1)
  source.children.find((child) => child.id === 'motor').children.reverse()
  const model = read(combineAssembly(source, engineShapes()))
  const frame = read(materializeModel(model.parts, 1))
  const names = ['pipe', ...Array.from({ length: 8 }, (_, i) => 'bolt' + i)].map(
    (id) => 'engine/motor/' + id,
  )
  const meshes = names.slice(1).map((id) => draw(frame, id).mesh)
  assert.equal(meshes.filter((m) => m === meshes[0]).length, 7)
  assert.notEqual(meshes[6], meshes[0])
  const center = (id) => new Vector3().fromArray(draw(frame, id).matrix, 9)
  assert.equal(model.clearances.length, 36)
  for (const [i, left] of names.entries())
    for (let j = i + 1; j < names.length; j++) {
      const right = names[j]
      const spacing = i === 0 ? radius : 2 * radius * Math.sin(((j - i) * Math.PI) / 8)
      near(center(left).distanceTo(center(right)), spacing)
      const pair = model.clearances.find((c) => c.left === left && c.right === right)
      assert.ok(pair, left + ' / ' + right)
      near(pair.gap, spacing - (i === 0 ? 0.35 + 0.075 : 0.08) - 0.08)
      assert.ok(pair.gap >= 0.1)
    }
})

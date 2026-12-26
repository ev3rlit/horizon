import assert from 'node:assert/strict'
import test from 'node:test'
import { engineShapes, engineSource, motor } from '../examples/procedural-modeling/engine.js'
import {
  combineAssembly,
  inspectTopology,
  materializeModel,
  radialSites,
  ringSolid,
  solidVolume,
  type Assembly,
} from '../packages/engine/src/modeling/index.js'
import { EngineFault, type Result } from '../packages/engine/src/result.js'

function read<T>(result: Result<T>): T {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}
function near(value: number, expected: number, tolerance = 1e-7) {
  assert.ok(Math.abs(value - expected) < tolerance, `${value} differs from ${expected}`)
}
const shapes = engineShapes()

test('B02: the lathe and swept circular profile close across split UVs', () => {
  for (const solid of Object.values(shapes)) {
    const { edges, vertices, faces, corners } = inspectTopology(solid)
    assert.equal(vertices.length - edges.length + faces.length, 2)
    assert.ok(edges.every((edge) => edge.corners.length === 2))
    assert.ok(solidVolume(solid) > 0)
    const start = new Set(corners.filter(({ uv }) => uv[0] === 0).map(({ vertex }) => vertex))
    assert.ok(corners.some(({ vertex, uv }) => uv[0] === 1 && start.has(vertex)))
  }
  // 11 distinct cross-sections of 12 sectors each, no extra cap or seam vertices.
  assert.equal(shapes.pipe.vertices.length, 11 * 12)
  const area = (6 / 2) * Math.sin((2 * Math.PI) / 6) * 0.08 ** 2
  near(solidVolume(shapes.tall) - solidVolume(shapes.standard), area * (0.14 - 0.09))
  const samples = { positions: [0, 0, 0, 1, 0, 0], uvs: [0, 0, 1, 0], indices: [] }
  assert.throws(
    () =>
      ringSolid('seam', samples, [
        ['A', '0'],
        ['A', '0'],
      ]),
    /model.ringSeam/,
  )
  assert.throws(() => ringSolid('seam', samples, [['A', '0']]), /model.ringSamples/)
})

test('B02: Field position and slope carry all joints and parallel clearance pairs into world space', () => {
  const source = engineSource()
  const built = read(combineAssembly(JSON.parse(JSON.stringify(source)), shapes))
  const support = built.parts.find((part) => part.id === 'engine/support')!
  assert.equal(built.parts.length, 11)
  // The 2 x 2 samples come from y = x/4 + z/8 + 3/4.
  const normal = [-0.25, 1, -0.125]
  normal.forEach((n, i) => near(support.matrix[i + 3], n / Math.hypot(...normal)))
  const position = [0.8, 0.9, -0.4]
  position.forEach((n, i) => near(support.matrix[i + 9], n))
  assert.equal(built.attachments.length, 11)
  assert.ok(built.attachments.every(({ distance, angle }) => distance < 1e-12 && angle < 1e-12))
  assert.equal(built.clearances.length, 36)
  const boltChecks = built.clearances.filter(({ left }) => !left.endsWith('/pipe'))
  assert.equal(boltChecks.length, 28)
  near(Math.min(...boltChecks.map((c) => c.gap)), 2 * 0.9 * Math.sin(Math.PI / 8) - 2 * 0.08)
  near(Math.min(...built.clearances.map((c) => c.gap)), 0.9 - 0.08 - 0.35 - 0.075)
  assert.throws(() => engineSource({}, 3, 0), EngineFault)
})

test('B02: editing one named fastener preserves seven prototypes, paths and all placements across reordering', () => {
  const before = read(combineAssembly(engineSource(), shapes))
  const edited = engineSource({ tallBolt: 'bolt3' })
  const group = edited.children.find((child) => child.id === 'motor')!
  assert.ok('children' in group)
  group.children.reverse()
  const after = read(combineAssembly(edited, shapes))
  const bolts = before.parts.filter((p) => p.shape === 'standard')
  assert.equal(bolts.length, 8)
  for (const part of bolts) {
    const changed = after.parts.find((p) => p.id === part.id)!
    assert.deepEqual(changed.key, part.key)
    assert.deepEqual(changed.matrix, part.matrix)
    assert.equal(part.solid, shapes.standard)
    assert.equal(changed.solid, part.id === 'engine/motor/bolt3' ? shapes.tall : part.solid)
  }
  const first = read(materializeModel(before.parts, 1))
  const next = read(materializeModel(after.parts, 2))
  assert.equal(first.meshes.length, 4)
  assert.equal(next.meshes.length, 5)
  assert.equal(next.instances.length, 11)
  assert.equal(first.instances.filter((i) => i.mesh === first.instances.at(-1)!.mesh).length, 8)
})

test('B02: a module can be nested twice with relative mounts and distinct paths', () => {
  const source: Assembly = {
    id: 'plant',
    position: [0, 2, 0],
    children: [
      { id: 'west', position: [-3, 0, 0], children: [motor({})] },
      { id: 'east', position: [3, 0, 0], children: [motor({})] },
    ],
  }
  const result = read(combineAssembly(source, shapes))
  assert.equal(result.attachments.length, 20)
  const bodies = result.parts.filter((p) => p.shape === 'body')
  assert.deepEqual(
    bodies.map((p) => p.id),
    ['plant/west/motor/body', 'plant/east/motor/body'],
  )
  assert.equal(bodies[0].solid, bodies[1].solid)
  near(bodies[1].matrix[9] - bodies[0].matrix[9], 6)
  near(bodies[0].matrix[10], 2.16)
})

test('A shallow-frozen input is detached once, and inclined cylinder pairs are rejected', () => {
  const copy = structuredClone(shapes.standard)
  const prototype = Object.freeze(copy)
  const source: Assembly = {
    id: 'gauge',
    children: [
      { id: 'left', shape: 'pin', color: '#eeeeee' },
      { id: 'right', shape: 'pin', color: '#eeeeee', position: [0.46, 0.49, 0] },
    ],
    clearances: [{ kind: 'parallelCylinders', left: ['left'], right: ['right'], minimum: 0.1 }],
  }
  const result = read(combineAssembly(source, { pin: prototype }))
  assert.equal(result.parts[0].solid, result.parts[1].solid)
  assert.notEqual(result.parts[0].solid.vertices, prototype.vertices)
  assert.ok(Object.isFrozen(result.parts[0].solid.vertices))
  assert.ok(!Object.isFrozen(prototype.vertices))
  near(result.clearances[0].gap, Math.hypot(0.46 - 2 * 0.08, 0.49 - 0.09))
  source.children[1].up = [0, 0, 1]
  const invalid = combineAssembly(source, { pin: prototype })
  assert.ok(!invalid.ok)
  assert.equal(invalid.error.code, 'model.nonParallel')
})

test('B02: interference and insufficient clearance identify both parts and the signed measured gap', () => {
  for (const [boltRadius, code] of [
    [0.35, 'model.interference'],
    [0.56, 'model.clearance'],
  ] as const) {
    const result = combineAssembly(engineSource({ boltRadius }), shapes)
    assert.ok(!result.ok)
    assert.equal(result.error.code, code)
    assert.equal(result.error.context.left, 'engine/motor/pipe')
    assert.equal(result.error.context.right, 'engine/motor/bolt0')
    near(Number(result.error.context.gap), Math.max(boltRadius - 0.505, -0.09))
    assert.equal(result.error.context.minimum, 0.1)
  }
})

test('B02: missing or moved mounts, a reversed axis and unresolved participants reject the candidate', () => {
  const source = motor({})
  const part = source.children.find((child) => child.id === 'bolt0')!
  assert.ok('shape' in part)
  const base = part.anchors!.base
  function fails(code: string) {
    const result = combineAssembly(source, shapes)
    assert.ok(!result.ok)
    assert.equal(result.error.code, 'model.' + code)
    return result.error
  }
  delete part.anchors!.base
  assert.equal(fails('missingAnchor').context.part, 'motor/bolt0')
  part.anchors!.base = base
  base.axis = [0, 1, 0]
  near(Number(fails('anchorAxis').context.angle), Math.PI)
  base.axis = [0, -1, 0]
  part.position![0] += 0.001
  near(Number(fails('anchorPosition').context.distance), 0.001)
  part.position![0] -= 0.001
  part.shape = 'missing'
  fails('missingShape')
  part.shape = 'standard'
  part.id = 'replacement'
  fails('missingPart')
  part.id = 'bolt1'
  fails('duplicateId')
  part.id = 'bolt0'
  assert.ok(combineAssembly(source, shapes).ok)
  assert.throws(() => radialSites(['a', 'a'], 1), /model.siteId/)
})

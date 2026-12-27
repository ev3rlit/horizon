// node --import tsx --test docs/features/procedural-modeling/p2-field.probe.mts
import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { crateSource } from '../../../examples/procedural-modeling/crate'
import {
  axis,
  compileField,
  compileSurface,
  lattice,
  point,
  readSurface,
  scalarField,
  space,
  surface,
  surfacePort,
} from '../../../packages/engine/src/field/index'
import { openModelSource, type XYZ } from '../../../packages/engine/src/modeling/index'
import { compile, execute, inputs } from '../../../packages/engine/src/operation/index'
import type { Result } from '../../../packages/engine/src/result'
import { quantity, range } from '../../../packages/engine/src/units/index'
import { evaluateField, fields } from '../../../packages/rendering/src/features'
import { fieldRaster } from '../../../packages/rendering/src/integration'

function value<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
function near(actual: unknown, expected: number) {
  assert.ok(typeof actual === 'number' && Math.abs(actual - expected) < 1e-6, `${actual} ≠ ${expected}`)
}

// Keep the P1 recipe, including the +Y local selector. Only the port placement changes.
function corner(rise: number, turn: number) {
  const source = crateSource(10)
  const place = source.program.compose.find((step) => step.options.id === 'port')!
  Object.assign(place.options, { position: [-6, rise, 0], rotation: [turn, 0, 0] })
  const part = value(openModelSource(source)).parts.find((part) => part.id === 'port')!
  const { solid, matrix: m } = part
  const cap = solid.faces.find((face) => face.key[0] === 'lift' && face.key[1] === 'cap')!
  assert.deepEqual(cap.key, ['lift', 'cap', ['border', 'inner', ['plate', 'face', '+Y']]])
  const index = cap.vertices.find((i) => solid.vertices[i][0] > 0 && solid.vertices[i][2] > 0)!
  const key = solid.vertexKeys?.[index]
  assert.ok(key)
  const [x, y, z] = solid.vertices[index]
  const axis = (i: number) => m[i] * x + m[i + 3] * y + m[i + 6] * z + m[i + 9]
  const world: XYZ = [axis(0), axis(1), axis(2)]
  return { key, world, local: solid.vertices[index] }
}

const poses = [corner(0, 0), corner(0.5, 0), corner(0.5, -Math.PI / 2)]

test('P2-B: XZ elevation agrees across Field, surfacePort and raster but misses vertical motion', (t) => {
  const floor = space('Floor', 'm')
  const grid = lattice(floor, axis(-8, 8, 2), axis(-8, 8, 2))
  const heights = [0, 2, 4, 6] // h(x,z) = 3 + x/8 + z/4
  const elevation = scalarField(grid, 'm', heights, { edge: 'clamp' })
  const plan = compileField(elevation)
  const terrain = compileSurface(surface(elevation, quantity('m', 0.25)))
  const schema = { x: z.number(), z: z.number() }
  const site = inputs(schema)
  const bind = (name: string) =>
    compile(readSurface(name, site.x, site.z), {
      inputs: schema,
      ports: { [name]: surfacePort(terrain) },
    })
  // A port called floor collides with the unary arithmetic operator.
  const collision = bind('floor')
  assert.ok(!collision.ok && collision.error.code === 'operation.failed')
  assert.match(collision.error.message ?? '', /Invalid arity floor/)
  const query = value(bind('ground'))
  const port: Parameters<typeof fieldRaster>[1] = {
    id: 'floor',
    components: ['value'],
    quantity: 'height',
    domain: { space: floor, axes: ['x', 'z'] },
    port: { direction: 'both', space: 'ground', range: range('m', 0, 6), clock: 'sim' },
  }
  const raster = value(fieldRaster(plan, port))
  const at = evaluateField(fields.raster('floor'), { rasters: { floor: raster } })
  for (const {
    world: [x, y, z],
  } of poses) {
    const expected = 3 + x / 8 + z / 4
    const surfaceSample = value(execute(query, { inputs: { x, z } }))
    assert.deepEqual(surfaceSample, value(terrain.read(point(floor, x, z))))
    near(surfaceSample.position[1], expected)
    near(value(plan.read(point(floor, x, z))).value, expected)
    near(at(x, y, z), expected)
    t.diagnostic(`world [${x}, ${y}, ${z}]   elevation ${expected} m`)
  }
  const reject = fieldRaster(compileField(scalarField(grid, 'm', heights)), port)
  assert.ok(!reject.ok && reject.error.code === 'render.fieldContract')
})

test('P2-B: cap wear follows world Y while the scratch stays at the same local corner', (t) => {
  const wear = fields.remap(fields.altitude(), [0, 4])
  assert.equal(wear.space, 'volume')
  const at = evaluateField(fields.slot('armor.wear'), { slots: { 'armor.wear': wear } })
  // A 2 cm test mark. The caller supplies the frame explicitly for this CPU comparison.
  const mark = (center: XYZ) => {
    const p = fields.join(fields.coordinate('x'), fields.altitude(), fields.coordinate('z'))
    return evaluateField(fields.remap(fields.length(fields.subtract(p, center)), [0, 0.02], [1, 0]))
  }
  const scratch = mark(poses[0].local)
  const misplaced = mark(poses[0].world)
  const expected = [
    [-1.4, 2.5, 2.6],
    [-1.4, 3, 2.6],
    [-1.4, 3.1, -2.5],
  ]
  for (const [i, { key, local, world }] of poses.entries()) {
    assert.deepEqual(key, poses[0].key)
    local.forEach((v, k) => near(v, [4.6, 2.5, 2.6][k]))
    world.forEach((v, k) => near(v, expected[i][k]))
    near(at(...world), [0.625, 0.75, 0.775][i])
    near(at(...local), 0.625)
    near(scratch(...local), 1)
    near(misplaced(...world), i === 0 ? 1 : 0)
    t.diagnostic(
      `pose ${i}   wear ${at(...world)}   local mark ${scratch(...local)}   world-locked mark ${misplaced(...world)}`,
    )
  }
})

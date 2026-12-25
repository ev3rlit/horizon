import assert from 'node:assert/strict'
import test from 'node:test'
import {
  axis,
  lattice,
  scalarField,
  compileField,
  point,
  space,
  surface,
  surfaceResult,
  compileSurface,
  compileSurfaceResult,
  type Surface,
  type SurfacePoint,
} from '../packages/engine/src/field'
import { quantity, convert } from '../packages/engine/src/units'
import { err, ok, issue, type Result, type SourcePath } from '../packages/engine/src/composition'
import { declarationSource, declarationWriter } from '../packages/engine/src/authoring'

const value = <T>(result: Result<T>) => {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
function fails(r: Result<unknown>, code: string, path: SourcePath) {
  if (r.ok) assert.fail('expected ' + code)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  assert.deepEqual(r.error.path, path)
  assert.deepEqual(r.error, JSON.parse(JSON.stringify(r.error)))
  return r.error
}
function close(actual: readonly number[], expected: readonly number[], eps = 1e-12) {
  assert.equal(actual.length, expected.length)
  for (let i = 0; i < expected.length; i++)
    assert.ok(Math.abs(actual[i] - expected[i]) < eps, JSON.stringify({ actual, expected }))
}
const deck = space('Deck', 'm')
const axes = lattice(deck, axis(-4, 2, 4), axis(-1, 1, 3))
const f = (x: number, z: number) => 2 * x - 3 * z + 0.4
const heights = [-1, 0, 1].flatMap((z) => [-4, -2, 0, 2].map((x) => f(x, z)))
const elevation = scalarField(axes, 'm', heights)
const radius = convert(quantity('cm', 25), 'm')
const ramp: Surface<typeof deck> = surface(elevation, radius)
const at = (x: number, z: number) => point(deck, x, z)

test('A finite footprint reads a named surface, preserves a tilted plane at edges, and never mutates the field', () => {
  const original = structuredClone(ramp)
  const accepted = value(surfaceResult(ok(elevation), ok(radius)))
  const missed = err(issue('survey.missing', { path: ['r16'] }))
  assert.deepEqual(accepted, ramp)
  assert.deepEqual(surfaceResult(missed, radius), missed)
  const plan = compileSurface(ramp)
  assert.deepEqual(plan.ir, original)
  assert.equal(plan.radius.value, 0.25)
  assert.equal(Object.isFrozen(plan.ir.field.values), true)
  const normal = [-2, 1, 3].map((x) => x / Math.sqrt(14))
  for (const x of [-4, -3.99, -1.001, 0, 0.499, 1.987, 2]) {
    for (const z of [-1, -0.897, 0, 0.512, 0.876, 1]) {
      const hit: SurfacePoint<typeof deck> = value(plan.read(at(x, z)))
      assert.deepEqual(hit.space, deck)
      close(hit.position, [x, f(x, z), z])
      close(hit.normal, normal)
      assert.equal(Object.isFrozen(hit.normal), true)
      assert.deepEqual(JSON.parse(JSON.stringify(hit)), hit)
    }
  }
  assert.deepEqual(ramp, original)
  if (false) {
    // @ts-expect-error A temperature field needs a declared conversion to elevation.
    surface(scalarField(axes, 'degC', heights), radius)
    // @ts-expect-error The footprint and the grid use the same length unit.
    surface(elevation, quantity('cm', 25))
    // @ts-expect-error A point in another reference frame cannot be read directly.
    plan.read(point(space('Boat', 'm'), 0, 0))
  }
})
test('Normals use the authored footprint, active window and boundary extension, including exact grid corners', () => {
  const profile = [0, 1, 4, 9, 16]
  const slab = lattice(deck, axis(0, 4, 5), axis(0, 1, 2))
  const data = scalarField(slab, 'm', [...profile, ...profile], { edge: 'clamp' })
  const small = compileSurface(surface(data, quantity('m', 0.125)))
  const large = compileSurface(surface(data, quantity('m', 1.5)))
  const incline = (dx: number) => [-dx, 1, 0].map((x) => x / Math.hypot(dx, 1))
  close(value(small.read(at(1.25, 0.5))).normal, incline(3))
  close(value(large.read(at(1.25, 0.5))).normal, incline(7.75 / 2.75))
  close(value(large.read(at(4, 0))).normal, incline((16 - 6.5) / 1.5))
  const outside = value(large.read(at(8, 0)))
  assert.deepEqual(outside.position, [8, 16, 0])
  assert.deepEqual(outside.normal, [0, 1, 0])
  const patch = scalarField(slab, 'm', [1, 4, 9, 1, 4, 9], {
    window: { column: 1, row: 0, columns: 3, rows: 2 },
  })
  const cut = compileSurface(surface(patch, quantity('m', 1)))
  close(value(cut.read(at(1, 0))).normal, incline(3))
  fails(cut.read(at(0.9, 0.5)), 'field.outside', ['x'])
})
test('Bulk reads agree with point reads across all interpolation modes and preserve the failing coordinate', () => {
  const xs = new Float32Array([-4, 0, 1, 0.381, 2])
  const zs = new Float64Array([-1, 0.891, 0.5, -0.492, 1])
  for (const filter of ['linear', 'nearest', 'monotone'] as const) {
    const source = scalarField(axes, 'm', heights, { filter })
    const plan = compileSurface(surface(source, radius))
    const block = value(plan.readMany(deck, xs, zs))
    assert.deepEqual(block.space, deck)
    assert.deepEqual(block.heights, value(compileField(source).readMany(deck, xs, zs)).values)
    for (let i = 0; i < xs.length; i++)
      assert.deepEqual(
        [...block.normals.subarray(i * 3, i * 3 + 3)],
        value(plan.read(at(xs[i], zs[i]))).normal,
      )
    const changed = zs.slice()
    changed[2] = 1.1
    fails(plan.readMany(deck, xs, changed), 'field.outside', ['z', 2])
    changed[0] = NaN
    fails(plan.readMany(deck, xs, changed), 'math.nonFinite', ['z', 0])
    fails(plan.readMany(deck, xs, zs.subarray(1)), 'field.length', ['z'])
    assert.deepEqual(value(plan.readMany(deck, xs, zs)), block)
  }
})
test('Round trips preserve radius units and reject mismatched geometry, invalid precision and unsafe inputs as data', () => {
  for (const format of ['json', 'yaml'] as const) {
    const write = declarationWriter(format)
    const doc = declarationSource(value(write(ramp)), format)
    assert.deepEqual(value(compileSurfaceResult(value(doc.read()))).ir, ramp)
    const invalid = { ...ramp, radius: quantity('m', 0) }
    const file = declarationSource(value(write(invalid)), format)
    const problem = fails(compileSurfaceResult(value(file.read())), 'field.radius', ['radius', 'value'])
    assert.equal(file.diagnose(problem)[0].match, 'exact')
  }
  fails(compileSurfaceResult({ ...ramp, field: { ...elevation, unit: 'km' } }), 'unit.mismatch', [
    'field',
    'unit',
  ])
  fails(compileSurfaceResult({ ...ramp, radius: quantity('km', 1) }), 'unit.mismatch', [
    'radius',
    'unit',
  ])
  fails(compileSurfaceResult({ ...ramp, radius: quantity('m', -1) }), 'field.radius', [
    'radius',
    'value',
  ])
  fails(compileSurfaceResult({ ...ramp, field: { ...elevation, values: [0] } }), 'schema.invalid', [
    'field',
    'values',
  ])
  fails(
    compileSurfaceResult({ ...ramp, field: { ...elevation, values: [0, 0, 0, 0] } }),
    'field.shape',
    ['field', 'values'],
  )
  const plan = compileSurface(JSON.parse(JSON.stringify(ramp)) as unknown)
  fails(plan.read(point(space('Boat', 'm'), 0.2, 0.4)), 'field.space', ['space', 'id'])
  const narrow = compileSurface(surface(elevation, quantity('m', 1e-150)))
  fails(narrow.read(at(1, 0)), 'field.resolution', ['x'])
  let touched = false
  const request = Object.defineProperty(at(0, 0), 'z', {
    get() {
      touched = true
      return 0
    },
  })
  assert.equal(plan.read(request).ok, false)
  assert.equal(touched, false)
})
test('Normals and points stay finite even at extreme inputs and survive JSON with no negative zero', () => {
  const huge = Number.MAX_VALUE
  for (const sign of [-1, 1]) {
    const field = scalarField(lattice(deck, axis(-1, 1, 2), axis(-1, 1, 2)), 'm', [
      -sign * huge,
      sign * huge,
      -sign * huge,
      sign * huge,
    ])
    const reading = value(compileSurface(surface(field, quantity('m', 1))).read(at(-0, -0)))
    assert.deepEqual(reading.position, [0, 0, 0])
    close(reading.normal, [-sign, 0, 0])
    assert.ok(reading.normal[1] > 0)
    assert.deepEqual(JSON.parse(JSON.stringify(reading)), reading)
  }
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { frequency } from '../../engine/src/composition/index'
import { axis, compileField, lattice, scalarField, space } from '../../engine/src/field/index'
import { cadence } from '../../engine/src/signals/index'
import { range } from '../../engine/src/units/index'
import type { RenderPort } from '../src/index'
import { moveGroundWindow, planGround, sampleRaster, type GroundWindow } from '../src/features'
import { fieldRaster } from '../src/integration'

const world = space('shore', 'm')
const port: RenderPort = {
  id: 'grid',
  quantity: 'height',
  components: ['value'],
  domain: { space: world, axes: ['x', 'z'] },
  port: {
    direction: 'both',
    space: world.id,
    range: range('m', -100, 100),
    clock: cadence('world', frequency(60)),
  },
}
const start: GroundWindow = {
  space: world.id,
  revision: 1,
  centerXZ: [2800, 0],
  cells: 8,
  stepM: 0.1,
  edgeCells: 1,
  protectedRadiusM: 0.2,
}

function field(x: number, z: number, dx: number, dz: number, lift = 0) {
  const domain = lattice(world, axis(x - 4 * dx, x + 4 * dx, 9), axis(z - 4 * dz, z + 4 * dz, 9))
  // Deliberately compute heights in local integer cells to avoid sharing the renderer's interpolation.
  const heights = Array.from(
    { length: 81 },
    (_, i) => 2 * (x - 2800 + ((i % 9) - 4) * dx) - (z + (Math.floor(i / 9) - 4) * dz) + lift,
  )
  return compileField(scalarField(domain, 'm', heights, { edge: 'clamp' }))
}

test('a decimal square grid still projects the same sloping surface after a 2.8 km translation', () => {
  const moved = moveGroundWindow(start, 2799.9, -0.3, 2)
  const base = field(2800, 0, 0.8, 0.8)
  const fine = field(2799.9, -0.3, 0.1, 0.1, 0.0625)
  const cut = planGround({ base, fine, window: moved, relief: 0.1 })
  if (!cut.ok) assert.fail(JSON.stringify(cut.error))
  const bed = fieldRaster(cut.value.bed, port)
  const detail = fieldRaster(cut.value.detail, port)
  if (!bed.ok) assert.fail(JSON.stringify(bed.error))
  if (!detail.ok) assert.fail(JSON.stringify(detail.error))
  assert.equal(cut.value.revision, 2)
  assert.ok(Math.abs(cut.value.maxOffsetM - 0.0625) < 1e-10)
  for (const [x, z] of [
    [2799.9, -0.3],
    [2799.85, -0.375],
    [2800.025, -0.25],
  ]) {
    const actual: number =
      sampleRaster(bed.value, x, z, { filter: 'linear' }) +
      sampleRaster(detail.value, x, z, { filter: 'linear' })
    const expected = 2 * (x - 2800) - z + 0.0625
    assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} vs ${expected} at ${x}, ${z}`)
  }
})

test('a measurable change to only one axis is rejected on both sides of the ground handoff', () => {
  const base = field(2800, 0, 0.8, 0.8)
  for (const dz of [0.1 - 1e-10, 0.1 + 1e-10, 0.11]) {
    const fine = field(2800, 0, 0.1, dz)
    const cut = planGround({ base, fine, window: start })
    assert.ok(!cut.ok && cut.error.code === 'render.groundWindow')
    assert.deepEqual(cut.error.path, ['ground', 'fine'])
    const raster = fieldRaster(fine, port)
    assert.ok(!raster.ok && raster.error.code === 'render.fieldContract')
  }
})

test('a large origin does not excuse an axis mismatch that noticeably shifts the last row', () => {
  const domain = lattice(world, axis(1e14 - 4, 1e14 + 4, 9), axis(-4.001, 4.001, 9))
  const grid = compileField(scalarField(domain, 'm', Array(81).fill(0), { edge: 'clamp' }))
  const raster = fieldRaster(grid, port)
  assert.ok(!raster.ok && raster.error.code === 'render.fieldContract')
})

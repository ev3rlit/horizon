// Read-only witnesses for the 01 proposal. Run from the repository root with Node + tsx.
// The assertions describe this revision, including its limits. Revisit them when those change.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { EngineFault, type Result } from '../../../../packages/engine/src/result.js'
import {
  compile,
  curve,
  execute,
  surface,
  type Operation,
} from '../../../../packages/engine/src/operation/index.js'
import {
  resolveModelSites,
  compileModelProject,
  type ModelSite,
} from '../../../../packages/engine/src/modeling/index.js'
import {
  projectLimits,
  readModelProjectSync,
} from '../../../../packages/engine/src/modeling/project-source.js'
import { linkOperation } from '../../../../packages/engine/src/modeling/project-operation.js'
import {
  createRaster,
  evaluateField,
  fields,
  gridOf,
  lakeDepth,
} from '../../../../packages/rendering/src/features/index.js'

function read<T>(result: Result<T>) {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}
const run = <T,>(op: Operation<T>) => read(execute(read(compile(op)), {}))
const meters = (n: number) => Number(n.toFixed(9))

// Sample the same section in parameter space. No mesh tessellation or screen-space estimate.
const path = curve.cubicBezier([0, 0, 0], [0, 2, 50], [35, 8, 90], [90, 8, 130])
function seam(splitFirst: boolean) {
  const section = curve.line([-4, 0, 0], [4, 0, 0])
  const whole = surface.sweep(section, path)
  const part = (a: number, b: number) =>
    splitFirst ? surface.sweep(section, curve.trim(path, a, b)) : surface.trim(whole, 0, 1, a, b)
  return [0, 0.5, 1].map((u) => {
    const a = run(surface.evaluate(part(0, 0.5), u, 1))
    const b = run(surface.evaluate(part(0.5, 1), u, 0))
    return meters(Math.hypot(...a.map((n, i) => n - b[i])))
  })
}
const splitThenSweep = seam(true)
const sweepThenSplit = seam(false)
assert.ok(splitThenSweep[0] > 0.16 && splitThenSweep[1] === 0 && splitThenSweep[2] > 0.16)
assert.deepEqual(sweepThenSplit, [0, 0, 0])

// Compare the same world sample (0,0) in the basin and in both overlapping half grids.
function depth(xMin: number, xMax: number) {
  const grid = gridOf({ size: [xMax - xMin, 4], spacing: 1, center: [(xMax + xMin) / 2, 0] })
  const bowl = createRaster(grid)
  for (let i = 0; i < bowl.data.length; ++i) {
    const x = xMin + (i % grid.columns)
    const z = Math.floor(i / grid.columns) - 2
    bowl.data[i] = Math.max(Math.abs(x), Math.abs(z)) === 2 ? 10 : 0
  }
  return lakeDepth(bowl).data[2 * grid.columns - xMin]
}
const centerDepthM = [depth(-2, 2), depth(-2, 0), depth(0, 2)]
assert.deepEqual(centerDepthM, [10, 0, 0])

const crossing = fields.path([
  [-10, -10],
  [10, 10],
  [-10, 10],
  [10, -10],
])
const picked = evaluateField(crossing.along)(0, 0, 0)
const passes = [Math.hypot(10, 10), Math.hypot(20, 20) + 20 + Math.hypot(10, 10)]
assert.ok(typeof picked === 'number' && Math.abs(picked - passes[0]) < 1e-9)

const regions = Array.from({ length: 8 }, (_, i) => {
  const site: ModelSite = { key: ['shrub', String(i)], i, j: 0, x: i * 0.75, z: 0, priority: 100 - i }
  return { id: 'r' + i, cut: 'c', candidates: [site] }
})
function winners(input: typeof regions) {
  return read(
    resolveModelSites(input, { regions: input.map((r) => r.id), cut: 'c', spacing: 1, budget: 20 }),
  )
    .filter((r) => r.reason === 'selected')
    .map((r) => r.site.i)
}
const scatter = {
  full: winners(regions),
  reversed: winners(regions.slice().reverse()),
  missingFirst: winners(regions.slice(1)),
}
assert.deepEqual(scatter.full, [0, 2, 4, 6])
assert.deepEqual(scatter.reversed, scatter.full)
assert.deepEqual(scatter.missingFirst, [1, 3, 5, 7])

// Exercise the restricted model project linker directly, independently of the Operation compiler.
function resampleBinding() {
  const plan = read(compile(curve.resample(path, 8)))
  read(execute(plan, {}))
  try {
    linkOperation(plan.document, {}, projectLimits)
  } catch (error) {
    if (!(error instanceof EngineFault)) throw error
    assert.equal(error.data.code, 'model.project.external')
    return { operation: 'ok', projectError: error.data.code, path: error.data.path }
  }
  assert.fail('The model project binding now accepts resample. Re-evaluate the proposed boundary.')
}

const asset = new URL(
  '../../../../examples/procedural-modeling/pickup/talus.model.json',
  import.meta.url,
)
const project = read(
  compileModelProject(read(readModelProjectSync({ packageText: readFileSync(asset, 'utf8') }))),
)
const truck = [1580, 2080].map((bedLength) => {
  const { dimensions: d, artifact } = read(project.evaluate({ ...project.defaults, bedLength }, false))
  const wheelXYZm = ['FrontL', 'FrontR', 'RearL', 'RearR'].map((site) => {
    const wheel = artifact.instances.find((i) => i.id === 'wheel_rubber' + site)
    assert.ok(wheel)
    return wheel.matrix.slice(9, 12).map(meters)
  })
  assert.equal(meters(wheelXYZm[2][2] - wheelXYZm[0][2]), d.wheelbase / 1000)
  assert.equal(wheelXYZm[0][1], d.radius / 1000)
  return {
    bedLengthMm: bedLength,
    wheelbaseMm: d.wheelbase,
    radiusMm: d.radius,
    wheelXYZm,
    meshes: artifact.meshes.length,
    instances: artifact.instances.length,
  }
})
assert.deepEqual(
  truck.map((t) => t.wheelbaseMm),
  [3400, 3900],
)
console.log(
  JSON.stringify(
    {
      gapM: { splitThenSweep, sweepThenSplit },
      centerDepthM,
      crossingM: { picked: meters(picked), passes: passes.map(meters) },
      scatter,
      resampleBinding: resampleBinding(),
      truck,
    },
    null,
    2,
  ),
)

import assert from 'node:assert/strict'
import test from 'node:test'
import type { Result } from '../src/engine'
import { createRaster } from '../src/features/field'
import { compileScatter, type ScatterRule, type ScatterSources } from '../src/features/scatter'
import { groundOf } from '../src/features/terrain/query'
import { run, setup, world } from './host-kit'

function take<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function rejects(r: Result<unknown>, code: string) {
  if (r.ok) assert.fail('Expected rejection')
  assert.equal(r.error.code, code)
}

const rule: ScatterRule = {
  id: 'gravel',
  revision: 3,
  mesh: 'box',
  surface: 'left',
  spacing: 1,
  seed: 7,
  minDistance: 1.2,
}
const bounds = { minX: -8.25, minZ: -6, maxX: 9.5, maxZ: 7.75 }
const soil: ScatterSources = {
  ground: {
    height: (x, z) => x - z,
    normal: (x) =>
      x > 0 ? [-2 / Math.sqrt(5), 1 / Math.sqrt(5), 0] : [0, 2 / Math.sqrt(5), 1 / Math.sqrt(5)],
  },
  moisture: (_, z) => (z < 0 ? 0.25 : 0.75),
}

test('scatter has one owner at the exact corner of four tiles, with separation across seams', () => {
  const plan = take(compileScatter(rule))
  const all = take(plan.place(bounds, soil))
  assert.ok(all.length > 10)
  const corner = all[Math.floor(all.length / 2)]
  const [x, , z] = corner.position
  const split = [
    { ...bounds, maxX: x, maxZ: z },
    { ...bounds, minX: x, maxZ: z },
    { ...bounds, maxX: x, minZ: z },
    { ...bounds, minX: x, minZ: z },
  ].map((area) => take(plan.place(area, soil)))
  assert.ok(split[3].some((p) => p.id === corner.id))
  const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id)
  assert.deepEqual(split.flat().sort(byId), [...all].sort(byId))
  assert.equal(new Set(all.map((p) => p.id)).size, all.length)
  for (const [k, p] of all.entries()) {
    const [x, y, z] = p.position
    assert.equal(y, soil.ground.height(x, z))
    assert.equal(p.mesh, rule.mesh)
    assert.equal(p.surface, rule.surface)
    for (const q of all.slice(k + 1)) assert.ok(Math.hypot(x - q.position[0], z - q.position[2]) >= 1.2)
  }
  const moved = take(plan.place({ ...bounds, minX: -2.5, maxX: 13.5 }, soil))
  assert.deepEqual(
    moved.filter((p) => p.position[0] < bounds.maxX),
    all.filter((p) => p.position[0] >= -2.5),
  )
})

test('a serialized rule reproduces its sites, and increasing density preserves surviving IDs', () => {
  const plan = take(compileScatter(rule))
  const draw = (change: Partial<ScatterRule>) =>
    take(take(compileScatter({ ...rule, ...change })).place(bounds, soil))
  const all = take(plan.place(bounds, soil))
  assert.deepEqual(draw(JSON.parse(JSON.stringify(plan.rule))), all)
  assert.deepEqual(draw({ density: 0 }), [])
  const sparse = draw({ density: 0.12 })
  assert.ok(sparse.length > 0 && sparse.length < all.length)
  const ids = new Set(sparse.map((p) => p.id))
  assert.deepEqual(
    all.filter((p) => ids.has(p.id)),
    sparse,
  )
  assert.notDeepEqual(
    draw({ seed: 8 }).map((p) => p.position),
    all.map((p) => p.position),
  )
  assert.ok(draw({ revision: 4 }).every((p) => !ids.has(p.id)))
})

test('height, slope in m/m and moisture limit candidate eligibility before thinning', () => {
  const plan = (change: Partial<ScatterRule>) =>
    take(compileScatter({ ...rule, minDistance: 0, ...change }))
  const all = take(plan({}).place(bounds, soil))
  const wet = take(
    plan({ height: [-5, 0], slope: [0.5, 1], moisture: [0.75, 0.75] }).place(bounds, soil),
  )
  const include = ({ position: [x, y, z] }: (typeof all)[number]) =>
    x <= 0 && y >= -5 && y <= 0 && z >= 0
  assert.ok(wet.length > 0)
  assert.deepEqual(wet, all.filter(include))
  const filtered = take(plan({ slope: [0, 1], minDistance: 1.2 }).place(bounds, soil))
  const west: ScatterSources = { ground: { ...soil.ground, height: (x) => (x > 0 ? 1 : -1) } }
  const equivalent = take(plan({ height: [-1, -1], minDistance: 1.2 }).place(bounds, west))
  assert.deepEqual(
    filtered.map((p) => p.id),
    equivalent.map((p) => p.id),
  )
})

test('invalid scatter rules, missing or invalid samples and outsized grids fail before producing instances', () => {
  for (const change of [
    { density: 1.01 },
    { spacing: 0 },
    { minDistance: -1 },
    { seed: Number.MAX_SAFE_INTEGER },
    { height: [2, 1] },
    { slope: [-1, 2] },
    { moisture: [0, 2] },
  ] satisfies Partial<ScatterRule>[])
    rejects(compileScatter({ ...rule, ...change }), 'render.scatterRule')
  const plan = take(compileScatter({ ...rule, moisture: [0, 1], slope: [0, 10] }))
  rejects(plan.place({ ...bounds, maxX: bounds.minX }, soil), 'render.scatterArea')
  rejects(plan.place(bounds, { ground: soil.ground }), 'render.scatterInput')
  rejects(plan.place(bounds, { ...soil, moisture: () => NaN }), 'render.scatterInput')
  rejects(
    plan.place(bounds, { ...soil, ground: { ...soil.ground, height: () => Infinity } }),
    'render.scatterInput',
  )
  rejects(
    plan.place(bounds, { ...soil, ground: { ...soil.ground, normal: () => [0, 0, 0] } }),
    'render.scatterInput',
  )
  let reads = 0
  const count = {
    ...soil,
    moisture: () => {
      reads++
      return 1
    },
  }
  rejects(plan.place({ ...bounds, maxX: 1e8 }, count), 'render.scatterBudget')
  rejects(
    take(compileScatter({ ...rule, moisture: [0, 1], minDistance: 100 })).place(bounds, count),
    'render.scatterBudget',
  )
  assert.equal(reads, 0)
})

for (const compute of [true, false])
  test(`scatter draws one instanced mesh and surface from the ground raster (compute=${compute})`, async () => {
    const ground = groundOf(
      createRaster(
        { origin: [-5, -5], columns: 11, rows: 11, spacing: 1 },
        Float32Array.from({ length: 121 }, (_, i) => ((i % 11) - 5) / 8),
      ),
      { filter: 'linear' },
    )
    const plan = take(compileScatter({ ...rule, slope: [0.1, 0.2] }))
    const instances = take(plan.place({ minX: -3, minZ: -3, maxX: 3, maxZ: 3 }, { ground }))
    assert.ok(instances.length > 1)
    for (const {
      position: [x, y],
    } of instances)
      assert.ok(Math.abs(y - x / 8) < 1e-6)
    const { view, renderer, work, device } = setup({ recording: { compute } })
    const main = await view({ world: world('scatter', { instances }) })
    run(main)
    const [draw] = work('geometry.draw')
    assert.ok(draw.kind === 'raster')
    assert.equal(draw.batches.length, 1)
    assert.equal(draw.batches[0].draw.kind, 'indirect')
    renderer.dispose()
    assert.equal(device.live.length, 0)
    device.dispose()
  })

test('an eligibility mask removes competitors before thinning across the complete halo', () => {
  const standard = take(compileScatter(rule))
  const masked = take(compileScatter({ ...rule, eligibility: 'dry' }))
  const unmasked = take(standard.place(bounds, soil))
  const allow = (id: string, x: number, z: number) => {
    assert.equal(id, 'dry')
    return !unmasked.some(({ position }) => position[0] === x && position[2] === z)
  }
  const sources = { ...soil, eligible: allow }
  const all = take(masked.place(bounds, sources))
  assert.ok(all.length > 0)
  assert.ok(all.every(({ position: [x, , z] }) => allow('dry', x, z)))
  const split = [
    { ...bounds, minX: 0 },
    { ...bounds, maxX: 0 },
  ].flatMap((area) => take(masked.place(area, sources)))
  assert.deepEqual(split.map((x) => x.id).sort(), all.map((x) => x.id).sort())
  assert.deepEqual(take(standard.place(bounds, sources)), unmasked)
  rejects(masked.place(bounds, soil), 'render.scatterInput')
  rejects(
    masked.place(bounds, { ...soil, eligible: () => undefined as unknown as boolean }),
    'render.scatterInput',
  )
})

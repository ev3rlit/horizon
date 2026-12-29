import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import { library } from '../src/engine'
import { expandSource } from '../src/index'
import {
  changedRegion,
  createRaster,
  defineFieldOperator,
  editRaster,
  evaluateField,
  fieldHost,
  fieldNode,
  fields,
  gridOf,
  rasterFeature,
  rasterizeField,
  sourceField,
  sourceFieldWith,
  type Raster,
} from '../src/features'
import {
  createRasterProcessor,
  depositRaster,
  gaborRaster,
  processRaster,
  rasterHalo,
  rasterRegions,
  type RasterStep,
} from '../src/features/material/runtime'
import { run, setup } from './host-kit'

const grid = (columns: number, rows: number, spacing = 1) => ({
  columns,
  rows,
  spacing,
  origin: [0, 0] as const,
})
const edit = (raster: Raster, x: number) =>
  editRaster(raster, { x, y: 0, width: 1, height: 1 }, (v) => v + 1)

test('Raster upload follows real ancestry across unequal branches and expired history', async () => {
  const base = rasterizeField(fields.coordinate('x'), gridOf({ size: [1, 1], spacing: 1 / 512 }))
  const a = edit(base, 1),
    b = edit(base, 2),
    child = edit(b, 3)
  let next = base
  const kit = setup({ modules: [fieldHost({ rasters: { mask: () => next } })] })
  try {
    const view = await kit.view({ document: rasterFeature('mask', { size: [513, 513] }) })
    const areas = [base, a, b, b, child, a, child].map((value, i) => {
      next = value
      run(view, 1, i)
      return view.inspect().metrics['render.field.uploaded'] ?? 0
    })
    assert.deepEqual(areas, [263169, 1, 263169, 0, 1, 263169, 263169])
  } finally {
    kit.renderer.dispose()
    kit.device.dispose()
  }
  const first = createRaster(grid(5, 4))
  let current = first
  for (let i = 0; i < 64; i++) current = edit(current, 1)
  assert.equal(changedRegion(current, first)?.width, 1)
  assert.equal(changedRegion(edit(current, 1), first)?.width, 5)
})

test('Custom field documents need an explicit versioned reader and matching constructor', () => {
  const operator = defineFieldOperator({
    id: 'study.square',
    print: ({ args: [x] }) => '(' + x + ' * ' + x + ')',
    run: () => (args) => Number(args[0]) ** 2,
  })
  const square = fieldNode(operator.id, 1, [fields.coordinate('x')], { version: 1 })
  const custom = sourceFieldWith([
    {
      operator,
      version: 1,
      restore(args, values) {
        if (args.length !== 1 || args[0].width !== 1) throw new RangeError('scalar required')
        return fieldNode(operator.id, 1, args, z.strictObject({ version: z.literal(1) }).parse(values))
      },
    },
  ])
  const read = (reader: typeof sourceField, field: unknown) =>
    expandSource(
      JSON.stringify({
        kind: 'rendering.source',
        version: 1,
        id: 'sample',
        program: {
          version: 1,
          compose: [
            {
              use: 'field@1',
              options: {
                operatorVersion: 1,
                id: 'sample',
                field,
                contract: { range: [0, 100], slot: true },
              },
            },
          ],
        },
      }),
      library({ 'field@1': reader }),
    )
  assert.equal(read(sourceField, square).ok, false)
  const result = read(custom, square)
  assert.ok(result.ok, JSON.stringify(result))
  assert.equal(evaluateField(square)(3, 0, 0), 9)
  const mod = result.value.document.features.find((f) => f.id === 'field.sample')!.implementations[0]
    .modules![0]
  assert.ok(mod.code.includes(' * '))
  assert.equal(read(custom, { ...square, values: { version: 2 } }).ok, false)
  assert.equal(read(custom, { ...square, args: [] }).ok, false)
  assert.equal(read(custom, { ...square, width: 2 }).ok, false)
  assert.equal(read(custom, { ...square, values: { version: 1, unknown: 1 } }).ok, false)
})

test('A 513-column ramp needs the adjacent texel across the tile cut', () => {
  const source = rasterizeField(fields.coordinate('x'), grid(513, 2))
  const steps: RasterStep[] = [{ kind: 'gradient', axis: 'x' }]
  const full = processRaster(source, steps, { tile: 513 })
  const tiled = processRaster(source, steps, { tile: 257 })
  assert.equal(rasterHalo(steps), 1)
  assert.deepEqual(tiled.data, full.data)
  assert.deepEqual(Array.from(tiled.data.slice(256, 258)), [1, 1])
  const truncated = rasterizeField(fields.coordinate('x'), grid(257, 2))
  assert.equal(processRaster(truncated, steps).data[256], 0.5)
})

test('Two blurs and a gradient read five neighbours, including opposite chart corners', () => {
  const source = rasterizeField(fields.coordinate('x'), grid(35, 18, 0.125))
  const steps: RasterStep[] = [
    { kind: 'blur', radius: 2 },
    { kind: 'blur', radius: 2 },
    { kind: 'gradient', axis: 'x' },
  ]
  assert.equal(rasterHalo(steps), 5)
  const out = processRaster(source, steps, { tile: 7 })
  assert.equal(out.data[7], 1)
  assert.deepEqual(out.data, processRaster(source, steps, { tile: 128 }).data)
  const corner = { x: 0, y: 0, width: 1, height: 1 }
  const regions = rasterRegions(source, corner, rasterHalo(steps), 'repeat')
  assert.equal(regions.length, 4)
  const dirty = processRaster(edit(source, 0), steps, { tile: 7, edge: 'repeat' })
  const original = processRaster(source, steps, { edge: 'repeat' })
  assert.notEqual(dirty.data.at(-1), original.data.at(-1))
  const patched = original.data.slice()
  for (const r of regions)
    for (let y = r.y; y < r.y + r.height; y++)
      for (let x = r.x; x < r.x + r.width; x++) patched[y * 35 + x] = dirty.data[y * 35 + x]
  assert.deepEqual(patched, processRaster(edit(source, 0), steps, { tile: 128, edge: 'repeat' }).data)
})

test('Global labels track bridge removal, diagonal seams and explicit periodicity', () => {
  const source = createRaster(grid(5, 2), Float32Array.from([1, 1, 1, 1, 1, 0, 0, 0, 0, 0]))
  const step = { kind: 'components', threshold: 0.5 } as const
  const split = editRaster(source, { x: 2, y: 0, width: 1, height: 1 }, () => 0)
  assert.equal(rasterHalo([step]), null)
  assert.deepEqual([...processRaster(source, [step], { tile: 2 }).data.slice(0, 5)], [1, 1, 1, 1, 1])
  assert.deepEqual([...processRaster(split, [step], { tile: 2 }).data.slice(0, 5)], [1, 1, 0, 4, 4])
  assert.deepEqual(
    [...processRaster(split, [step], { edge: 'repeat' }).data.slice(0, 5)],
    [1, 1, 0, 1, 1],
  )
  assert.equal(
    processRaster(
      editRaster(split, { x: 2, y: 1, width: 1, height: 1 }, () => 1),
      [{ ...step, connectivity: 8 }],
    ).data[4],
    1,
  )
})

test('Separable distance transform agrees with exhaustive stable nearest points', () => {
  for (const edge of ['clamp', 'repeat'] as const)
    for (let seed = 0; seed < 15; seed++) {
      const w = 9,
        h = 7
      const source = createRaster(
        grid(w, h, 0.25),
        Float32Array.from({ length: w * h }, (_, i) => Number((i * 71 + seed * 17) % 13 < 2)),
      )
      const keys = processRaster(source, [{ kind: 'nearest', threshold: 1 }], { edge })
      const distances = processRaster(source, [{ kind: 'distance', threshold: 1 }], { edge })
      for (let i = 0; i < w * h; i++) {
        let key = 0,
          min = Infinity
        for (let j = 0; j < w * h; j++)
          if (source.data[j]) {
            const dx = Math.abs((i % w) - (j % w)),
              dy = Math.abs(Math.floor(i / w) - Math.floor(j / w))
            const d =
              edge === 'repeat'
                ? Math.hypot(Math.min(dx, w - dx), Math.min(dy, h - dy))
                : Math.hypot(dx, dy)
            if (d < min) {
              min = d
              key = j + 1
            }
          }
        assert.equal(keys.data[i], key)
        assert.equal(distances.data[i], Math.fround(min * 0.25))
      }
    }
  assert.throws(() => processRaster(createRaster(grid(2, 2)), [{ kind: 'distance', threshold: 1 }]))
})

test('Deposits order by layer and ID, masks and seeded periodic patterns stay composable', () => {
  const sheet = createRaster(grid(5, 3))
  const a = { id: 1, layer: 0, center: [2, 1], size: [3, 1], value: 1 } as const
  const b = { ...a, id: 2, value: 2, angle: Math.PI / 2 }
  const marked = depositRaster(sheet, [b, a])
  assert.deepEqual(marked.data, depositRaster(sheet, [a, b]).data)
  assert.equal(marked.data[7], 2)
  assert.equal(depositRaster(sheet, [b, { ...a, layer: 1 }]).data[7], 1)
  const spread = processRaster(marked, [
    { kind: 'dilate', radius: 1 },
    { kind: 'erode', radius: 1 },
    { kind: 'range', quantiles: [0, 1] },
    { kind: 'scan', threshold: 0.5, width: 0 },
  ])
  assert.equal(spread.data[7], 1)
  const pattern = { cell: 1, frequency: 4, angle: Math.PI / 4, seed: 117, period: [4, 3] as const }
  const waves = gaborRaster(grid(33, 25, 1 / 8), pattern)
  assert.equal(waves.data[0], waves.data.at(-1))
  assert.deepEqual(waves.data, gaborRaster(waves, pattern).data)
  assert.notDeepEqual(waves.data, gaborRaster(waves, { ...pattern, angle: 0 }).data)
  assert.throws(() => processRaster(sheet, [{ kind: 'warp', offsets: [[2, 0]], maxRadius: 1 }]))
  assert.throws(() => processRaster(sheet, [{ kind: 'diffuse', k: 0.26, iterations: 1 }]))
})

test('Incremental filters update only supported regions and fall back on global or sibling changes', () => {
  const base = createRaster(grid(35, 25))
  const steps: RasterStep[] = [
    { kind: 'blur', radius: 2 },
    { kind: 'blur', radius: 2, rangeSigma: 1 },
    { kind: 'gradient', axis: 'x' },
  ]
  for (const edge of ['repeat', 'clamp'] as const) {
    const process = createRasterProcessor(steps, { edge })
    const original = process(base)
    const a = edit(base, 0)
    const updated = process(a)
    assert.equal(process(a), updated)
    assert.deepEqual(updated.data, processRaster(a, steps, { edge }).data)
    assert.equal(updated.lineage, original.lineage)
    assert.equal(updated.edits.length, edge === 'repeat' ? 4 : 1)
    const b = edit(base, 8)
    const sibling = process(b)
    assert.notEqual(sibling.lineage, original.lineage)
    assert.deepEqual(sibling.data, processRaster(b, steps, { edge }).data)
    const invalid = editRaster(b, { x: 0, y: 0, width: 1, height: 1 }, () => NaN)
    assert.throws(() => process(invalid))
    assert.equal(process(b), sibling)
    const c = editRaster(b, { x: 15, y: 10, width: 1, height: 1 }, (v) => v + 1)
    const child = process(c)
    assert.deepEqual(changedRegion(child, sibling), { x: 10, y: 5, width: 11, height: 11 })
    assert.deepEqual(child.data, processRaster(c, steps, { edge }).data)
  }
  const connected = createRasterProcessor([{ kind: 'components', threshold: 0.5 }])
  assert.notEqual(connected(base).lineage, connected(edit(base, 1)).lineage)
})

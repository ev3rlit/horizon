import assert from 'node:assert/strict'
import { test } from 'node:test'
import { convert, kelvin, measureResult } from '../../engine/src/units/index'
import { library } from '../src/engine'
import {
  changedRegion,
  planReuse,
  propagate,
  createRaster,
  declareField,
  defineFieldOperator,
  editRaster,
  environmentSlots,
  evaluateField,
  fieldHost,
  fieldSlot,
  fields,
  gridOf,
  hostField,
  mapRasters,
  packRasters,
  rasterFeature,
  rasterizeField,
  resampleRaster,
  sampleRaster,
  sourceField,
  type FieldLike,
  type FieldSampler,
  type Raster,
  type SpatialField,
} from '../src/features'
import { sceneHost, type HostContext, type HostModule } from '../src/host'
import {
  define,
  expandSource,
  sourceFeature,
  f32,
  feature,
  input,
  parameter,
  parseDocument,
  pass,
  serializeDocument,
  type Document,
} from '../src/index'
import { color, documentOf, fault, write } from './graph-fixtures'
import { run, setup } from './host-kit'

/** Spreads places over a wide area without any pattern of a lattice. */
const places = (count: number) =>
  Array.from({ length: count }, (_, i) => {
    const [a, b, c] = [0.8191725134, 0.6710436067, 0.5497004779].map((step) => ((i + 1) * step) % 1)
    return [(a - 0.5) * 5000, (b - 0.5) * 300, (c - 0.5) * 5000] as const
  })
const measure = (field: FieldLike, count = 60_000) => {
  const at = evaluateField(field)
  const values = places(count).map((place) => at(...place) as number)
  const mean = values.reduce((sum, value) => sum + value, 0) / count
  const deviation = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / count)
  return { mean, deviation, least: Math.min(...values), most: Math.max(...values) }
}
const near = (value: number, wanted: number, gap: number, what = '') =>
  assert.ok(Math.abs(value - wanted) <= gap, `${what} ${value} instead of ${wanted}`)

// ---------------------------------------------------------------- values

test('Noise keeps its statistics', () => {
  for (const basis of ['gradient', 'value'] as const)
    for (const space of ['ground', 'volume'] as const) {
      const { mean, deviation } = measure(fields.noise({ size: 13, basis, space }))
      near(mean, 0, 0.01, `mean of ${basis} ${space}`)
      near(deviation, 1 / 3, 0.006, `deviation of ${basis} ${space}`)
    }
  const cells = fields.cells({ size: 13 })
  near(measure(cells.distance).mean, 0.4291, 0.006, 'distance')
  near(measure(cells.edge).mean, 0.1349, 0.004, 'edge')
  near(measure(cells.random).mean, 0.5, 0.01, 'random')
  // The number of octaves does not change how strong a sum is.
  for (const octaves of [1, 3, 7])
    near(measure(fields.fbm({ size: 90, octaves })).deviation, 1 / 3, 0.02, `${octaves} octaves`)
})
test('Detail that is finer than a sample fades to the mean', () => {
  const at = evaluateField(fields.fbm({ size: 8, octaves: 4 }))
  const spread = (width: number) =>
    Math.max(...places(2000).map(([x, y, z]) => Math.abs(at(x, y, z, width) as number)))
  assert.ok(spread(0) > 0.7)
  assert.ok(spread(4) < spread(0) * 0.9)
  assert.equal(spread(100), 0)
})
test('Seeds, sizes and places give other values, and equal ones the same', () => {
  const make = (seed: number) => evaluateField(fields.noise({ size: 5, seed }))
  assert.equal(make(3)(17.3, 0, -8.1), make(3)(17.3, 0, -8.1))
  assert.notEqual(make(3)(17.3, 0, -8.1), make(4)(17.3, 0, -8.1))
})
test('Fields combine into fields, component by component', () => {
  const at = (field: FieldLike) => evaluateField(field)(3, 5, -4)
  const { coordinate } = fields
  assert.equal(at(fields.add(coordinate('x'), coordinate('z'), 10)), 9)
  assert.deepEqual(at(fields.multiply(fields.join(coordinate('x'), coordinate('z')), 2)), [6, -8])
  assert.equal(at(fields.distance(0, 0)), 5)
  assert.equal(at(fields.altitude()), 5)
  assert.equal(at(fields.remap(coordinate('x'), [2, 4], [10, 20])), 15)
  assert.equal(at(fields.smooth(coordinate('x'), 4, 2)), 0.5)
  near(
    at(
      fields.curve(coordinate('x'), [
        [0, 0],
        [2, 10],
        [4, 0],
      ]),
    ) as number,
    5,
    1e-9,
  )
  // A shifted field is asked at another place, and everything below it as well.
  assert.equal(at(fields.shift(fields.distance(0, 0), [-3, 4])), 0)
  const slope = fields.gradient(fields.multiply(coordinate('x'), 0.25) as SpatialField<1>, 0.5)
  near((at(slope) as readonly number[])[0], 0.25, 1e-9)
  const { side, along } = fields.path([
    [0, 0],
    [10, 0],
    [10, 10],
  ])
  near(at(side) as number, 4, 1e-9)
  near(at(along) as number, 3, 1e-9)
})
test('Weights of layers add up to one', () => {
  const at = evaluateField(
    fields.weights(
      fields.absolute(fields.noise({ size: 9 })),
      fields.absolute(fields.noise({ size: 9, seed: 1 })),
      fields.constant(0.3) as SpatialField<1>,
    ),
  )
  for (const place of places(500)) {
    const values = at(...place) as readonly number[]
    near(
      values.reduce((sum, value) => sum + value, 0),
      1,
      1e-9,
    )
    assert.ok(values.every((value) => value >= 0))
  }
})
test('Curl has no sources', () => {
  const potential = fields.join(
    fields.noise({ size: 20, space: 'volume' }),
    fields.noise({ size: 20, space: 'volume', seed: 1 }),
    fields.noise({ size: 20, space: 'volume', seed: 2 }),
  ) as SpatialField<3>
  const step = 0.5
  const at = evaluateField(fields.curl(potential, step))
  for (const [x, y, z] of places(200)) {
    const ends = [
      [at(x + step, y, z), at(x - step, y, z)],
      [at(x, y + step, z), at(x, y - step, z)],
      [at(x, y, z + step), at(x, y, z - step)],
    ] as readonly (readonly (readonly number[])[])[]
    const flow = ends.reduce((sum, [a, b], axis) => sum + (a[axis] - b[axis]) / (2 * step), 0)
    near(flow, 0, 1e-6)
  }
})
test('A field that makes no sense is refused where it is written', () => {
  fault(() => fields.noise({ size: -1 }), 'field')
  fault(() => fields.noise({ size: 4, seed: 0.5 }), 'field')
  fault(() => fields.smooth(fields.altitude(), 2, 2), 'field')
  fault(
    () =>
      fields.curve(fields.altitude(), [
        [1, 0],
        [0, 1],
      ]),
    'field',
  )
  fault(
    () => fields.add(fields.join(1, 2) as SpatialField, fields.join(1, 2, 3) as SpatialField),
    'field',
  )
  fault(
    () => defineFieldOperator({ id: 'add', print: () => '', run: () => () => 0 } as never),
    'duplicate',
  )
})

// ---------------------------------------------------------------- rasters

const grid = gridOf({ size: [64, 32], spacing: 2 })
const waves = () => rasterizeField(fields.add(fields.multiply(fields.noise({ size: 20 }), 5), 100), grid)

test('A raster holds the field at its samples, and a cubic curve goes through them', () => {
  const at = evaluateField(fields.noise({ size: 20 }))
  const raster = rasterizeField(fields.noise({ size: 20 }), grid)
  assert.deepEqual([raster.columns, raster.rows, ...raster.origin], [33, 17, -32, -16])
  for (const filter of ['nearest', 'linear', 'cubic'] as const)
    near(sampleRaster(raster, -10, 4, { filter }), at(-10, 0, 4, 2) as number, 1e-6, filter)
  const ramp = rasterizeField(fields.coordinate('x'), grid)
  near(sampleRaster(ramp, 3.7, 1.1, { filter: 'cubic' }), 3.7, 1e-5)
  near(sampleRaster(ramp, 3.7, 1.1, { filter: 'linear' }), 3.7, 1e-5)
  // The border goes on.
  near(sampleRaster(ramp, 500, 0), 32, 1e-5)
})
test('An edit makes a new raster that knows what is different', () => {
  const first = waves()
  const kept = first.data.slice()
  const second = editRaster(first, { x: 3, y: 4, width: 2, height: 3 }, (value) => value + 1)
  const third = editRaster(second, { x: 10, y: 2, width: 1, height: 1 }, () => 0)
  assert.deepEqual(first.data, kept)
  assert.equal(changedRegion(first, first), null)
  assert.deepEqual(changedRegion(second, first), { x: 3, y: 4, width: 2, height: 3 })
  assert.deepEqual(changedRegion(third, first), { x: 3, y: 2, width: 8, height: 5 })
  // Everything differs from a stranger, and from a later version.
  const all = { x: 0, y: 0, width: 33, height: 17 }
  assert.deepEqual(changedRegion(third, null), all)
  assert.deepEqual(changedRegion(third, waves()), all)
  assert.deepEqual(changedRegion(first, third), all)
})
test('A finer raster keeps the samples of the coarse one, and a coarser one the mean', () => {
  const raster = waves()
  const finer = resampleRaster(raster, gridOf({ size: [64, 32], spacing: 0.5 }))
  near(finer.data[4 * 129 * 4 + 5 * 4], raster.data[4 * 33 + 5], 1e-4)
  const mean = (item: Raster) => item.data.reduce((sum, value) => sum + value, 0) / item.data.length
  near(mean(resampleRaster(raster, gridOf({ size: [64, 32], spacing: 8 }))), mean(raster), 0.6)
})
test('Rasters combine sample by sample and pack into channels', () => {
  const raster = waves()
  const sum = mapRasters([raster, raster], ([a, b]) => a + b)
  assert.equal(sum.data[7], raster.data[7] * 2)
  const packed = packRasters([raster, sum])
  assert.deepEqual([packed.channels, packed.data[14], packed.data[15]], [2, raster.data[7], sum.data[7]])
  fault(() => createRaster(grid, new Float32Array(5)), 'raster')
})

// ---------------------------------------------------------------- declarations

test('Text is a parameter that a document keeps', () => {
  const noted = define(
    'noted',
    feature(
      'noted',
      {
        category: 'test',
        description: 'Has a note.',
        parameters: { note: parameter.text('ab "c"', 'A note.') },
      },
      color('seen'),
      pass.image('seen', {
        writes: [write('seen', { as: 'o' })],
        effect: true,
        program: 'fn kernel(id: vec3u) -> Out { return Out(vec4f(1.0)); }',
      }),
    ),
  )
  const back = parseDocument(serializeDocument(noted))
  const found = back.features.flatMap(({ parameters }) => Object.values(parameters))
  assert.deepEqual(
    found.map(({ type, value }) => [type, value]).filter(([type]) => type === 'text'),
    [['text', 'ab "c"']],
  )
  const wrong = JSON.parse(serializeDocument(noted).replace('"ab \\"c\\""', '5')) as Document
  assert.throws(() => parseDocument(wrong), /must be text/)
})
test('A declared field survives as text and stays the same', () => {
  const made = declareField(
    'environment.moisture',
    fields.clamp(fields.add(0.5, fields.fbm({ size: 60 }))),
    { range: [0, 1] },
  )
  assert.deepEqual(parseDocument(serializeDocument(made)), parseDocument(made))
})

/** Asks for fields on the host while a view is drawn. */
async function ask(
  ids: readonly string[],
  parts: readonly Document[],
  more: readonly HostModule[] = [],
) {
  let answers: Record<string, FieldSampler | null> = {}
  let context: HostContext | null = null
  const probe: HostModule = {
    id: 'probe',
    inputs: {
      'probe.on': (from) => {
        context = from
        answers = Object.fromEntries(ids.map((id) => [id, hostField(from, id)]))
        return 1
      },
    },
  }
  const look = documentOf(
    color('seen'),
    pass.image('look', {
      writes: [write('seen', { as: 'o' })],
      uniforms: { on: f32(input('probe.on')) },
      effect: true,
      program: 'fn kernel(id: vec3u) -> Out { return Out(vec4f(u.on)); }',
    }),
  )
  const { view } = setup({ modules: [sceneHost(), probe, ...more] })
  const main = await view({ document: define('asked', environmentSlots(), ...parts, look) })
  return {
    ask(frame = 0) {
      run(main, 1, frame)
      assert.ok(context)
      return answers
    },
  }
}
test('The host evaluates the field that fills a slot, and its fallback without one', async () => {
  const heat = fields.add(280, fields.multiply(fields.altitude(), -0.0065))
  let raster = rasterizeField(fields.coordinate('x'), grid)
  const probe = await ask(
    ['environment.temperature', 'environment.moisture', 'own', 'open', 'missing'],
    [
      declareField('environment.temperature', heat, { unit: 'K', range: [200, 281] }),
      rasterFeature('ramp', { size: [33, 17] }),
      declareField('own', fields.add(fields.raster('ramp'), fields.slot('open')), {
        slot: true,
        range: [-100, 100],
      }),
      define(
        'open',
        feature('open', { category: 'test', description: '' }, fieldSlot('open', { fallback: 0.25 })),
      ),
    ],
    [fieldHost({ rasters: { ramp: () => raster } })],
  )
  const first = probe.ask()
  const temperature = first['environment.temperature']!
  assert.deepEqual([temperature.unit, temperature.width], ['K', 1])
  near(temperature.at(0, 1000, 0) as number, 273.5, 1e-3)
  // Values stay in the declared range, as in shaders.
  assert.equal(temperature.at(0, -5000, 0), 281)
  assert.equal(first.open!.at(0, 0, 0), 0.25)
  near(first.own!.at(6.5, 0, 0) as number, 6.75, 1e-5)
  assert.equal(typeof first['environment.moisture']!.at(0, 0, 0), 'number')
  assert.equal(first.missing, null)

  const again = probe.ask()
  assert.equal(again.own!.version, first.own!.version)
  raster = editRaster(raster, { x: 0, y: 0, width: 33, height: 17 }, (value) => value + 1)
  const edited = probe.ask()
  near(edited.own!.at(6.5, 0, 0) as number, 7.75, 1e-5)
  assert.notEqual(edited.own!.version, first.own!.version)
  assert.equal(edited['environment.temperature']!.version, temperature.version)
})

const fieldCalls = library({ 'field@1': sourceField, 'environment@1': sourceFeature(environmentSlots) })
const authored = (...compose: unknown[]) =>
  expandSource(
    JSON.stringify({
      kind: 'rendering.source',
      version: 1,
      id: 'fields',
      program: { version: 1, compose },
    }),
    fieldCalls,
  )
const fieldCall = (
  id: string,
  field: FieldLike,
  contract: Parameters<typeof sourceField>[0]['contract'] = { slot: true, range: [0, 1] },
) => fieldCalls.use('field@1', { operatorVersion: 1, id, field, contract })

test('Editing a procedural source regenerates the host program and the shader together', async () => {
  for (const value of [0.2, 0.8]) {
    const result = authored(
      fieldCall('mud', fields.constant(value)),
      fieldCall('wet', fields.slot('mud')),
    )
    assert.ok(result.ok)
    const document = parseDocument(serializeDocument(result.value.document))
    const mud = document.features.find((f) => f.id === 'field.mud')!
    const module = mud.implementations[0].modules![0]
    assert.ok(!mud.parameters.declaration)
    assert.deepEqual(module.field?.program.steps[0].values, [value])
    assert.ok(module.code.includes(String(value)), module.code)
    const probe = await ask(['wet', 'mud'], [document])
    for (const item of Object.values(probe.ask())) assert.equal(item!.at(1e7, 0, -1e7), value)
  }
})

test('Temperature source requires the slot unit and an explicit conversion', async () => {
  const env = fieldCalls.use('environment@1', {})
  const id = 'environment.temperature'
  const wrong = authored(env, fieldCall(id, 280, { unit: 'K', range: [200, 300] }))
  assert.equal(wrong.ok, false)
  assert.equal(wrong.error.code, 'unit.mismatch')
  assert.deepEqual(wrong.error.path, ['program', 'compose', 1, 'options'])
  assert.deepEqual(wrong.error.cause?.path, ['slots', id, 'unit'])
  const converted = measureResult(convert(kelvin(280), 'degC'))
  assert.ok(converted.ok)
  const good = authored(
    env,
    fieldCall(id, converted.value.value, { unit: converted.value.unit, range: [-40, 50] }),
  )
  assert.ok(good.ok)
  const document = define(
    'converted',
    ...good.value.document.features.filter((f) => f.id !== 'environment.slots'),
  )
  const probe = await ask([id], [document])
  near(probe.ask()[id]!.at(0, 0, 0) as number, 6.85, 1e-12)
  assert.equal(authored(env, fieldCall('environment.moisture', 0.8, { range: [0, 2] })).ok, false)
})

test('An edited field rejects forged operators, arguments, lattices, locations and cycles before sampling', () => {
  const tree = fields.add(1, fields.noise({ size: 10, seed: 7 }))
  for (const invalid of [
    { ...tree, op: 'unknown' },
    { ...tree, width: 2 },
    { ...tree, space: 'volume' },
    { ...tree, args: [] },
    { ...tree.args[1], values: {} },
    { ...tree, values: 4 },
  ]) {
    const result = authored({
      use: 'field@1',
      options: {
        id: 'mud',
        operatorVersion: 1,
        field: invalid,
        contract: { slot: true, range: [0, 1] },
      },
    })
    assert.equal(result.ok, false)
    assert.deepEqual(result.error.path.slice(0, 4), ['program', 'compose', 0, 'options'])
  }
  const call = fieldCall('mud', 1)
  assert.equal(authored({ ...call, options: { ...call.options, operatorVersion: 2 } }).ok, false)
  assert.equal(
    authored(fieldCall('mud', fields.altitude(), { space: 'world-xz', slot: true, range: [0, 1] })).ok,
    false,
  )
  const loop = authored(fieldCall('a', fields.slot('b')), fieldCall('b', fields.slot('a')))
  assert.equal(loop.ok, false)
  assert.equal(loop.error.code, 'render.fieldCycle')
})

test('Seeded authored fields preserve precision, input revisions and clamping at large coordinates', async () => {
  let tide = 0.2
  const noise = fields.noise({ size: 87, turn: 2, seed: 7 })
  const wave = fields.add(noise, fields.input('sea.tide'), fields.time())
  const result = authored(fieldCall('wave', wave))
  assert.ok(result.ok)
  const probe = await ask(
    ['wave'],
    [result.value.document],
    [{ id: 'sea', inputs: { 'sea.tide': () => tide } }],
  )
  const [x, z] = [1e8 + 3, -1e8 + 2]
  const base = evaluateField(noise)(x, 0, z) as number
  const before = probe.ask().wave!
  const clock = before.at(x, 0, z) as number
  near(clock, Math.min(1, Math.max(0, base + tide)), 1e-12)
  const timed = probe.ask(15).wave!
  near(timed.at(x, 0, z) as number, Math.min(1, Math.max(0, base + tide + 0.25)), 1e-12)
  assert.notEqual(timed.version, before.version)
  tide = 10
  const after = probe.ask().wave!
  assert.notEqual(before.version, after.version)
  assert.equal(after.at(x, 0, z), 1)
  assert.equal(before.at(x, 0, z), clock)
})

test('disjoint dirty footprints, forked revisions and periodic borders', () => {
  const base = waves()
  const pixel = { x: 0, y: 0, width: 1, height: 1 }
  const a = editRaster(base, pixel, () => 7)
  const b = editRaster(a, { ...pixel, x: 10, y: 9 }, () => 8)
  const fork = editRaster(base, { ...pixel, x: 1 }, () => 9)
  const count = (rs: readonly { width: number; height: number }[]) =>
    rs.reduce((s, r) => s + r.width * r.height, 0)
  const all = base.columns * base.rows
  assert.equal(count(planReuse(b, base).missing), 2)
  assert.equal(count(planReuse(b, base).fresh), all - 2)
  assert.equal(count(planReuse(a, fork).missing), all)
  assert.equal(count(planReuse(b, fork).missing), all)
  assert.equal(count(planReuse(a, base, [{ halo: 1, border: 'repeat' }]).missing), 9)
  assert.equal(count(planReuse(a, base, [{ halo: 1, border: 'clamp' }]).missing), 4)
  assert.equal(
    count(
      propagate(
        base,
        [pixel, pixel],
        [
          { halo: 1, border: 'repeat' },
          { halo: 1, border: 'repeat' },
        ],
      ),
    ),
    25,
  )
  assert.equal(count(planReuse(b, a, ['unknown']).missing), all)
  assert.equal(count(planReuse(b, a, [], pixel).missing), 0)
})

// TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx --test docs/features/procedural-material/verification/analysis.probe.mts
// Source declarations and recorded submissions only. No device runs a shader here.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { compileSource, expandSource } from '@everlight/rendering'
import { declareField, evaluateField, fields, surfaces } from '@everlight/rendering/features'
import { createRecordingDevice } from '@everlight/rendering/device'
import { createRenderer, planeMesh, sceneHost, textureMips } from '@everlight/rendering/host'
import {
  color,
  defineMaterial,
  field,
  layer,
  point,
  surface,
  texture,
  type Node,
  type Surface,
} from '@everlight/rendering/material'
import {
  convert,
  measureResult,
  quantity,
  unitSchema,
} from '../../../../packages/engine/src/units/index.ts'
import { defineFeature, library } from '../../../../packages/engine/src/composition/index.ts'
import { compileContexts, read, set } from '../../../../packages/engine/src/context/index.ts'
import { field as volume } from '../../../../packages/engine/src/field/index.ts'
import { EngineFault } from '../../../../packages/engine/src/result.ts'
import * as operation from '../../../../packages/engine/src/operation/index.ts'
import { concrete } from '../../../../examples/rendering/materials/concrete.ts'
import { studio } from '../../../../examples/rendering/materials/studio.ts'
import close from '../../../../examples/rendering/materials/close.scene.ts'

const compile = (s: Surface) => defineMaterial('concrete', s)
const code = (s: Surface) => compile(s).modules[0].code
const bytes = (s: unknown) => Buffer.byteLength(JSON.stringify(s))
const a = concrete({ seed: 7 })
// Illustrative controls only. These are not fitted to the reference.
function study(seed: number, gain: number, top: number) {
  const base = concrete({ seed })
  const b = surface.with(base, {
    color: color.scale(surface.color(base), gain),
    roughness: field.curve(surface.roughness(base), [
      [0, 0],
      [0.88, 0.78431],
      [1, 1],
    ]),
  })
  const l = surface.layers(
    b,
    layer(concrete({ seed: top }), field.smooth(surface.relief(surface.below()), 0.45, 0.15)),
  )
  return { b, l, wet: surface.wet(l, field.input('weather.rain')) }
}
const { b, l, wet } = study(7, 0.9, 27)
const seed = z.int().min(0).max(999_986)
const options = z.strictObject({ seed, gain: z.number().min(0).max(1), top: seed })
const recipes = library({ 'wall@1': defineFeature(options, (data) => data) })
const recipe = { version: 1, compose: [recipes.use('wall@1', { seed: 7, gain: 0.9, top: 27 })] }
function expandWall() {
  const [args] = recipes.expand(JSON.parse(JSON.stringify(recipe)))
  return study(args.seed, args.gain, args.top).wet
}

// Register the existing scene and material separately. Expand to Material inside the trusted call.
const calls = library({
  'room@1': defineFeature(z.strictObject({}), () => studio('room')),
  'wall@1': defineFeature(options, ({ seed, gain, top }) => compile(study(seed, gain, top).wet)),
})
const authored = (gain: number) =>
  JSON.stringify({
    kind: 'rendering.source',
    version: 1,
    id: 'study',
    program: {
      version: 1,
      compose: [calls.use('room@1', {}), calls.use('wall@1', { seed: 7, gain, top: 27 })],
    },
  })

test('rendering.source keeps the recipe and its site outside the material module', () => {
  const saved = expandSource(authored(0.9), calls)
  if (!saved.ok) throw new EngineFault(saved.error)
  const { document, origins } = saved.value
  assert.deepEqual(document.materials[0], compile(wet))
  assert.deepEqual(
    origins.find((o) => o.id === 'concrete'),
    {
      id: 'concrete',
      use: 'wall@1',
      path: ['program', 'compose', 1, 'options'],
    },
  )
  const edit = expandSource(authored(0.7), calls)
  if (!edit.ok) throw new EngineFault(edit.error)
  assert.notEqual(edit.value.document.materials[0].surface, document.materials[0].surface)
  const invalid = expandSource(authored(1.2), calls)
  assert.ok(!invalid.ok)
  assert.deepEqual(invalid.error.path, ['program', 'compose', 1, 'options', 'gain'])
  console.log('rendering.source excluding library', Buffer.byteLength(authored(0.9)))
})

test('trusted expansion: simple surfaces fit, nested covers hit the tree limit, shallow options replay', () => {
  const direct = (s: Surface) =>
    library({ 'wall@1': defineFeature(options, () => s) }).expandResult(recipe)
  const plain = direct(a)
  assert.ok(plain.ok)
  assert.deepEqual(compile(plain.value[0]), compile(a))
  const nested = direct(wet)
  assert.ok(!nested.ok)
  assert.equal(nested.error.code, 'feature.expand')
  assert.equal(nested.error.cause?.code, 'declaration.limit')
  assert.deepEqual(
    recipes.search('gain').map((x) => x.use),
    ['wall@1'],
  )
  assert.deepEqual(compile(expandWall()), compile(wet))
  const invalid = recipes.expandResult({
    version: 1,
    compose: [recipes.use('wall@1', { seed: 7, gain: 1.2, top: 27 })],
  })
  assert.ok(!invalid.ok)
  assert.deepEqual(invalid.error.path, ['compose', 0, 'options', 'gain'])
  console.log('recipe excluding library', bytes(recipe))
})

test('spatial field uses a shared program after JSON, CPU sphere distance keeps sign', () => {
  const x = fields.coordinate('x')
  const sum = fields.add(x, x)
  const source = JSON.parse(JSON.stringify(sum))
  const doc = declareField('wall.level', source, { slot: true, range: [-1, 1], unit: 'm' })
  const steps = doc.features.flatMap((f) =>
    f.implementations.flatMap((i) => (i.modules ?? []).flatMap((m) => m.field?.program.steps ?? [])),
  )
  assert.deepEqual(
    steps.map((s) => s.op),
    ['coordinate', 'add'],
  )
  assert.deepEqual(steps[1].args, [0, 0])
  assert.equal(evaluateField(source)(0.25, 0, 0, 0), 0.5)
  assert.deepEqual(
    [0, 1, 2].map((x) => volume.signedDistance([x, 0, 0], [0, 0, 0], 1)),
    [-1, 0, 1],
  )
})

// Count shared nodes by object identity. A reference table is a size control, not a file format.
function references(root: Node) {
  const ids = new Map<Node, number>()
  const items: (Omit<Node, 'args'> & { args: number[] })[] = []
  function index(node: Node): number {
    const seen = ids.get(node)
    if (seen !== undefined) return seen
    const args = node.args.map(index)
    const id = items.push({ ...node, args }) - 1
    ids.set(node, id)
    return id
  }
  return { root: index(root), items }
}
function roundTrip(root: Surface) {
  const table: ReturnType<typeof references> = JSON.parse(JSON.stringify(references(root)))
  const nodes: Node[] = []
  for (const item of table.items) {
    assert.ok(item.args.every((i) => i < nodes.length))
    nodes.push({ ...item, args: item.args.map((i) => nodes[i]) })
  }
  return nodes[table.root] as Surface
}

test('shared declaration, JSON tree and emitted material have distinct sizes', () => {
  for (const [name, graph] of Object.entries({ a, b, l, wet })) {
    const table = references(graph)
    const restored: Surface = JSON.parse(JSON.stringify(graph))
    assert.deepEqual(compile(roundTrip(graph)), compile(graph))
    if (graph !== wet) assert.deepEqual(compile(restored), compile(graph))
    assert.ok(Object.isFrozen(graph) && Object.isFrozen(graph.args))
    assert.ok(references(restored).items.length > table.items.length)
    assert.ok(bytes(table) < bytes(graph))
    console.log(name, {
      nodes: table.items.length,
      table: bytes(table),
      nested: bytes(graph),
      material: bytes(compile(graph)),
    })
  }
  assert.ok(bytes(a) < 100 * 1024 && bytes(b) > 100 * 1024)
})

test('current counterexample · tree JSON duplicates the cover read by default porosity', () => {
  const tree = (s: Surface): Surface => JSON.parse(JSON.stringify(s))
  const stats = (s: Surface) => {
    const text = code(s)
    return [
      text.split('matter_cover(').length - 1,
      text.split('noise_fractal(').length - 1,
      Buffer.byteLength(text),
    ]
  }
  const restored = tree(wet)
  assert.deepEqual(stats(wet).slice(0, 2), [1, 12])
  assert.deepEqual(stats(restored).slice(0, 2), [2, 18])
  assert.notEqual(compile(restored).surface, compile(wet).surface)
  assert.deepEqual(compile(structuredClone(wet)), compile(wet))
  assert.deepEqual(compile(roundTrip(wet)), compile(wet))
  // A fixed porosity removes the second read and changes material semantics.
  const fixed = surface.wet(l, field.input('weather.rain'), { porosity: 0.5 })
  assert.deepEqual(compile(tree(fixed)), compile(fixed))
  console.log('wet / JSON / references', stats(wet), stats(restored), stats(roundTrip(wet)))
})

test('repainting shares concrete, a second seed adds structure, rain stays a host input', () => {
  const counts = [a, b, l, wet].map((s) => code(s).split('noise_fractal(').length - 1)
  assert.deepEqual(counts, [6, 6, 12, 12])
  const base = code(a).split('  return matter_finish')[0]
  assert.ok(code(b).startsWith(base))
  assert.match(code(b), /matter_paint[^]*matter_polish/)
  assert.match(code(l), /matter_relief[^]*if \([^]*matter_cover/)
  assert.match(code(wet), /matter_cover[^]*matter_wet/)
  assert.equal(compile(wet).modules[0].field, undefined)
  assert.equal(Object.keys(compile(wet).modules[0].uniforms!).length, 1)
  assert.throws(() => compile(surface.below()), /below/)
  assert.throws(
    () =>
      field.curve(surface.roughness(a), [
        [0.88, 0.7],
        [0.88, 0.8],
      ]),
    /rising x/,
  )
})

test('a seed accepted by an individual generator can overflow the concrete recipe', () => {
  const same = concrete({ seed: 7, at: point.world() })
  assert.deepEqual(compile(a), compile(same))
  assert.notEqual(compile(a).surface, compile(concrete({ seed: 8 })).surface)
  assert.notEqual(compile(a).surface, compile(concrete({ seed: 7, at: point.object() })).surface)
  assert.notEqual(point.object().code, point.object({ shared: true }).code)
  field.fbm({ size: 0.5, seed: 1_000_000 })
  concrete({ seed: 999_986 })
  assert.throws(() => concrete({ seed: 999_987 }), /seed/)
})

test('units can normalize a depth before construction, raw numbers lose their unit', () => {
  const depth = measureResult(convert(quantity('cm', 0.6), 'm'))
  assert.ok(depth.ok)
  assert.equal(depth.value.value, 0.006)
  assert.equal(unitSchema.safeParse('mm').success, false)
  const of = (d: number) => code(surface.of({ relief: field.coordinate('x'), depth: d }))
  assert.equal(of(depth.value.value), of(0.006))
  assert.notEqual(of(6), of(0.006))
  assert.throws(() => of(-1), /depth/)
})

test('height samples, texture derivatives and normal maps emit distinct operations', () => {
  const relief = (h: ReturnType<typeof field.constant>) => code(surface.of({ relief: h, depth: 0.006 }))
  assert.match(relief(field.slot('wall.level')), /field_constant\(wall_level\(input.position\)\)/)
  assert.match(relief(texture.channel('height', 'r')), /field_constant\(taps_data/)
  assert.match(relief(texture.height()), /taps_field/)
  const standard = code(surface.standard({ depth: 0.006 }))
  assert.match(standard, /taps_slope/)
  assert.doesNotMatch(standard, /taps_field/)
  const mip = (encoding: 'color' | 'data') =>
    textureMips(
      {
        id: 'contrast',
        width: 2,
        height: 1,
        encoding,
        pixels: Uint8Array.of(0, 0, 0, 255, 255, 255, 255, 255),
      },
      2,
      1,
    )[1].pixels[0]
  assert.deepEqual([mip('color'), mip('data')], [188, 128])
})

test('previous MapSynth pairs isolate tone from slope and Y reversal from scalar scores', () => {
  const rows = new Map(
    readFileSync(new URL('./result.csv', import.meta.url), 'utf8')
      .trim()
      .split(/\r?\n/)
      .slice(1)
      .map((line) => {
        const [name, ...values] = line.split(',')
        return [name, values.map(Number)] as const
      }),
  )
  for (const seed of [7, 8, 9, 10, 11]) {
    const raw = rows.get('raw-' + seed)!
    const tone = rows.get('tone-' + seed)!
    assert.ok(tone[2] < raw[2] && tone[0] < raw[0])
    assert.equal(tone[1], raw[1])
    assert.equal(tone[3], raw[3])
    assert.equal(tone[5], 0)
  }
  assert.ok(rows.get('reference')![5] > 0)
  assert.deepEqual(rows.get('reference-flipped-y'), rows.get('reference'))
})

const world = {
  ...close.world,
  meshes: [planeMesh('sample', { width: 1.15, depth: 1.15 })],
  surfaces: [{ id: 'concrete', program: 'concrete' }],
  instances: [{ id: 'wall', mesh: 'sample', surface: 'concrete', position: [0, 0, 0] as const }],
}
for (const compute of [true, false]) {
  const language = compute ? 'wgsl' : 'glsl'
  test(language + ' · rain changes the recorded uniform without rebuilding the pipeline', async () => {
    const device = createRecordingDevice({ compute })
    const live = compileContexts({
      version: 1,
      inputs: [{ id: 'rain', type: 'number', min: 0, max: 1, default: 0 }],
      derived: [{ id: 'moisture', type: 'number', value: read('rain') }],
    }).create()
    const scope = live.open({ id: 'wall' })
    const moisture = () => z.number().min(0).max(1).parse(scope.read('moisture'))
    const renderer = createRenderer({
      device,
      modules: [sceneHost(), { id: 'weather', inputs: { 'weather.rain': moisture } }],
    })
    try {
      const built = compileSource(authored(0.9), calls, device.capabilities)
      if (!built.ok) throw new EngineFault(built.error)
      const { document } = built.value
      const material = document.materials[0]
      const [key] = Object.keys(material.modules[0].uniforms!)
      const view = await renderer.view({
        id: 'plane',
        document,
        world,
        camera: close.camera,
        size: [128, 128],
      })
      const plan = view.plan
      for (const [i, value] of [0, 0.5, 1].entries()) {
        const before = moisture()
        const pending = scope.preview([set('rain', value)])
        assert.equal(moisture(), before)
        pending.commit()
        device.clear()
        view.render({ time: i / 60, delta: 1 / 60 })
        const recorded = device.commands.flatMap((c) =>
          c.kind === 'raster'
            ? c.batches.flatMap((b) =>
                b.bindings.flatMap((x) => (x.kind === 'uniform' ? (x.values?.[key] ?? []) : [])),
              )
            : [],
        )
        assert.deepEqual([...new Set(recorded)], [value])
        assert.equal(view.plan, plan)
        assert.equal(
          device.commands.some((c) => c.kind === 'createPipeline'),
          false,
        )
      }
      assert.equal(view.inspect().execution.submitted, 3)
      assert.equal(scope.tryApply([set('rain', 1.2)]).ok, false)
      assert.equal(moisture(), 1)
    } finally {
      renderer.dispose()
      live.dispose()
      device.dispose()
    }
  })
  test(language + ' · a zero mask does not remove the host dependency of its top', async () => {
    const device = createRecordingDevice({ compute })
    const renderer = createRenderer({ device, modules: [sceneHost()] })
    try {
      const top = surface.of({ roughness: field.input('wall.absent') })
      const hidden = compile(surface.layers(a, layer(top, 0)))
      await assert.rejects(
        renderer.view({
          id: 'empty',
          document: studio('hidden', hidden),
          world,
          camera: close.camera,
          size: [128, 128],
        }),
        (error: unknown) =>
          error instanceof EngineFault &&
          error.data.code === 'render.missingInput' &&
          error.data.context.input === 'wall.absent',
      )
    } finally {
      renderer.dispose()
      device.dispose()
    }
  })
}

test('division at zero has different contracts in operations, spatial samples and emitted WGSL', () => {
  const run = (d: number) => {
    const plan = operation.compile(operation.math.divide(1, d))
    if (!plan.ok) throw new EngineFault(plan.error)
    return operation.execute(plan.value, {})
  }
  const zero = run(0)
  assert.ok(!zero.ok)
  assert.equal(zero.error.code, 'operation.failed')
  const near = run(1e-8)
  assert.ok(near.ok)
  assert.equal(near.value, 1e8)
  const sample = (d: number) => evaluateField(fields.divide(1, d))(0, 0, 0)
  assert.equal(sample(0), Infinity)
  assert.equal(sample(1e-8), 1e8)
  const source = surfaces()
    .implementations.flatMap((i) => i.modules ?? [])
    .find((m) => m.id === 'field.values')
  assert.ok(source)
  assert.match(code(surface.of({ roughness: field.divide(1, 0) })), /field_divide\(/)
  assert.match(source.code, /fn field_divide[^]*?max\(abs\(b.value\), 1e-6\)/)
})

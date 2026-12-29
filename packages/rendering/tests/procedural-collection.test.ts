import { test } from 'node:test'
import assert from 'node:assert/strict'
import wall from '../../../examples/rendering/materials/moss-wall.source.json'
import { functions, functionPalette, familySource } from '../../../examples/rendering/materials/recipes'
import { materialTool } from '../../../examples/rendering/materials/tool'
import {
  bakeMaterial,
  materialSource,
  createMaterialGraph,
  materialPrimitives,
  materialPalette,
  materialInputDefaults,
} from '../src/features/material'

const source = materialSource({ functions })
const grid = { width: 8, height: 8, extentM: [0.23, 0.23] as const, inputs: { 'weather.rain': 0.8 } }
const inputs = [
  { use: 'point@1', options: { as: 'p', space: 'object' } },
  { use: 'axis@1', options: { as: 'u', axis: 'x', scaleM: 0.25 } },
  { use: 'distance@1', options: { as: 'd', from: { ref: 'u' }, scaleM: 0.2 } },
  { use: 'pigment@1', options: { as: 'c', dark: [0, 0, 0], light: [1, 1, 1], mask: { ref: 'u' } } },
  { use: 'brick@1', options: { as: 's', seed: 7 } },
]
function read(use: string, replace: Record<string, unknown> = {}, port?: string) {
  const item = functionPalette[use]
  const args: Record<string, unknown> = structuredClone(item.defaults)
  for (const [key, input] of Object.entries(item.inputs)) {
    const v = args[key]
    if (v && typeof v === 'object' && 'ref' in v && v.ref === '')
      args[key] = {
        ref:
          input.kind === 'surface'
            ? 's'
            : input.kind === 'color'
              ? 'c'
              : input.kind === 'point'
                ? 'p'
                : input.unit === 'm'
                  ? 'd'
                  : 'u',
      }
  }
  const compose: unknown[] = [...inputs, { use, options: { as: 'result', ...args, ...replace } }]
  const first = port ?? Object.keys(functions[use].outputs)[0]
  const output = functions[use].outputs[first]
  let out: Record<string, string> = { ref: 'result', port: first }
  if (output.kind === 'field' && output.unit === 'm') {
    compose.push({ use: 'warp@1', options: { as: 'offset', at: { ref: 'p' }, offsetM: [out, 0, 0] } })
    out = { ref: 'offset' }
  }
  if (output.kind === 'point' || output.unit === 'm') {
    compose.push({ use: 'axis@1', options: { as: 'position', at: out, axis: 'x', scaleM: 1 } })
    out = { ref: 'position' }
  }
  if (output.kind !== 'surface') {
    compose.push({
      use: 'surface@1',
      options: {
        as: 'finish',
        color: output.kind === 'color' ? out : [0.5, 0.5, 0.5],
        roughness: output.kind === 'color' ? 0.5 : out,
      },
    })
    out = { ref: 'finish' }
  }
  const resolved = source.resolve({ id: 'coupon', body: { version: 1, compose }, out })
  if (!resolved.ok) throw Error(use + JSON.stringify(resolved.error))
  return resolved.value
}

test('Every registered tool has discoverable defaults and a composable, finite CPU output', () => {
  assert.deepEqual(Object.keys(functionPalette).sort(), Object.keys(functions).sort())
  assert.deepEqual(Object.keys(materialPalette).sort(), Object.keys(materialPrimitives).sort())
  const groups = new Set(Object.values(functionPalette).map((item) => item.category))
  for (const group of [
    '기초 표면',
    '미세 표면',
    '균열',
    '노화',
    '금속',
    '오염',
    '식생',
    '수분',
    '기후',
    '암석',
    '목재',
    '직물',
    '건축',
  ])
    assert.ok(groups.has(group), group)
  for (const use of Object.keys(functions)) {
    const plan = read(use)
    const { planes } = bakeMaterial(plan.surface, grid)
    assert.ok(
      planes.every((p) => p.every(Number.isFinite)),
      use,
    )
    assert.ok(functionPalette[use].description.length > 0, use)
  }
})
test('Effect amount zero is identity and masks can drive a second effect', () => {
  const brick = bakeMaterial(read('brick@1').surface, grid)
  for (const [use, f] of Object.entries(functions)) {
    if (!f.outputs.mask || f.outputs.value?.kind !== 'surface') continue
    assert.deepEqual(bakeMaterial(read(use, { amount: 0 }).surface, grid), brick, use)
    assert.ok(read(use, {}, 'mask').steps.length > 2)
  }
})
test('Legacy brick defaults, physical dimensions, joint coverage and independent cell random', () => {
  const tiles = (port: string, options: Record<string, unknown> = {}) =>
    bakeMaterial(read('brickPattern@1', options, port).surface, {
      ...grid,
      width: 44,
      height: 32,
    }).planes[1].filter((_, i) => i % 4 === 0)
  const brick = tiles('brick'),
    mortar = tiles('mortar')
  assert.ok(brick.some((x) => x < 0.2) && brick.some((x) => x > 0.8))
  for (let i = 0; i < brick.length; i++)
    assert.ok(Math.abs(brick[i] ** 0.25 + mortar[i] ** 0.25 - 1) < 1e-5)
  assert.notDeepEqual(tiles('brick', { widthM: 0.14 }), brick)
  assert.notDeepEqual(tiles('mortar', { mortarM: 0.021 }), mortar)
  assert.notDeepEqual(tiles('cellId', { seed: 110 }), tiles('cellId'))
  const before = familySource('brick')
  const graph = createMaterialGraph({ functions, palette: functionPalette, source: before })
  assert.equal(graph.read().valid, true)
  const old = source.resolve({
    id: 'brick',
    body: { version: 1, compose: [{ use: 'brick@1', options: { as: 'wall', seed: 7 } }] },
    out: { ref: 'wall' },
  })
  assert.ok(old.ok)
  assert.deepEqual(bakeMaterial(old.value.surface, grid), bakeMaterial(graph.read().plan!.surface, grid))
})
test('Aged wall survives a serialized editor round trip, a changed seed, undo, rain and the project host', async () => {
  const config = { functions, palette: functionPalette, source: wall, finish: 'wall' }
  const graph = createMaterialGraph(config)
  assert.equal(graph.read().valid, true)
  const round = createMaterialGraph({ ...config, source: JSON.stringify(graph.save()) })
  assert.equal(round.read().digest, graph.read().digest)
  const bake = (rain: number) =>
    bakeMaterial(round.read().plan!.surface, {
      ...grid,
      width: 32,
      height: 32,
      inputs: { 'weather.rain': rain },
    })
  const dry = bake(0)
  assert.notDeepEqual(bake(1).planes[1], dry.planes[1])
  const changed = round.apply({ op: 'set', as: 'growth', input: 'seed', value: 52 })
  assert.ok(changed.ok && changed.value.valid)
  assert.notDeepEqual(bake(0).planes[0], dry.planes[0])
  round.undo()
  assert.deepEqual(bake(0), dry)
  const result = await materialTool({
    action: 'bake',
    source: wall,
    finish: 'wall',
    call: [],
    resolution: 16,
  })
  assert.ok(result.ok)
  assert.equal(result.value.preview?.width, 16)
})

test('Declared weather and GAS inputs feed masks through saved declarations and replay without recompiling', async () => {
  const config = { functions, palette: functionPalette }
  for (const input of Object.keys(materialInputDefaults)) {
    const plan = read('input@1', { input })
    assert.deepEqual(plan.steps.at(-1)?.reads, [input])
    const tile = bakeMaterial(plan.surface, {
      ...grid,
      inputs: { ...materialInputDefaults, [input]: 0.5 },
    })
    assert.equal(tile.planes[1][0], 0.5 ** 4)
  }
  assert.throws(() => read('input@1', { input: 'other.signal' }))
  const graph = createMaterialGraph(config)
  const added = graph.apply([
    { op: 'add', as: 'base', use: 'brick@1' },
    { op: 'add', as: 'hp', use: 'input@1', options: { input: 'gas.health' } },
    { op: 'add', as: 'moss', use: 'moss@1', options: { from: { ref: 'base' }, mask: { ref: 'hp' } } },
    { op: 'output', as: 'moss', port: 'value' },
  ])
  assert.ok(added.ok && added.value.valid)
  const file = JSON.stringify(graph.save())
  const saved = createMaterialGraph({ ...config, source: file }).read()
  assert.equal(saved.digest, graph.read().digest)
  assert.deepEqual(saved.plan?.steps.at(-1)?.reads, ['gas.health'])
  assert.ok(saved.plan)
  const run = (value: number) =>
    bakeMaterial(saved.plan!.surface, {
      ...grid,
      width: 16,
      height: 16,
      inputs: { 'gas.health': value },
    })
  const visible = run(1)
  assert.notDeepEqual(visible.planes[0], run(0).planes[0])
  assert.deepEqual(run(1), visible)
  const request = {
    action: 'bake',
    source: file,
    finish: saved.finish,
    call: [],
    resolution: 16,
  } as const
  const full = await materialTool({ ...request, inputs: { 'gas.health': 1 } })
  const absent = await materialTool({ ...request, inputs: { 'gas.health': 0 } })
  if (!full.ok || !absent.ok) throw Error(JSON.stringify(!full.ok ? full : absent))
  assert.notDeepEqual(full.value.planes?.[0], absent.value.planes?.[0])
})

test('Extract wall moss with an exposed coverage control, then rebind it to rock and wood', () => {
  const config = { functions, palette: functionPalette }
  const original = createMaterialGraph({ ...config, source: wall, finish: 'wall' })
  const first = bakeMaterial(original.read().plan!.surface, grid)
  const result = original.apply({
    op: 'extract',
    as: 'myMoss',
    use: 'MyMoss@1',
    calls: ['growth'],
    inputs: { coverage: { call: 'growth', input: 'amount', min: 0, max: 1, unit: 'ratio' } },
  })
  assert.ok(result.ok && result.value.valid)
  assert.deepEqual(first, bakeMaterial(original.read().plan!.surface, grid))
  const [definition] = original.save().definitions
  const input = Object.keys(definition.inputs).find((key) => definition.inputs[key].kind === 'surface')!
  const mask = Object.keys(definition.inputs).find((key) => definition.inputs[key].kind === 'field')!
  const [port] = Object.keys(definition.outputs)
  for (const family of ['rock', 'wood'] as const) {
    const graph = createMaterialGraph({ ...config, source: familySource(family) })
    const sample = { ...grid, width: 24, height: 24 }
    const base = bakeMaterial(graph.read().plan!.surface, sample)
    const added = graph.apply([
      { op: 'define', definition },
      { op: 'add', as: 'mask', use: 'number@1', options: { value: 1 } },
      {
        op: 'add',
        as: 'vegetation',
        use: 'MyMoss@1',
        options: { coverage: 1, [input]: { ref: 'base' }, [mask]: { ref: 'mask' } },
      },
      { op: 'output', as: 'vegetation', port },
    ])
    assert.ok(added.ok && added.value.valid)
    const grown = bakeMaterial(graph.read().plan!.surface, sample)
    assert.notDeepEqual(grown.planes[0], base.planes[0])
    assert.ok(graph.apply({ op: 'set', as: 'vegetation', input: 'coverage', value: 0 }).ok)
    assert.deepEqual(bakeMaterial(graph.read().plan!.surface, sample), base)
    graph.undo()
    assert.ok(graph.apply({ op: 'inline', as: 'vegetation' }).ok)
    assert.deepEqual(bakeMaterial(graph.read().plan!.surface, sample), grown)
  }
})

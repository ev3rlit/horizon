import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import wall from '../../../docs/features/procedural-material/verification/wall.source.json'
import {
  functions,
  castWall,
  familySource,
  materialFamilies,
  peelWall,
} from '../../../examples/rendering/materials/recipes'
import { materialLibrary, materialTool } from '../../../examples/rendering/materials/tool'
import { studio } from '../../../examples/rendering/materials/studio'
import { defineCall, library } from '../src/engine'
import { compileSource, expandSource } from '../src/index'
import { createRecordingDevice } from '../src/backend'
import {
  bakeMaterial,
  materialSamples,
  materialTiles,
  materialMip,
  restoreMaterial,
  materialPassGroups,
  materialBake,
  materialSource,
  materialFunction,
  materialName,
  materialRef,
  defineMaterial,
  surface,
  field,
  layer,
  color,
  type MaterialPlan,
} from '../src/features/material'

const grid = { width: 16, height: 16, extentM: [1.15, 1.15] } as const
const fixture = () => JSON.parse(JSON.stringify(wall))
const options = () => fixture().program.compose[1].options
const read = (data: unknown) => {
  const v = materialSource({ functions }).resolve(data)
  if (!v.ok) throw Error(JSON.stringify(v.error))
  return v.value
}

test('W expands once, retains named origins and exactly matches the directly composed material', () => {
  const base = castWall(7)
  const paint = surface.with(base, {
    color: color.scale(surface.color(base), 0.9),
    roughness: field.curve(surface.roughness(base), [
      [0, 0],
      [0.88, 0.78431],
      [1, 1],
    ]),
  })
  const skin = surface.layers(
    paint,
    layer(castWall(27), field.smooth(surface.relief(surface.below()), 0.45, 0.15)),
  )
  const expected = defineMaterial('concrete', surface.wet(skin, field.input('weather.rain')))
  for (const compute of [true, false]) {
    const seen: MaterialPlan[] = []
    const built = compileSource(
      wall,
      materialLibrary((plan) => seen.push(plan)),
      createRecordingDevice({ compute }).capabilities,
    )
    if (!built.ok) throw Error(JSON.stringify(built.error))
    assert.deepEqual(built.value.document.materials, [expected])
    assert.equal(seen.length, 1)
    const plan = seen[0]
    assert.deepEqual(plan.steps.at(-1)?.reads, ['weather.rain'])
    assert.equal(plan.origins.length, 5)
    assert.ok(plan.steps.every((s, i) => s.args.every((j) => j < i) && s.op !== 'device'))
    assert.equal(expected.modules[0].code.match(/matter_cover\(/g)?.length, 1)
    assert.equal(expected.modules[0].code.match(/noise_fractal\(/g)?.length, 12)
  }
  const o = options(),
    calls = o.body.compose
  ;[calls[1], calls[0]] = [calls[0], calls[1]]
  assert.deepEqual(defineMaterial('concrete', read(o).surface), expected)
  o.out = { ref: 'base' }
  assert.equal(read(o).origins.find((x) => x.call[0] === 'rain')!.ports.value, null)
  assert.deepEqual(defineMaterial('concrete', read(o).surface), defineMaterial('concrete', base))
})
test('failed edits keep the old revision and report the inner path', async () => {
  const request = {
    source: wall,
    finish: 'concrete',
    call: ['paint'],
    field: 'gain',
    action: 'edit' as const,
  }
  const bad = await materialTool({ ...request, value: 1.2 })
  assert.ok(!bad.ok)
  assert.deepEqual(bad.error.path, [
    'program',
    'compose',
    1,
    'options',
    'body',
    'compose',
    2,
    'options',
    'gain',
  ])
  const good = await materialTool({ ...request, value: 0.7 })
  assert.ok(good.ok)
  assert.equal(
    (good.value.source as typeof wall).program.compose[1].options.body!.compose[2].options.gain,
    0.7,
  )
  assert.equal(wall.program.compose[1].options.body!.compose[2].options.gain, 0.9)
  assert.equal(
    (await materialTool({ ...request, value: 0.5, expectedDigest: good.value.digest })).ok,
    false,
  )
  for (const [i, k, v] of [
    [0, 'as', 'top'],
    [2, 'from', { ref: 'rain' }],
    [3, 'below', { ref: 'ghost' }],
    [4, 'input', 'untrusted'],
  ] as const) {
    const o = options()
    o.body.compose[i].options[k] = v
    assert.equal(materialSource({ functions }).resolve(o).ok, false)
  }
  const reg = materialSource({
    functions: {
      ...functions,
      'leak@1': materialFunction(
        z.strictObject({ as: materialName }),
        { value: { kind: 'surface' } },
        () => ({ value: surface.below() }),
      ),
    },
  })
  assert.equal(
    reg.resolve({
      id: 'x',
      body: { version: 1, compose: [{ use: 'leak@1', options: { as: 'a' } }] },
      out: { ref: 'a' },
    }).ok,
    false,
  )
})
test('typed fields retain units, nested outputs and an isolated local scope', () => {
  const numbers = materialFunction(
    z.strictObject({ as: materialName }),
    { height: { kind: 'field', unit: 'm' }, gain: { kind: 'field', unit: 'ratio' } },
    () => ({ height: field.constant(1), gain: field.constant(0.6) }),
  )
  const paint = materialFunction(
    z.strictObject({ as: materialName, from: materialRef }),
    { value: { kind: 'surface' } },
    (o, read) => ({ value: surface.of({ roughness: read(o.from, 'field', 'ratio') }) }),
  )
  const reg = materialSource({
    functions: { 'two@1': numbers, 'paint@1': paint },
    definitions: [
      {
        use: 'painted@1',
        inputs: { value: { kind: 'field', unit: 'ratio' } },
        body: {
          version: 1,
          compose: [{ use: 'paint@1', options: { as: 'paint', from: { arg: 'value' } } }],
        },
        outputs: { result: { ref: 'paint' } },
      },
    ],
  })
  for (const port of ['height', 'gain', null]) {
    const o = {
      id: 'wall',
      out: { ref: 'paint' },
      body: {
        version: 1,
        compose: [
          { use: 'two@1', options: { as: 'values' } },
          {
            use: 'painted@1',
            options: { as: 'paint', value: { ref: 'values', ...(port && { port }) } },
          },
        ],
      },
    }
    const result = reg.resolve(o)
    assert.equal(result.ok, port === 'gain')
    if (result.ok) assert.deepEqual(result.value.origins[1].call, ['paint', 'paint'])
  }
})
test('the same finish compiles through image passes and a live wet layer under both profiles', () => {
  for (const compute of [true, false]) {
    const finishes = materialSource({
      functions,
      request: { concrete: { mode: 'hybrid', ...grid, bytesPerSample: 16 } },
    })
    const renderer = library({
      'room@1': defineCall(z.strictObject({}), () => studio('room')),
      'finish@1': finishes.entry,
    })
    const output = compileSource(wall, renderer, createRecordingDevice({ compute }).capabilities)
    if (!output.ok) throw Error(JSON.stringify(output.error))
    const shader = output.value.document.materials[0].modules[0]
    assert.match(shader.code, /matter_wet/)
    assert.doesNotMatch(shader.code, /noise_fractal/)
    assert.equal(Object.keys(shader.uniforms!).length, 1)
    assert.ok(output.value.document.features.find((f) => f.id === 'concrete.bake'))
  }
  assert.deepEqual(materialPassGroups(5), [[0, 1, 2, 3], [4]])
  assert.throws(() => materialPassGroups(5, 7))
  assert.throws(() => materialBake('bad', read(options()).surface, { ...grid, mode: 'bake' }))
})
test('all ten families compile, edit, bake, replay and render with no reference dependency', async () => {
  assert.equal(materialFamilies.length, 10)
  for (const family of materialFamilies) {
    const source = familySource(family)
    const v = expandSource(source, materialLibrary())
    assert.ok(v.ok)
    const request = { source, finish: family, call: ['base'], resolution: 8 }
    const first = await materialTool({ ...request, action: 'render' })
    assert.ok(first.ok && first.value.preview?.rgba.length === 256, family)
    const next = await materialTool({ ...request, action: 'edit', field: 'seed', value: 11 })
    assert.ok(next.ok)
    assert.notEqual(next.value.digest, first.value.digest)
    const again = await materialTool({ ...request, action: 'render', source: JSON.stringify(source) })
    assert.ok(again.ok)
    assert.deepEqual(again.value.preview, first.value.preview)
  }
})
test('one-to-one tile centres, antialiasing, signed tangent and mip variance', () => {
  const wall = castWall(7, 1)
  const full = bakeMaterial(wall, { ...grid, samples: 4 })
  for (const tile of materialTiles(wall, { ...grid, samples: 4 }, 7)) {
    for (let i = 0; i < 4; i++)
      for (let y = 0; y < tile.height; y++) {
        const k = ((tile.y + y) * grid.width + tile.x) * 4
        assert.deepEqual(
          tile.planes[i].subarray(y * tile.width * 4, (y + 1) * tile.width * 4),
          full.planes[i].subarray(k, k + tile.width * 4),
        )
      }
  }
  const tile = bakeMaterial(surface.of(), { ...grid, width: 2, height: 1 })
  tile.planes[2].set([0, 0.25, 0.078125, 0, 0, -0.25, 0.078125, 0])
  assert.equal(restoreMaterial(tile, 0, -1).normal[1], -restoreMaterial(tile, 0).normal[1])
  const m = restoreMaterial(materialMip(tile), 0)
  assert.equal(m.lost, 0.078125)
  assert.ok(Math.abs(m.displayRoughness - 0.61237244) < 1e-6)
  const f = field.noise({ size: 0.001, seed: 7 })
  const sub = bakeMaterial(surface.of({ depth: 0.001, relief: field.subtract(f, f) }), grid)
  assert.ok(restoreMaterial(sub, 0).lost > 0)
  const base = castWall(7)
  assert.equal(peelWall(base, 7, 0), base)
  assert.notDeepEqual(
    materialSamples(bakeMaterial(base, grid), grid.extentM).heightM,
    materialSamples(full, grid.extentM).heightM,
  )
})
test('512 through 8192 keep absolute coordinates in a bounded crop and reject an over-budget full image', () => {
  for (const width of [512, 1024, 2048, 4096, 8192]) {
    const grid = {
      width,
      height: width,
      extentM: [1, 1] as const,
      region: { x: width - 2, y: 0, width: 2, height: 2 },
      budgetBytes: 256,
    }
    const tile = bakeMaterial(
      surface.of({ relief: field.add(0.5, field.coordinate('x')), depth: 1 }),
      grid,
    )
    assert.equal(restoreMaterial(tile, 1).heightM, 1 - 0.5 / width)
    assert.equal(restoreMaterial(tile, 0).slope[0], 1)
    assert.throws(() => bakeMaterial(surface.of(), { ...grid, region: undefined }))
  }
})

test('a fitted finish changes only color and roughness in both the cached and the direct graph', async () => {
  const { fitMaterial, prepareMaterialFinish, calibratedSurface } =
    await import('../src/features/material')
  const base = castWall(7),
    dry = bakeMaterial(base, grid)
  const target = materialSamples(bakeMaterial(castWall(9, 1), grid), grid.extentM)
  const fit = fitMaterial(target, materialSamples(dry, grid.extentM))
  const edit = prepareMaterialFinish(base, grid)
  const cached = edit(fit),
    direct = bakeMaterial(calibratedSurface(base, fit), grid)
  assert.deepEqual(cached.planes[2], dry.planes[2])
  assert.deepEqual(cached.planes[3], dry.planes[3])
  for (let i = 0; i < 4; i++)
    assert.ok(direct.planes[i].every((x, j) => Math.abs(x - cached.planes[i][j]) < 1e-5))
  cached.planes[2].fill(42)
  const second = edit({ ...fit, gains: [0.7, 0.7, 0.7] })
  assert.deepEqual(second.planes[2], dry.planes[2])
  assert.notDeepEqual(second.planes[0], cached.planes[0])
})
test('source export replays from JSON, YAML and typed declaration text without evaluating user code', async () => {
  const { declarationReader } = await import('../src/engine')
  const decoder = new TextDecoder(),
    reader = declarationReader((x) => x)
  for (const format of ['json', 'yaml', 'typescript'] as const) {
    const result = await materialTool({
      source: wall,
      finish: 'concrete',
      call: [],
      action: 'export',
      format,
    })
    assert.ok(result.ok && result.value.bytes)
    const text = decoder.decode(result.value.bytes)
    const data =
      format === 'yaml'
        ? reader.yaml(text)
        : reader.json(text.replace(/^export default /, '').replace(/ as const\s*$/, ''))
    assert.deepEqual(read((data as typeof wall).program.compose[1].options).steps, read(options()).steps)
  }
})
test('the two search orders consume the pinned budget and do not promote missing measurements', async () => {
  const reference = materialSamples(bakeMaterial(castWall(7), grid), grid.extentM)
  const result = await materialTool({
    source: familySource('concrete'),
    finish: 'concrete',
    action: 'optimize',
    reference,
    call: [],
  })
  if (!result.ok) throw Error(JSON.stringify(result.error))
  const { trials, remaining, selected } = result.value.search as {
    trials: { order: string }[]
    remaining: number
    selected: unknown
  }
  assert.equal(remaining, 0)
  assert.equal(trials.length, 12)
  assert.deepEqual(new Set(trials.map((t) => t.order)), new Set(['structure', 'parameter']))
  assert.equal(selected, null)
})
test('backend compilation submits all four targets and restores them without re-baking the next frame', async () => {
  const { default: scene } = await import('./gpu/procedural-material.scene')
  const { setup, run } = await import('./host-kit')
  for (const compute of [true, false]) {
    const { renderer, view } = setup({ modules: scene.modules, recording: { compute } })
    try {
      const shown = await view({ document: scene.document, world: scene.world, camera: scene.camera })
      run(shown)
      const baked = () =>
        shown.inspect().passes.filter((p) => p.pass.startsWith('wall.bake.pass') && p.state === 'ran')
      assert.equal(baked().length, 1)
      run(shown)
      assert.equal(baked().length, 0)
    } finally {
      renderer.dispose()
    }
  }
})

test('direct, baked and hybrid choices respect budgets and distinguish measured evidence', async () => {
  const { planMaterial, sampleMaterial } = await import('../src/features/material')
  const wet = read(options()).surface
  for (const compute of [true, false]) {
    const caps = createRecordingDevice({ compute }).capabilities
    const request = {
      mode: 'auto',
      capabilities: caps,
      visiblePixels: 10000,
      frames: 60,
      budgetBytes: 8192,
      ...grid,
    } as const
    const plan = planMaterial('wall', wet, request)
    assert.equal(plan.selected, 'hybrid')
    assert.equal(plan.measured, false)
    assert.ok(plan.candidates.find((c) => c.mode === 'baked')?.reasons.includes('live:weather.rain'))
    assert.equal(planMaterial('wall', wet, { ...request, budgetBytes: 8191 }).selected, 'direct')
    assert.throws(() => planMaterial('wall', wet, { ...request, budgetBytes: 8191, mode: 'hybrid' }))
    const once = planMaterial('wall', wet, { ...request, mode: 'hybrid' })
    const filtered = planMaterial('wall', wet, { ...request, mode: 'hybrid', samples: 4 })
    assert.notEqual(once.key, filtered.key)
    const hybrid = (plan: typeof once) => plan.candidates.find((c) => c.mode === 'hybrid')!
    assert.equal(hybrid(once).bytes, hybrid(filtered).bytes)
    assert.ok(hybrid(once).work < hybrid(filtered).work)
    assert.throws(() => planMaterial('wall', wet, { ...request, samples: 2 as 1 }))
    const observed = planMaterial('wall', wet, { ...request, measuredMs: { direct: 2, hybrid: 4 } })
    assert.equal(observed.measured, true)
    assert.equal(observed.selected, 'direct')
    const frozen = (tick: number) =>
      planMaterial('wall', wet, {
        ...request,
        mode: 'baked',
        frozen: { tick, values: { 'weather.rain': 0.5 } },
      })
    assert.notEqual(frozen(7).key, frozen(8).key)
  }
  assert.throws(() => sampleMaterial(wet, [0, 0], 0.005))
  assert.equal(sampleMaterial(wet, [0, 0], 0.005, { 'weather.rain': 1 }).wetness, 0.5)
})
test('the primitive library shares cell keys across ports, checks dimensions and composes user expressions', () => {
  const o = {
    id: 'grains',
    body: {
      version: 1,
      compose: [
        { use: 'cells@1', options: { as: 'grains', sizeM: 0.006, seed: 71 } },
        {
          use: 'smooth@1',
          options: { as: 'grain', from: { ref: 'grains', port: 'distance' }, low: 0.3, high: 0.2 },
        },
        {
          use: 'pigment@1',
          options: {
            as: 'tone',
            dark: [0.1, 0.2, 0.3],
            light: [0.5, 0.6, 0.7],
            mask: { ref: 'grains', port: 'random' },
          },
        },
        {
          use: 'surface@1',
          options: {
            as: 'skin',
            color: { ref: 'tone' },
            roughness: 0.45,
            relief: { ref: 'grain' },
            depthM: 0.001,
          },
        },
      ],
    },
    out: { ref: 'skin' },
  }
  const s = read(o)
  assert.equal(s.steps.filter((n) => n.op === 'cells').length, 1)
  assert.equal(bakeMaterial(s.surface, grid).planes.length, 4)
  const bad = structuredClone(o)
  bad.body.compose.splice(1, 0, {
    use: 'distance@1',
    options: { as: 'offset', from: { ref: 'grains', port: 'edge' }, scaleM: 0.1 },
  } as unknown as (typeof bad.body.compose)[number])
  bad.body.compose[2].options.from = { ref: 'offset', port: 'value' }
  assert.equal(materialSource({ functions }).resolve(bad).ok, false)
})
test('automatic and manual sand candidates are saved as editable calls', async () => {
  const source = familySource('sand')
  const r = await materialTool({
    source,
    action: 'optimize',
    finish: 'sand',
    call: [],
    reference: materialSamples(bakeMaterial(castWall(7), grid), grid.extentM),
  })
  assert.ok(r.ok)
  const search = r.value.search as { trials: { structure: string }[] }
  assert.deepEqual(new Set(search.trials.map((t) => t.structure)), new Set(['wind', 'crystal']))
  assert.ok(r.value.proposal)
  assert.ok(expandSource(r.value.proposal, materialLibrary()).ok)
  assert.deepEqual(source, familySource('sand'))
})

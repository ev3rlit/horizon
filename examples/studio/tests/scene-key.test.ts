import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseWorld, type World } from '../../../packages/engine/src/world'
import { materialKey, sceneKey } from '../../../src/three/scene-key'
import { geometryKeys } from '../../../packages/engine/src/compile'
import { evaluate, defaultMist, defaultCloudBase } from '../../../packages/engine/src/time'

const source = parseWorld(readFileSync('examples/studio/worlds/01-boreal.json', 'utf8'))
test('projected crags stay live across tolerance changes and use the original placement data', () => {
  const world = parseWorld(readFileSync('examples/studio/worlds/08-romsdalen.json', 'utf8'))
  const setting = (w: World, rockPixelError: unknown) =>
    parseWorld(JSON.stringify({ ...w, render: { ...w.render, rockPixelError } }))
  const small = setting(world, 0.25)
  const large = setting(world, 8)
  const fixed = setting(world, undefined)
  assert.deepEqual(geometryKeys(fixed), geometryKeys(small))
  assert.equal(sceneKey(small), sceneKey(large))
  assert.equal(materialKey(small), materialKey(large))
  assert.notEqual(sceneKey(fixed), sceneKey(large))
  assert.notEqual(materialKey(fixed), materialKey(large))
  assert.throws(() => setting(source, 1.4), /rockPixelError/)
  for (const invalid of [0, 0.2, 12, null, '2'])
    assert.throws(() => setting(world, invalid), /rockPixelError/)
})

test('river RGB extinction varies per frame without replacing the geometry or stage', () => {
  const base = parseWorld(readFileSync('examples/studio/worlds/08-romsdalen.json', 'utf8'))
  const withRGB = (extinction: unknown) =>
    parseWorld(
      JSON.stringify({
        ...base,
        water: { ...base.water, extinction },
      }),
    )
  for (const rgb of [
    [0, 0, 0],
    [1.3, 0.45, 0.64],
    [16, 16, 16],
  ]) {
    const live = withRGB(rgb)
    assert.deepEqual(evaluate(live, 2).extinction, rgb)
    assert.deepEqual(geometryKeys(live), geometryKeys(base))
    assert.equal(materialKey(live), materialKey(base))
    assert.equal(sceneKey(live), sceneKey(base))
  }
  assert.deepEqual(evaluate(withRGB(undefined), 2).extinction, [2.25, 1.02, 0.84])
  for (const invalid of [
    [0.1, 0.2],
    [-1, 0, 0],
    [0, 17, 0],
    [1, 2, 3, 4],
    ['1', 2, 3],
  ])
    assert.throws(() => withRGB(invalid), /extinction/)
})
test('switching weather integration replaces only the stage, while weather edits remain live', () => {
  const world = parseWorld(readFileSync('examples/studio/worlds/08-romsdalen.json', 'utf8'))
  const withCache = (weatherCache: unknown) =>
    parseWorld(
      JSON.stringify({
        ...world,
        render: { ...world.render, passes: { ...world.render.passes, weatherCache } },
      }),
    )
  const on = withCache(true)
  const off = withCache(false)
  assert.deepEqual(geometryKeys(on), geometryKeys(off))
  assert.notEqual(sceneKey(on), sceneKey(off))
  assert.notEqual(materialKey(on), materialKey(off))
  assert.throws(() => withCache('false'), /weatherCache/)
  const live = structuredClone(on)
  live.environment.mist = { height: 45, radius: 15, density: 3 }
  live.environment.cloudBase = 610
  live.environment.wind = 0
  assert.equal(materialKey(on), materialKey(live))
  assert.equal(sceneKey(on), sceneKey(live))
})
test('the rock BRDF uses scanned alpine surfaces and shares existing geometry', () => {
  const world = parseWorld(readFileSync('examples/studio/worlds/08-romsdalen.json', 'utf8'))
  const pass = (w: World, enabled: boolean) =>
    parseWorld(
      JSON.stringify({
        ...w,
        render: { ...w.render, passes: { ...w.render.passes, rockBRDF: enabled } },
      }),
    )
  const on = pass(world, true)
  const off = pass(world, false)
  assert.deepEqual(geometryKeys(on), geometryKeys(off))
  assert.notEqual(materialKey(on), materialKey(off))
  assert.notEqual(sceneKey(on), sceneKey(off))
  assert.throws(() => pass(source, true), /rockBRDF/)
})
test('river refraction replaces the stage without rebuilding the terrain or rock buffers', () => {
  const world = parseWorld(readFileSync('examples/studio/worlds/08-romsdalen.json', 'utf8'))
  const withPass = (w: World, enabled: unknown) =>
    parseWorld(
      JSON.stringify({
        ...w,
        render: { ...w.render, passes: { ...w.render.passes, waterRefraction: enabled } },
      }),
    )
  const off = withPass(world, false)
  const on = withPass(world, true)
  assert.deepEqual(geometryKeys(off), geometryKeys(on))
  assert.notEqual(sceneKey(off), sceneKey(on))
  assert.notEqual(materialKey(off), materialKey(on))
  assert.throws(() => withPass(source, true), /waterRefraction/)
  assert.throws(() => withPass(world, 'true'), /waterRefraction/)
  delete off.water!.shoreDepth
  assert.notEqual(sceneKey(withPass(off, true)), sceneKey(on))
})
test('Three stage identity allows runtime uniforms and camera edits', () => {
  const edited = structuredClone(source)
  edited.name = 'Iteration'
  edited.terrain.rock = '#080808'
  edited.camera[0].fov++
  Object.assign(edited.environment, { azimuth: 45, elevation: 2, haze: 0, clouds: 0, wind: 0 })
  Object.assign(edited.render, { exposure: 1, bloom: 0, resolution: 0.45 })
  assert.equal(sceneKey(edited), sceneKey(source))
})
test('Scene changes that require new buffers, textures or materials invalidate the stage', () => {
  const edits: ((w: World) => void)[] = [
    (w) => w.seed++,
    (w) => w.terrain.relief++,
    (w) => w.terrain.snowLine++,
    (w) => (w.water = null),
    (w) => w.water!.level++,
    (w) => w.architecture.features.pop(),
    (w) => (w.architecture.trim = '#112233'),
    (w) => (w.environment.sun = '#009988'),
    (w) => (w.environment.horizon = '#fefefe'),
    (w) => (w.environment.zenith = '#123456'),
    (w) => w.render.terrainCells++,
  ]
  for (const edit of edits) {
    const changed = structuredClone(source)
    edit(changed)
    assert.notEqual(sceneKey(changed), sceneKey(source), edit.toString())
  }
})
test('Current, ripples and colours are live, the water plane and silt graph are structural', () => {
  const world = parseWorld(readFileSync('examples/studio/worlds/03-krossa.json', 'utf8'))
  const edited = structuredClone(world)
  edited.water!.current = { heading: 54, speed: 6 }
  edited.water!.sediment!.density = 1.8
  edited.water!.ripples = 0
  const frame = evaluate(parseWorld(JSON.stringify(edited)), 7)
  assert.deepEqual(frame.current, edited.water!.current)
  assert.equal(frame.ripples, 0)
  assert.equal(frame.sediment, 1.8)
  assert.deepEqual(geometryKeys(world), geometryKeys(edited))
  assert.equal(sceneKey(world), sceneKey(edited))
  assert.equal(materialKey(world), materialKey(edited))
  edited.water!.sediment!.color = '#483637'
  assert.equal(evaluate(edited, 7).pigments.sediment, '#483637')
  assert.equal(sceneKey(world), sceneKey(edited))
  assert.equal(materialKey(world), materialKey(edited))
  delete edited.water!.sediment
  assert.notEqual(sceneKey(world), sceneKey(edited))
  assert.notEqual(materialKey(world), materialKey(edited))
  assert.deepEqual(geometryKeys(world), geometryKeys(edited))
  for (const invalid of [
    { speed: -1, heading: 0 },
    { speed: 1, heading: 720 },
  ]) {
    edited.water!.current = invalid
    assert.throws(() => parseWorld(JSON.stringify(edited)), /current/)
  }
})
test('Cloud base is a metric uniform independent from ground mist and terrain', () => {
  const world = parseWorld(readFileSync('examples/studio/worlds/03-krossa.json', 'utf8'))
  assert.equal(defaultCloudBase, 880)
  assert.equal(evaluate(world, 0).cloudBase, 880)
  const edited = structuredClone(world)
  for (const base of [-500, 0, 1612.5, 6000]) {
    edited.environment.cloudBase = base
    const frame = evaluate(parseWorld(JSON.stringify(edited)), 0.5)
    assert.equal(frame.cloudBase, base)
    assert.deepEqual(frame.mist, world.environment.mist)
    assert.deepEqual(geometryKeys(world), geometryKeys(edited))
    assert.equal(sceneKey(world), sceneKey(edited))
    assert.equal(materialKey(world), materialKey(edited))
  }
  for (const base of [-501, 6001, NaN]) {
    edited.environment.cloudBase = base
    assert.throws(() => parseWorld(JSON.stringify(edited)), /cloudBase/)
  }
  const invalid = structuredClone(source)
  invalid.environment.cloudBase = 0
  assert.throws(() => parseWorld(JSON.stringify(invalid)), /cloudBase/)
})
test('Low fog is a live tundra uniform with explicit metric ranges and neutral zero density', () => {
  const world = parseWorld(readFileSync('examples/studio/worlds/03-krossa.json', 'utf8'))
  delete world.environment.mist
  assert.deepEqual(evaluate(world, 0.5).mist, defaultMist)
  const other = structuredClone(world)
  const settings = (other.environment.mist = { height: 80, radius: 40, density: 0 })
  assert.deepEqual(evaluate(parseWorld(JSON.stringify(other)), 0.5).mist, settings)
  assert.deepEqual(geometryKeys(world), geometryKeys(other))
  assert.equal(sceneKey(world), sceneKey(other))
  assert.equal(materialKey(world), materialKey(other))
  assert.throws(() => parseWorld(JSON.stringify({ ...source, environment: other.environment })), /mist/)
  for (const [key, bad] of [
    ['height', 4100],
    ['radius', 0],
    ['density', -1],
    ['field', 3],
  ] as const) {
    other.environment.mist = { ...settings, [key]: bad }
    assert.throws(() => parseWorld(JSON.stringify(other)), /mist/)
  }
})
test('Only graph configuration and material constants require a new shader stage', () => {
  const edited = structuredClone(source)
  edited.seed++
  edited.architecture.features.pop()
  edited.render.terrainCells = 192
  edited.terrain.frequency++
  assert.equal(materialKey(edited), materialKey(source))
  for (const key of ['shadows', 'contactShadows', 'atmosphere', 'reflections']) {
    edited.render.passes = { [key]: false }
    assert.notEqual(materialKey(edited), materialKey(source))
    assert.notEqual(sceneKey(edited), sceneKey(source))
  }
})

test('The shore transition is a live depth in metres on water over a sampled bed', () => {
  const coast = parseWorld(readFileSync('examples/studio/worlds/04-stokksnes.json', 'utf8'))
  const edit = structuredClone(coast)
  for (const value of [0, 0.01, 0.06, 0.3]) {
    edit.water!.shoreDepth = value
    const applied = parseWorld(JSON.stringify(edit))
    assert.equal(evaluate(applied, 3).shoreDepth, value)
    assert.equal(sceneKey(applied), sceneKey(coast))
    assert.equal(materialKey(applied), materialKey(coast))
    assert.deepEqual(geometryKeys(applied), geometryKeys(coast))
  }
  for (const invalid of [-0.01, 0.31]) {
    edit.water!.shoreDepth = invalid
    assert.throws(() => parseWorld(JSON.stringify(edit)), /shoreDepth/)
  }
  delete edit.water!.shoreDepth
  assert.equal(evaluate(edit, 3).shoreDepth, 0)
  assert.notEqual(sceneKey(edit), sceneKey(coast))
  assert.notEqual(materialKey(edit), materialKey(coast))
  assert.deepEqual(geometryKeys(edit), geometryKeys(coast))
  const legacy = structuredClone(source)
  legacy.water!.shoreDepth = 0
  assert.throws(() => parseWorld(JSON.stringify(legacy)), /툰드라/)
})

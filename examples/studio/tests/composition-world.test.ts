import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import {
  architecture,
  atmosphere,
  bind,
  boost,
  camera,
  component,
  compose,
  cue,
  entity,
  event,
  override,
  ref,
  rendering,
  seconds,
  seed,
  shot,
  terrain,
  timeline,
  water,
  when,
  world,
  game,
  simulation,
} from '../../../packages/engine/src/composition'
import { defineWorld, parseWorld, serializeWorld, type World } from '../../../packages/engine/src/world'
import { evaluate, type Frame } from '../../../packages/engine/src/time'
import { Runtime } from '../../../packages/engine/src/runtime'
import { geometryKeys, geometryOrder, type Geometry } from '../../../packages/engine/src/compile'
import { materialKey, sceneKey } from '../../../src/three/scene-key'
import { rebaseDraft } from '../app/drafts'
import rime from '../works/00-rime'
import boreal from '../works/01-boreal'
import valley from '../works/08-romsdalen'

const base = compose(
  seed(7),
  terrain(boreal.terrain),
  water(boreal.water),
  atmosphere(boreal.environment),
  architecture({ alloy: '#444444', trim: '#ffffff', signal: '#dd3300' }),
  camera(shot(seconds(0), [0, 9, 0], [0, 1, 10], 45), shot(seconds(12), [0, 10, 0], [0, 1, 11], 45)),
  rendering({ exposure: 1, resolution: 1 }),
)
const sky = entity(
  'Sky',
  component('fog', 0),
  when(event('squall'), boost('fog', 1.5, seconds(6), 'pulse')),
)
const fog = bind('environment.haze', ref('Sky', 'fog'))
const storm = compose(sky, fog)

test('Nested world composition round trips with typed units, explicit overrides and legacy defaults', () => {
  const scene = world('Squall', base, override(seed(19)), storm, cue(seconds(1), 'squall'))
  assert.equal(scene.seed, 19)
  assert.equal(scene.render.terrainCells, 384)
  assert.equal(evaluate(scene, 4).environment.haze, 2.5)
  assert.equal(evaluate(scene, 7).environment.haze, 1)
  assert.deepEqual(parseWorld(serializeWorld(scene)), scene)
  const still = world('Still', base)
  const small = world(
    'Gentle',
    base,
    game(sky),
    fog,
    cue(seconds(1), 'squall'),
    simulation({ intensity: 0.5 }),
  )
  assert.equal(evaluate(small, 4).environment.haze, 1.75)
  assert.ok(!still.simulation)
  assert.equal(evaluate(still, 4).environment.haze, 1)
  assert.throws(() => world('Conflict', base, terrain(boreal.terrain)), /중복/)
  assert.throws(() => world('Conflict', override(seed(1)), base), /교체/)
  assert.throws(() => world('Invalid', base, storm, bind('environment.haze', ref('Sky', 'fog'))), /중복/)
  assert.throws(() => world('Invalid', base, storm, cue(seconds(2), 'rain')), /rain/)
  assert.throws(() => world('Invalid', base, storm, cue(seconds(18), 'squall')), /종료/)
  assert.throws(() => world('Invalid', base, bind('render.bloom', ref('ghost', 'x'))), /ghost/)
  if (false) {
    // @ts-expect-error Geometry rebuilds cannot be emitted as frame uniforms.
    bind('render.terrainCells', ref('Sky', 'fog'))
    // @ts-expect-error Time values are explicit.
    shot(0, [0, 0, 0], [0, 0, 1], 45)
  }
})

test('Every shipped composition matches its JSON and samples exactly after rewind, input and loop', async () => {
  const files = readdirSync('examples/studio/works').filter((file) => /^\d\d-.*\.ts$/.test(file))
  assert.equal(files.length, 11)
  for (const file of files) {
    const scene: World = (await import('../works/' + file)).default
    const doc = parseWorld(
      readFileSync('examples/studio/worlds/' + file.replace(/\.ts$/, '.json'), 'utf8'),
    )
    assert.deepEqual(scene, doc, file)
    const { simulation, ...before } = doc
    assert.ok(simulation)
    assert.deepEqual(evaluate(doc, 0), evaluate(before, 0))
    assert.notEqual(evaluate(doc, 10).environment.clouds, before.environment.clouds)
    const edited = defineWorld({
      ...doc,
      simulation: { ...simulation, inputs: [cue(seconds(2), 'sunbreak')] },
    })
    const playback = timeline(edited.simulation!, edited.seed)
    for (const t of [0, 2.5, 5, 27, 20, 11, 11.125, 4.25, 0, 24, 29, 2, 3]) {
      assert.deepEqual(evaluate(edited, t, undefined, playback), evaluate(edited, t), file + '@' + t)
    }
    assert.ok(evaluate(edited, 5).environment.clouds < evaluate(doc, 5).environment.clouds)
    assert.deepEqual(evaluate(edited, 3).render, evaluate(doc, 3).render)
    assert.notDeepEqual(evaluate(edited, 5).render, evaluate(doc, 5).render)
    assert.deepEqual(evaluate(edited, 8), evaluate(doc, 8))
    assert.deepEqual(geometryKeys(edited), geometryKeys(before))
    assert.equal(sceneKey(edited), sceneKey(before))
    assert.equal(materialKey(edited), materialKey(before))
  }
  assert.ok(geometryOrder.indexOf('terrain') < geometryOrder.indexOf('plants'))
  assert.ok(geometryOrder.indexOf('terrain') < geometryOrder.indexOf('rocks'))
})

test('A score reload updates uniforms without GPU preparation, discards bad drafts and isolates capture', async () => {
  const recorded: Frame[] = []
  let builds = 0
  const engine = new Runtime(
    {
      prepare(world) {
        builds++
        return {
          canReuse: (next) => sceneKey(next) === sceneKey(world),
          draw(frame) {
            recorded.push(frame)
          },
          dispose() {},
        }
      },
      dispose() {},
      resize() {},
      async capture(_stage, frame, restore) {
        assert.deepEqual(frame, evaluate(engine.world!, 24))
        assert.deepEqual(restore, evaluate(engine.world!, 5))
        return new Uint8Array()
      },
    },
    async () => ({ terrain: { indices: new Uint32Array() }, rocks: [] }) as unknown as Geometry,
  )
  const live = world('Gale', base, storm, cue(seconds(1), 'squall'))
  await engine.load(live)
  engine.clock.seek(4)
  engine.draw()
  assert.equal(recorded.at(-1)!.environment.haze, 2.5)
  const edited = structuredClone(live)
  edited.simulation!.intensity = 2
  assert.ok(engine.update(edited))
  engine.draw()
  assert.equal(recorded.at(-1)!.environment.haze, 3, 'Clamped to schema bound')
  assert.equal(engine.world!.environment.haze, 1)
  edited.simulation!.enabled = false
  assert.ok(engine.update(edited))
  engine.draw()
  assert.equal(recorded.at(-1)!.environment.haze, 1)
  const bad = structuredClone(edited)
  bad.simulation!.bindings[0].source.component = 'unresolved'
  assert.throws(() => engine.update(JSON.stringify(bad)), /simulation.bindings.0.source/)
  await assert.rejects(engine.load(bad, true))
  assert.equal(engine.world!.simulation!.enabled, false)
  assert.equal(builds, 1)
  await engine.load(valley)
  engine.clock.seek(5)
  engine.draw()
  const current = engine.inspectSimulation()
  await engine.capture({ frame: 576 })
  assert.deepEqual(engine.inspectSimulation(), current)
  await engine.dispose()
  assert.equal(engine.inspectSimulation(), undefined)
})

test('Switching every world and seeking 72 → 192 → 72 reproduces the exact frame, graph state and pending effects', async () => {
  // Compare the data actually delivered to a stage, before asynchronous
  // texture residency or the GPU rasterizer can affect a displayed image.
  const files = readdirSync('examples/studio/worlds')
    .filter((file) => /^\d\d-.*\.json$/.test(file))
    .sort()
  const snapshots = new Map<string, string>()
  let drawn: Frame | undefined
  let stages = 0
  const runtime = new Runtime(
    {
      prepare() {
        stages++
        return {
          draw(frame) {
            drawn = frame
          },
          dispose() {
            stages--
          },
        }
      },
      dispose() {},
      resize() {},
    },
    async () => ({ terrain: { indices: new Uint32Array() }, rocks: [] }) as unknown as Geometry,
  )
  const record = (frame: number) => {
    runtime.seekFrame(frame)
    runtime.draw()
    assert.deepEqual(drawn, runtime.frameAt(frame))
    const state = runtime.inspectSimulation()
    assert.ok(state)
    return JSON.stringify({ drawn, state })
  }
  try {
    for (const order of [files, files.toReversed()]) {
      for (const file of order) {
        const source = parseWorld(readFileSync('examples/studio/worlds/' + file, 'utf8'))
        const scene = world(source.name, source, cue(seconds(2), 'sunbreak'))
        assert.ok(await runtime.load(scene))
        assert.equal(stages, 1)
        const first = record(72)
        assert.equal(runtime.inspectSimulation()!.waiting, 1, file)
        assert.notEqual(record(192), first, file)
        assert.equal(runtime.inspectSimulation()!.waiting, 0, file)
        assert.equal(record(72), first, file)
        if (snapshots.has(file)) assert.equal(first, snapshots.get(file), file)
        snapshots.set(file, first)
      }
    }
    assert.equal(snapshots.size, 11)
  } finally {
    await runtime.dispose()
  }
  assert.equal(stages, 0)
  assert.equal(runtime.inspectSimulation(), undefined)
})

test('Rebase preserves local cues and reports conflicting edits on the same score', () => {
  const source = serializeWorld(valley)
  const document = structuredClone(valley)
  document.simulation!.inputs = [cue(seconds(4), 'sunbreak')]
  const disk = structuredClone(valley)
  disk.environment.wind = 1
  const merged = rebaseDraft({ source, document }, serializeWorld(disk))
  assert.deepEqual(merged.conflicts, [])
  assert.deepEqual(merged.world.simulation, document.simulation)
  assert.equal(merged.world.environment.wind, 1)
  disk.simulation!.inputs = [cue(seconds(8), 'sunbreak')]
  assert.deepEqual(rebaseDraft({ source, document }, serializeWorld(disk)).conflicts, ['simulation'])
})

test('Disabling bloom keeps the plain render path while other weather channels and the original shot stay live', () => {
  const plain = defineWorld({ ...valley, render: { ...valley.render, bloom: 0 } })
  const playback = timeline(plain.simulation!, plain.seed)
  // Romsdalen "stones" is frame 198, where the passing front adds positive glow.
  for (const t of [0, 8.25, 10, 22, 8.25]) {
    const off = evaluate(plain, t, undefined, playback)
    const on = evaluate(valley, t)
    assert.equal(off.render.bloom, 0)
    assert.deepEqual(off.environment, on.environment)
    assert.equal(off.render.exposure, on.render.exposure)
  }
  assert.ok(evaluate(valley, 8.25).render.bloom > valley.render.bloom)
  assert.equal(plain.render.bloom, 0)
  assert.notEqual(evaluate(plain, 8.25).render.exposure, plain.render.exposure)
  const clear = defineWorld({ ...rime, environment: { ...rime.environment, clouds: 0 } })
  assert.ok(evaluate(clear, 11).environment.clouds > 0)
})

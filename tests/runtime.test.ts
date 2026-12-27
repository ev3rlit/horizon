import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { Runtime, type Renderer, type Compiler } from '../packages/engine/src/runtime'
import type { Frame } from '../packages/engine/src/time'
import type { Geometry } from '../packages/engine/src/compile'
const a = readFileSync('examples/studio/worlds/01-boreal.json', 'utf8')
const b = readFileSync('examples/studio/worlds/02-solace.json', 'utf8')
const empty: Geometry = {
  terrain: { positions: new Float32Array(), indices: new Uint32Array() },
  noise: new Uint8Array(),
  sections: [],
  rocks: [],
  plants: [],
}
function setup(compile: Compiler = async () => empty) {
  const events: string[] = []
  const frames: Frame[] = []
  const renderer: Renderer = {
    resize() {},
    dispose() {
      events.push('closed')
    },
    prepare(world) {
      events.push('prepare ' + world.name)
      return {
        draw(f) {
          if (world.name === 'Fail') throw new Error('draw error')
          frames.push(f)
          events.push('draw ' + world.name)
        },
        dispose() {
          events.push('free ' + world.name)
        },
      }
    },
  }
  return { engine: new Runtime(renderer, compile), events, frames }
}
test('Two JSON documents use one renderer. New first frame precedes old resource disposal.', async () => {
  const { engine, events } = setup()
  await engine.load(a)
  engine.clock.play()
  engine.clock.advance(19)
  engine.setFly(true)
  await engine.load(b)
  assert.equal(engine.manual, undefined)
  assert.equal(engine.clock.time, 0)
  assert.equal(engine.clock.playing, true)
  assert.equal(engine.clock.duration, 26)
  engine.dispose()
  engine.dispose()
  assert.deepEqual(events, [
    'prepare Boreal Reach',
    'draw Boreal Reach',
    'prepare Solace Basin',
    'draw Solace Basin',
    'free Boreal Reach',
    'free Solace Basin',
    'closed',
  ])
  await assert.rejects(engine.load(a), /종료된 런타임/)
})
test('A requested path sample is the one and only trial frame, including a clamped endpoint', async () => {
  const { engine, frames } = setup()
  engine.clock.play()
  await engine.load(a, { frame: 95 })
  assert.deepEqual(frames, [engine.frameAt(95)])
  assert.equal(engine.clock.time, 95 / 24)
  assert.equal(engine.clock.playing, false)
  assert.equal(engine.manual, undefined)
  await engine.load(b, { frame: 10000 })
  assert.equal(frames.length, 2)
  assert.deepEqual(frames[1], engine.frameAt(26 * 24))
  await engine.dispose()
})
test('Loading on a bookmark draws the same first pose as recall without ever drawing frame zero', async () => {
  const { engine, frames } = setup()
  const source = readFileSync('examples/studio/worlds/03-krossa.json', 'utf8')
  const mark = JSON.parse(source).bookmarks.find((m: { frame: number }) => m.frame > 0)
  assert.ok(mark)
  await engine.load(source, { bookmark: mark.id })
  assert.equal(frames.length, 1)
  assert.equal(frames[0].t, mark.frame / 24)
  assert.deepEqual(frames[0].pose.eye, mark.eye)
  assert.equal(engine.clock.playing, false)
  assert.ok(engine.manual)
  engine.seekFrame(0)
  assert.ok(engine.recall(mark.id))
  engine.draw()
  assert.deepEqual(frames[0], frames[1])
  await engine.dispose()
})
test('Invalid start views never compile or replace the previous world', async () => {
  let compiled = 0
  const { engine, frames } = setup(async () => {
    compiled++
    return empty
  })
  await engine.load(a)
  engine.clock.play()
  engine.clock.advance(7)
  engine.setFly(true)
  const previous = engine.world,
    manual = engine.manual
  await assert.rejects(engine.load(b, { bookmark: 'missing' }), /북마크/)
  await assert.rejects(engine.load(b, { frame: -1 }), /프레임/)
  await assert.rejects(engine.load(b, { frame: 0.2 }), /프레임/)
  // @ts-expect-error Unchecked JS callers can send both options.
  await assert.rejects(engine.load(b, { frame: 3, bookmark: 'missing' }), /중 하나/)
  assert.equal(compiled, 1)
  assert.equal(frames.length, 1)
  assert.equal(engine.world, previous)
  assert.equal(engine.manual, manual)
  assert.equal(engine.clock.time, 7)
  assert.equal(engine.clock.playing, true)
  await engine.dispose()
})
test('Invalid JSON and draw failure keep the previous world and free the candidate', async () => {
  const { engine, events } = setup()
  await engine.load(a)
  const first = engine.world
  await assert.rejects(engine.load('{'))
  await assert.rejects(engine.load(a.replace('Boreal Reach', 'Fail')), /draw error/)
  assert.equal(engine.world, first)
  assert.deepEqual(events.slice(-3), ['prepare Fail', 'free Fail', 'draw Boreal Reach'])
})
test('Late compiler resolution cannot resurrect an outdated or disposed world', async () => {
  let finish!: (g: Geometry) => void
  const { engine, events } = setup(async (world) =>
    world.water
      ? new Promise((resolve) => {
          finish = resolve
        })
      : empty,
  )
  const pending = engine.load(a)
  assert.equal(await engine.load(b), true)
  finish(empty)
  assert.equal(await pending, false)
  assert.equal(engine.world?.name, 'Solace Basin')
  const last = engine.load(a)
  engine.dispose()
  finish(empty)
  assert.equal(await last, false)
  assert.ok(!events.includes('prepare Boreal Reach'))
})
test('Hot reload preserves the free camera, rate and absolute time', async () => {
  const { engine, frames } = setup()
  await engine.load(a)
  engine.clock.seek(13.5)
  engine.clock.rate = 2
  engine.setFly(true)
  engine.manual!.look(44, 11)
  const pose = engine.manual!.pose()
  await engine.load(a.replace('Boreal Reach', 'Iteration'), true)
  assert.deepEqual(frames.at(-1)?.pose, pose)
  assert.equal(frames.at(-1)?.t, 13.5)
  assert.equal(engine.clock.rate, 2)
  assert.equal(engine.world?.name, 'Iteration')
})
test('Compiler failure does not dispose the active stage', async () => {
  const { engine, events } = setup(async (w) => {
    if (!w.water) throw new Error('generator failed')
    return empty
  })
  await engine.load(a)
  await assert.rejects(engine.load(b), /generator failed/)
  engine.draw()
  assert.deepEqual(events, ['prepare Boreal Reach', 'draw Boreal Reach', 'draw Boreal Reach'])
})

test('An opt-in stage reuses only compatible reloads, including after a failed draw', async () => {
  let compiled = 0,
    freed = 0
  const frames: Frame[] = []
  const renderer: Renderer = {
    resize() {},
    dispose() {},
    prepare(world) {
      return {
        canReuse(next) {
          return next.seed === world.seed
        },
        draw(frame) {
          if (frame.render.exposure === 3) throw new Error('invalid exposure')
          frames.push(frame)
        },
        dispose() {
          freed++
        },
      }
    },
  }
  const runtime = new Runtime(renderer, async () => {
    compiled++
    return empty
  })
  await runtime.load(a)
  runtime.clock.seek(28)
  runtime.clock.play()
  const doc = JSON.parse(a)
  doc.name = 'Grades'
  doc.camera.at(-1).at = 24
  doc.render.exposure = 1.3
  assert.equal(await runtime.load(JSON.stringify(doc), true), true)
  assert.equal(compiled, 1)
  assert.equal(freed, 0)
  assert.equal(runtime.clock.time, 24)
  assert.equal(runtime.clock.playing, true)
  assert.equal(frames.at(-1)?.render.exposure, 1.3)
  doc.render.exposure = 3
  await assert.rejects(runtime.load(JSON.stringify(doc), true), /invalid exposure/)
  assert.equal(compiled, 1)
  assert.equal(freed, 0)
  assert.equal(runtime.world?.render.exposure, 1.3)
  assert.equal(frames.at(-1)?.render.exposure, 1.3)
  await runtime.load(a)
  assert.equal(compiled, 2, 'Unconditional load still rebuilds')
  assert.equal(freed, 1)
  await runtime.load(b, true)
  assert.equal(compiled, 3)
  assert.equal(freed, 2)
  runtime.dispose()
  assert.equal(freed, 3)
})

test('A lightweight edit supersedes a slow generation of another world', async () => {
  let finish!: (g: Geometry) => void
  let freed = 0
  const runtime = new Runtime(
    {
      resize() {},
      dispose() {},
      prepare(world) {
        return {
          canReuse(next) {
            return world.name === next.name
          },
          draw() {},
          dispose() {
            freed++
          },
        }
      },
    },
    async (world) =>
      world.water
        ? empty
        : new Promise((resolve) => {
            finish = resolve
          }),
  )
  await runtime.load(a)
  const old = runtime.load(b, true)
  assert.equal(await runtime.load(a, true), true)
  finish(empty)
  assert.equal(await old, false)
  assert.equal(freed, 0)
  assert.equal(runtime.world?.name, 'Boreal Reach')
  runtime.dispose()
  assert.equal(freed, 1)
})

test('Partial resource changes remain reversible until the first successful draw', async () => {
  const history: string[] = []
  const seen: number[] = []
  let installed = 0
  const runtime = new Runtime(
    {
      resize() {},
      dispose() {},
      prepare(w) {
        installed = w.seed
        return {
          edit(next) {
            const old = installed
            installed = next.seed
            return {
              commit() {
                history.push('commit ' + installed)
              },
              rollback() {
                installed = old
                history.push('rollback ' + installed)
              },
            }
          },
          draw() {
            history.push('draw ' + installed)
            if (installed === 999) throw new Error('test')
          },
          dispose() {
            history.push('dispose ' + installed)
          },
        }
      },
    },
    async (_w, _signal, previous) => {
      if (previous) seen.push(previous.keys.noise)
      return empty
    },
  )
  const change = (seed: number) => JSON.stringify({ ...JSON.parse(a), seed })
  await runtime.load(change(1))
  await runtime.load(change(2), true)
  await assert.rejects(runtime.load(change(999), true), /test/)
  assert.equal(runtime.world?.seed, 2)
  await runtime.load(change(3), true)
  runtime.dispose()
  assert.deepEqual(seen, [1, 2, 2])
  assert.deepEqual(history, [
    'draw 1',
    'draw 2',
    'commit 2',
    'draw 999',
    'rollback 2',
    'draw 2',
    'draw 3',
    'commit 3',
    'dispose 3',
  ])
})

test('Recalled bookmarks restore frame and free pose. Live edits do not require another generation.', async () => {
  let count = 0
  const frames: Frame[] = []
  const runtime = new Runtime(
    {
      resize() {},
      dispose() {},
      prepare(w) {
        return { canReuse: (next) => w.seed === next.seed, draw: (f) => frames.push(f), dispose() {} }
      },
    },
    async () => {
      count++
      return empty
    },
  )
  const doc = JSON.parse(a)
  const mark = {
    id: 'view-1',
    frame: 240,
    label: '산맥',
    eye: [12, 13, 9],
    target: [0, 10, -100],
    fov: 59,
  }
  doc.bookmarks = [mark]
  await runtime.load(JSON.stringify(doc))
  assert.ok(runtime.recall('view-1'))
  assert.equal(runtime.clock.time, 10)
  assert.deepEqual(runtime.manual?.eye, mark.eye)
  assert.equal(runtime.manual?.fov, 59)
  assert.equal(runtime.recall('missing'), false)
  assert.equal(runtime.manual?.fov, 59)
  doc.environment.haze = 0.3
  assert.ok(runtime.update(JSON.stringify(doc)))
  assert.equal(frames.length, 1)
  runtime.draw()
  assert.equal(frames.at(-1)?.environment.haze, 0.3)
  assert.equal(count, 1)
  doc.seed++
  assert.equal(runtime.update(JSON.stringify(doc)), false)
  assert.notEqual(runtime.world!.seed, doc.seed)
  for (const invalid of [{ frame: -1 }, { frame: 9000 }, { target: mark.eye }, { id: 'corona' }]) {
    doc.bookmarks = [{ ...mark, ...invalid }]
    await assert.rejects(runtime.load(JSON.stringify(doc)), /bookmarks.0/)
  }
  runtime.dispose()
})
test('A reference capture supplies an exact frame and restoring state to the adapter', async () => {
  const { engine } = setup()
  await engine.load(a)
  engine.seekFrame(70)
  engine.setFly(true)
  engine.manual!.move(0, 1, 0, 47)
  const pose = engine.manual!.pose()
  const w = engine.world!
  let called = false
  engine.renderer.capture = async (_stage, current, restore, size) => {
    assert.deepEqual(current.pose, engine.frameAt(240).pose)
    assert.equal(current.t, 10)
    assert.equal(restore.t, 70 / 24)
    assert.deepEqual(restore.pose, pose)
    assert.deepEqual(current.sun, restore.sun)
    assert.equal(current.render.exposure, w.render.exposure)
    assert.deepEqual(size, { width: 2592, height: 1080 })
    called = true
    return new Uint8Array(0)
  }
  await engine.capture({ frame: 240, quality: 'reference' })
  assert.ok(called)
  assert.equal(engine.clock.time, 70 / 24)
  assert.deepEqual(engine.manual!.pose(), pose)
  engine.dispose()
  await assert.rejects(engine.capture({ frame: 240 }))
})
test('Only an exact preview of the live pose can share its restore frame', async () => {
  const { engine } = setup()
  await engine.load(a)
  const shared: boolean[] = []
  engine.renderer.capture = async (_stage, frame, restore) => {
    shared.push(frame === restore)
    return new Uint8Array(0)
  }
  engine.seekFrame(240)
  await engine.capture({ frame: 240 })
  await engine.capture({ frame: 240, quality: 'reference' })
  await engine.capture({ frame: 120, rate: 12 })
  engine.setFly(true)
  engine.manual!.move(0, 1, 0, 47)
  await engine.capture({ frame: 240 })
  await engine.capture({ frame: 240, manual: true })
  await engine.capture({ frame: 241, manual: true })
  engine.clock.time += 0.001
  await engine.capture({ frame: 240, manual: true })
  assert.deepEqual(shared, [true, false, true, false, true, false, false])
  await engine.dispose()
})
test('Dispose invalidates the runtime immediately and joins the same asynchronous release', async () => {
  const { engine } = setup()
  await engine.load(a)
  engine.clock.play()
  engine.setFly(true)
  let finish!: () => void,
    calls = 0
  engine.renderer.dispose = () => {
    calls++
    return new Promise<void>((resolve) => {
      finish = resolve
    })
  }
  const closed = engine.dispose()
  assert.equal(engine.dispose(), closed)
  assert.equal(engine.world, undefined)
  assert.equal(engine.manual, undefined)
  assert.equal(engine.clock.playing, false)
  let settled = false
  void closed.then(() => {
    settled = true
  })
  await Promise.resolve()
  assert.equal(settled, false)
  finish()
  await closed
  assert.ok(settled)
  assert.equal(calls, 1)
})

function reviewFixture() {
  const events: string[] = []
  let accept!: () => void
  let reject!: (reason: Error) => void
  let started!: () => void
  const entered = new Promise<void>((resolve) => (started = resolve))
  const ready = new Promise<void>((resolve, fail) => {
    accept = resolve
    reject = fail
  })
  const engine = new Runtime(
    {
      resize() {},
      dispose() {
        events.push('release renderer')
      },
      prepare(world) {
        const name = world.name
        const review = name === 'Solace Basin'
        if (review) started()
        return {
          ready: review ? ready : undefined,
          draw() {
            events.push('draw ' + name)
          },
          dispose() {
            events.push('release ' + name)
          },
        }
      },
    },
    async () => empty,
  )
  return { engine, accept, reject, entered, events }
}

test('The active world stays drawable during a failed candidate check', async () => {
  const { engine, reject, entered, events } = reviewFixture()
  await engine.load(a)
  engine.seekFrame(216)
  engine.setFly(true)
  const pose = engine.manual
  const load = engine.load(b, true)
  await entered
  engine.draw()
  reject(new Error('rejected shader'))
  await assert.rejects(load, /rejected shader/)
  assert.equal(engine.world?.name, 'Boreal Reach')
  assert.equal(engine.manual, pose)
  assert.equal(engine.clock.time, 9)
  engine.draw()
  assert.deepEqual(events, [
    'draw Boreal Reach',
    'draw Boreal Reach',
    'release Solace Basin',
    'draw Boreal Reach',
  ])
  await engine.dispose()
})
test('A validated stage commits with the latest preserved clock and replaces the old stage once', async () => {
  const { engine, accept, entered, events } = reviewFixture()
  await engine.load(a)
  const load = engine.load(b, true)
  await entered
  engine.seekFrame(240)
  accept()
  assert.equal(await load, true)
  assert.equal(engine.clock.time, 10)
  assert.deepEqual(events, ['draw Boreal Reach', 'draw Solace Basin', 'release Boreal Reach'])
  await engine.dispose()
})
test('Superseding a stage during validation never publishes its results', async () => {
  const { engine, accept, entered, events } = reviewFixture()
  await engine.load(a)
  const load = engine.load(b, true)
  await entered
  await engine.load(a)
  accept()
  assert.equal(await load, false)
  assert.equal(engine.world?.name, 'Boreal Reach')
  assert.deepEqual(events, [
    'draw Boreal Reach',
    'draw Boreal Reach',
    'release Boreal Reach',
    'release Solace Basin',
  ])
  await engine.dispose()
})
test('Disposal joins asynchronous checks before releasing the renderer', async () => {
  const { engine, reject, entered, events } = reviewFixture()
  const load = engine.load(b)
  await entered
  const closing = engine.dispose()
  assert.deepEqual(events, [])
  assert.equal(engine.dispose(), closing)
  reject(new Error('disposed during check'))
  await closing
  assert.equal(await load, false)
  assert.deepEqual(events, ['release Solace Basin', 'release renderer'])
})

test('Ground following uses the committed bed, follows water, reprojects after edits and survives rollback', async () => {
  const mesh = (altitude: number) => ({
    positions: new Float32Array([
      -16000,
      altitude,
      -16000,
      16000,
      altitude,
      -16000,
      -16000,
      altitude,
      16000,
      16000,
      altitude,
      16000,
    ]),
    indices: new Uint32Array([0, 2, 1, 1, 2, 3]),
  })
  const { engine, frames } = setup(async (w) => ({ ...empty, terrain: mesh(w.terrain.relief) }))
  const source = JSON.parse(a)
  source.terrain.relief = 14
  source.water.level = 38
  assert.equal(engine.setTerrainFollow(true), false)
  await engine.load(JSON.stringify(source))
  assert.throws(() => engine.setTerrainFollow(true, NaN), RangeError)
  const oldView = engine.terrain!
  assert.equal(oldView.triangles, 2)
  assert.equal(oldView.bed(4, 3), 14)
  assert.equal(oldView.floor(4, 3), 38)
  engine.setTerrainFollow(true)
  assert.equal(engine.manual!.eye[1], 39.7)
  const [x, , z] = engine.manual!.eye
  engine.manual!.look(0, 1000)
  engine.manual!.move(1, 0, 0, 10)
  const [a1, b1, c1] = engine.manual!.eye
  assert.ok(Math.abs(Math.hypot(a1 - x, c1 - z) - 10) < 1e-8)
  assert.equal(b1, 39.7)
  engine.manual!.move(0, 0, 1, 6)
  assert.equal(engine.manual!.clearance, 7.7)
  source.terrain.relief = 100
  await engine.load(JSON.stringify(source), true)
  assert.equal(engine.manual!.eye[1], 107.7)
  assert.equal(frames.at(-1)!.pose.eye[1], 107.7)
  const kept = engine.manual
  const keptView = engine.terrain!
  assert.notEqual(keptView, oldView)
  source.name = 'Fail'
  source.terrain.relief = 200
  await assert.rejects(engine.load(JSON.stringify(source), true), /draw error/)
  assert.equal(engine.manual, kept)
  assert.equal(engine.terrain, keptView)
  assert.equal(engine.terrain!.floor(4, 3), 100)
  engine.manual!.move(1, 0, 0, 100000)
  assert.equal(engine.manual!.eye[1], 107.7)
  assert.equal(Math.max(Math.abs(engine.manual!.eye[0]), Math.abs(engine.manual!.eye[2])), 16000)
  engine.manual!.move(0, 0, -1, 20)
  assert.equal(engine.manual!.eye[1], 101)
  engine.setTerrainFollow(false)
  assert.equal(engine.manual!.clearance, undefined)
  engine.manual!.move(0, 0, 1, 20)
  assert.equal(engine.manual!.eye[1], 121)
  const direction = [engine.manual!.yaw, engine.manual!.pitch, engine.manual!.fov]
  engine.clock.play()
  assert.throws(() => engine.placeCamera(0, 0, NaN), RangeError)
  assert.throws(() => engine.placeCamera(16001, 0), RangeError)
  assert.throws(() => engine.placeCamera(0, Infinity), RangeError)
  assert.equal(engine.manual!.eye[1], 121)
  assert.equal(engine.placeCamera(-905, -201, 12), true)
  assert.equal(engine.clock.playing, false)
  assert.deepEqual(engine.manual!.eye, [-905, 112, -201])
  assert.deepEqual([engine.manual!.yaw, engine.manual!.pitch, engine.manual!.fov], direction)
  engine.seekFrame(0)
  assert.equal(engine.manual, undefined)
  await engine.dispose()
  assert.equal(engine.terrain, undefined)
  assert.equal(engine.placeCamera(0, 0), false)
  assert.equal(engine.setTerrainFollow(true), false)
})

test('Alpine stone-only edits replace the walking envelope atomically without changing the survey', async () => {
  const terrain = {
    positions: new Float32Array([
      -16000, 0, -16000, 16000, 0, -16000, -16000, 0, 16000, 16000, 0, 16000,
    ]),
    indices: new Uint32Array([0, 2, 1, 1, 2, 3]),
  }
  const world = JSON.parse(readFileSync('examples/studio/worlds/07-jungfrau.json', 'utf8'))
  let top = 4
  const { engine, frames } = setup(async () => ({
    ...empty,
    terrain,
    rocks: [
      {
        id: 'test',
        center: [3, top - 1, 7],
        scale: [3, 2, 4],
        tilt: 0,
        yaw: 0,
      },
    ],
  }))
  await engine.load(JSON.stringify(world))
  engine.placeCamera(3, 7)
  const before = engine.terrain!
  const eye = (y: number) => assert.ok(Math.abs(engine.manual!.eye[1] - y) < 1e-7)
  eye(4 - 0.34 + 1.7)
  assert.equal(before.bed(3, 7), 0)
  assert.equal(before.floor(3, 7), 0)
  assert.equal(before.walking(3, 7), 4 - 0.34)
  top = 6
  await engine.load(JSON.stringify(world), true)
  const after = engine.terrain!
  assert.notEqual(before, after)
  assert.equal(before.walking(3, 7), 4 - 0.34)
  assert.equal(after.walking(3, 7), 6 - 0.34)
  assert.equal(after.floor(3, 7), 0)
  eye(6 - 0.34 + 1.7)
  assert.deepEqual(frames.at(-1)!.pose.eye, engine.manual!.eye)
  top = 12
  world.name = 'Fail'
  await assert.rejects(engine.load(JSON.stringify(world), true), /draw error/)
  assert.equal(engine.terrain, after)
  eye(6 - 0.34 + 1.7)
  engine.setTerrainFollow(false)
  engine.setTerrainFollow(true, 2.3)
  eye(6 - 0.34 + 2.3)
  engine.placeCamera(250, -300)
  eye(1.7)
  await engine.dispose()
})

test('Only successfully drawn frames reach UI, including the first frame. Replacement failure keeps the prior world', async () => {
  const { engine, frames } = setup()
  const shown: Frame[] = []
  const generations: number[] = []
  const errors: string[] = []
  engine.subscribeFrame(
    () => {
      throw Error('broken HUD')
    },
    (error) => errors.push(error.code),
  )
  const stop = engine.subscribeFrame(({ frame, generation }) => {
    shown.push(frame)
    generations.push(generation)
  })
  assert.equal(await engine.load(a), true)
  assert.equal(shown[0], frames[0])
  const epoch = generations[0]
  engine.clock.seek(5)
  engine.draw()
  assert.equal(shown.at(-1), frames.at(-1))
  assert.equal(generations.at(-1), epoch)
  const first = engine.world
  await assert.rejects(engine.load({ ...first!, name: 'Fail' }), /draw error/)
  assert.equal(engine.world, first)
  assert.ok(generations.every((g) => g === epoch))
  assert.equal(await engine.load(b), true)
  assert.equal(generations.at(-1), epoch + 1)
  assert.equal(errors.length, shown.length)
  assert.ok(errors.every((code) => code === 'delivery.frame'))
  stop()
  const n = shown.length
  engine.draw()
  assert.equal(shown.length, n)
  await engine.dispose()
  assert.equal(engine.displayed, undefined)
  assert.throws(() => engine.subscribeFrame(() => {}))
})

test('Live inputs, denials and branches share the rendered cursor and export replayable data', async () => {
  const { bind, component, entity, when, event, ref, emit, reject, increment, game, replayFrames } =
    await import('../packages/engine/src/composition/index')
  const { engine, frames } = setup()
  const source = JSON.parse(a)
  const signal = ref('lamp', 'light')
  source.simulation = {
    game: game(
      entity(
        'lamp',
        component('light', 0),
        when(event('raise'), increment('light', 0.125), emit('lit')),
        when(event('blocked'), reject('door.closed')),
      ),
    ),
    bindings: [bind('render.exposure', signal)],
    inputs: [{ at: 1, event: 'raise' }],
  }
  const before = engine.trySend('raise')
  assert.equal(!before.ok && before.error.code, 'runtime.unavailable')
  await engine.load(source)
  const initial = frames.at(-1)!.render.exposure
  engine.seekFrame(24)
  assert.equal(engine.read(signal), 0.125)
  assert.equal(engine.trySend('raise', 2, 'lamp').ok, true)
  const blocked = engine.trySend('blocked')
  assert.equal(!blocked.ok && blocked.error.kind, 'rejection')
  assert.equal(engine.trySend('raise', NaN).ok, false)
  assert.equal(engine.trySend('missing').ok, false)
  engine.seekFrame(48)
  assert.equal(engine.trySend('raise').ok, true)
  engine.draw()
  assert.equal(frames.at(-1)!.render.exposure, initial + 0.375)
  assert.equal(engine.frameAt(24).render.exposure, initial + 0.25)
  assert.equal(engine.read(signal), 0.375)
  const inputs = engine.recording()
  assert.deepEqual(
    inputs.map((r) => r.event),
    ['raise', 'raise', 'blocked', 'raise'],
  )
  const history = [...replayFrames(source.simulation.game, { inputs, through: 2 })]
  assert.deepEqual(
    history.flatMap((x) => x.outputs).map((o) => o.name),
    ['lit', 'lit', 'lit'],
  )
  assert.equal(history.find((r) => r.error)?.error?.code, 'door.closed')
  engine.seekFrame(0)
  engine.draw()
  assert.equal(engine.read(signal), 0)
  engine.seekFrame(48)
  assert.equal(engine.read(signal), 0.375)
  engine.seekFrame(24)
  assert.equal(engine.trySend('blocked').ok, false)
  engine.seekFrame(48)
  assert.equal(engine.read(signal), 0.25)
  assert.equal(engine.recording().at(-1)?.event, 'blocked')
  assert.equal(engine.restartSimulation().ok, true)
  assert.equal(engine.clock.time, 0)
  assert.equal(engine.read(signal), 0)
  assert.deepEqual(engine.recording(), source.simulation.inputs)
  await engine.load({ ...source, simulation: { ...source.simulation, enabled: false } })
  const disabled = engine.trySend('raise')
  assert.equal(!disabled.ok && disabled.error.code, 'runtime.unavailable')
  await engine.dispose()
  assert.deepEqual(engine.recording(), [])
})

test('Committed live and delayed outputs reach scoped receivers once, silent seeks never replay a device action', async () => {
  const {
    component,
    entity,
    when,
    event,
    increment,
    emit,
    sequence,
    wait,
    game,
    seconds,
    fail,
    ref,
    atomic,
  } = await import('../packages/engine/src/composition')
  const { engine } = setup()
  const source = JSON.parse(a)
  source.simulation = {
    game: game(
      entity(
        'gong',
        component('count', 0),
        when(
          event('ring'),
          sequence(increment('count', 1), emit('sound'), wait(seconds(1)), emit('tail')),
        ),
        when(event('break'), sequence(emit('committed'), fail('bell.broken'))),
        when(event('cancel'), atomic(sequence(emit('discarded'), fail('bell.broken')))),
      ),
    ),
    bindings: [],
  }
  await engine.load(source)
  const log: string[] = []
  const end = engine.subscribeOutput((out) => log.push(out.name))
  assert.equal(engine.trySend('ring').ok, true)
  assert.equal(engine.trySend('break').ok, false)
  assert.equal(engine.trySend('cancel').ok, false)
  engine.frameAt(30)
  assert.deepEqual(log, ['sound', 'committed'])
  engine.clock.play()
  engine.clock.advance(1.1)
  engine.draw()
  engine.draw()
  assert.deepEqual(log, ['sound', 'committed', 'tail'])
  engine.seekFrame(0)
  engine.draw()
  engine.seekFrame(40)
  engine.draw()
  assert.deepEqual(log, ['sound', 'committed', 'tail'])
  const stop = engine.subscribeOutput(() => {
    throw Error('device unavailable')
  })
  const failed = engine.trySend('ring')
  assert.equal(!failed.ok && failed.error.code, 'delivery.failed')
  assert.equal(!failed.ok && failed.error.context.committed, true)
  assert.equal(engine.read(ref('gong', 'count')), 2)
  stop()
  assert.deepEqual(log, ['sound', 'committed', 'tail', 'sound'])
  await engine.load(source)
  assert.ok(engine.trySend('ring').ok)
  assert.equal(log.length, 4)
  end()
  await engine.dispose()
})

test('Hot material edits preserve the active cursor and receivers until simulation inputs actually change', async () => {
  const { game, entity, component, when, event, increment, emit, ref } =
    await import('../packages/engine/src/composition')
  const lamp = ref('lamp', 'on')
  const document = JSON.parse(a)
  document.simulation = {
    game: game(
      entity('lamp', component('on', 0), when(event('switch'), increment('on', 1), emit('prompt'))),
    ),
    bindings: [],
  }
  const { engine } = setup()
  const prepare = engine.renderer.prepare
  engine.renderer.prepare = (...args) => ({
    ...prepare(...args),
    canReuse: (world) => world.name !== 'Fail',
  })
  await engine.load(document)
  const epoch = engine.displayed!.generation
  const messages: string[] = []
  engine.subscribeOutput((out) => messages.push(out.name))
  assert.ok(engine.trySend('switch').ok)
  document.render.exposure = 1.2
  await engine.load(JSON.stringify(document), true)
  assert.equal(engine.read(lamp), 1)
  assert.equal(engine.recording().length, 1)
  assert.ok(engine.trySend('switch').ok)
  await assert.rejects(engine.load({ ...document, name: 'Fail' }, true), /draw error/)
  document.render.bloom = 0.05
  assert.ok(engine.update(document))
  engine.draw()
  assert.equal(engine.read(lamp), 2)
  assert.equal(engine.displayed!.generation, epoch)
  assert.ok(engine.trySend('switch').ok)
  assert.deepEqual(messages, ['prompt', 'prompt', 'prompt'])
  document.simulation.inputs = [{ at: 0, event: 'switch' }]
  assert.ok(engine.update(document))
  engine.draw()
  assert.equal(engine.displayed!.generation, epoch + 1)
  assert.equal(engine.read(lamp), 1)
  assert.equal(engine.recording().length, 1)
  assert.ok(engine.trySend('switch').ok)
  assert.equal(messages.length, 3)
  await engine.dispose()
})

test('Authored denials reach the frame, gameplay diagnostics and rendered exposure without cancelling a world load', async () => {
  const { bind, entity, component, when, event, increment, game, reject, emit, ref, cue, seconds } =
    await import('../packages/engine/src/composition')
  const { engine, frames } = setup()
  const source = JSON.parse(a)
  const lamp = ref('Lamp', 'light')
  source.simulation = {
    game: game(
      entity(
        'Lamp',
        component('light', 0),
        when(event('off'), reject('lamp.off')),
        when(event('raise'), increment('light', 0.125), emit('lit')),
      ),
    ),
    bindings: [bind('render.exposure', lamp)],
    inputs: [
      cue(seconds(0), 'off'),
      cue(seconds(0), 'raise'),
      cue(seconds(1), 'off'),
      cue(seconds(1), 'raise'),
    ],
  }
  await engine.load(source)
  const initial = source.render.exposure
  assert.equal(frames.at(-1)!.render.exposure, initial + 0.125)
  assert.equal(engine.inspectSimulation()!.diagnostics.total, 1)
  const seen: string[] = []
  const stop = engine.subscribeSimulationError((e, handled) => seen.push(handled + '.' + e.code))
  engine.subscribeOutput((o) => seen.push(o.name))
  engine.clock.play()
  engine.clock.advance(1)
  engine.draw()
  assert.deepEqual(seen, ['unhandled.lamp.off', 'lit'])
  const report = engine.inspectSimulation()!.diagnostics
  assert.equal(report.total, 2)
  assert.equal(frames.at(-1)!.render.exposure, initial + 0.25)
  assert.equal(engine.frameAt(0).render.exposure, initial + 0.125)
  assert.deepEqual(engine.inspectSimulation()!.diagnostics, report)
  assert.equal(engine.read(lamp), 0.25)
  assert.equal(seen.length, 2)
  await engine.load(source)
  engine.clock.play()
  engine.clock.advance(1)
  engine.draw()
  assert.equal(seen.length, 2)
  stop()
  stop()
  await engine.dispose()
  assert.throws(() => engine.subscribeSimulationError(() => {}))
})

test('Disposing or replacing a live world from a simulation receiver cannot tear down part of the running frame', async () => {
  const { game, entity, when, event, emit, asIssue } = await import('../packages/engine/src/composition')
  const { engine, events } = setup()
  const source = JSON.parse(a)
  source.simulation = { game: game(entity('Radio', when(event('ping'), emit('ring')))), bindings: [] }
  await engine.load(source)
  const shown = engine.displayed!
  const failures: string[] = []
  const stop = engine.subscribeOutput(() => {
    for (const task of [() => engine.dispose(), () => engine.update(source)]) {
      try {
        task()
      } catch (e) {
        failures.push(asIssue(e).code)
      }
    }
  })
  assert.ok(engine.trySend('ping').ok)
  assert.deepEqual(failures, ['timeline.reentrant', 'timeline.reentrant'])
  assert.equal(engine.displayed, shown)
  assert.deepEqual(events, ['prepare Boreal Reach', 'draw Boreal Reach'])
  stop()
  assert.ok(engine.trySend('ping').ok)
  engine.draw()
  await engine.dispose()
  assert.deepEqual(events.slice(-3), ['draw Boreal Reach', 'free Boreal Reach', 'closed'])
})

test('Recording revision distinguishes a stored denial from an unbound attempt, seeks and same-size replacements', async () => {
  const { entity, component, when, event, ref, reject, emit, increment, game } =
    await import('../packages/engine/src/composition/index')
  const { engine } = setup()
  const source = JSON.parse(a)
  source.simulation = {
    game: game(
      entity(
        'Bell',
        component('hits', 0),
        when(event('hit'), increment('hits', 1), emit('ring')),
        when(event('blocked'), reject('bell.busy')),
      ),
    ),
    bindings: [],
    inputs: [{ at: 1, event: 'hit' }],
  }
  try {
    await engine.load(source)
    const heard: number[] = []
    engine.subscribeOutput(() => heard.push(engine.recordingRevision))
    assert.equal(engine.recordingRevision, 0)
    engine.seekFrame(48)
    assert.equal(engine.read(ref('Bell', 'hits')), 1)
    assert.equal(engine.recordingRevision, 0)
    assert.ok(engine.trySend('hit').ok)
    assert.deepEqual(heard, [1])
    engine.seekFrame(24)
    assert.equal(engine.trySend('missing').ok, false)
    assert.equal(engine.trySend('hit', NaN).ok, false)
    assert.equal(engine.recordingRevision, 1)
    assert.equal(engine.recording().at(-1)?.at, 2)
    assert.equal(engine.trySend('blocked').ok, false)
    assert.equal(engine.recordingRevision, 2)
    assert.equal(engine.recording().length, 2)
    assert.equal(engine.recording().at(-1)?.at, 1)
    assert.equal(engine.recording().at(-1)?.event, 'blocked')
    engine.seekFrame(72)
    engine.draw()
    assert.equal(engine.read(ref('Bell', 'hits')), 1)
    assert.equal(engine.recordingRevision, 2)
    await engine.load({ ...source, name: 'Chimes' }, true)
    assert.equal(engine.recordingRevision, 2)
    assert.ok(engine.restartSimulation().ok)
    assert.equal(engine.recordingRevision, 3)
    assert.deepEqual(engine.recording(), source.simulation.inputs)
    await engine.load(source)
    assert.equal(engine.recordingRevision, 0)
  } finally {
    await engine.dispose()
  }
})

test('An owner revoking an in-flight load retains the live clock, frame, recording and stage', async () => {
  const { engine, accept, entered, events } = reviewFixture()
  await engine.load(a)
  engine.seekFrame(24)
  engine.draw()
  const active = engine.displayed
  const clock = engine.clock
  const inputs = engine.recording()
  let current = true
  const load = engine.load(b, { frame: 0 }, () => current)
  await entered
  current = false
  accept()
  assert.equal(await load, false)
  assert.equal(engine.displayed, active)
  assert.equal(engine.clock, clock)
  assert.deepEqual(engine.recording(), inputs)
  assert.deepEqual(events, ['draw Boreal Reach', 'draw Boreal Reach', 'release Solace Basin'])
  assert.equal(await engine.load(b, true, () => false), false)
  await engine.dispose()
})

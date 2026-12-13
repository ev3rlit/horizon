import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { Runtime, type Renderer, type Compiler } from '../src/engine/runtime'
import type { Frame } from '../src/engine/time'
import type { Geometry } from '../src/engine/compile'
const a = readFileSync('worlds/01-boreal.json', 'utf8')
const b = readFileSync('worlds/02-solace.json', 'utf8')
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
  const source = readFileSync('worlds/03-krossa.json', 'utf8')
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
test('A locked walk uses the active surface, survives failures and releases on lateral input, seeks and world changes', async () => {
  const source = JSON.parse(readFileSync('worlds/03-krossa.json', 'utf8'))
  source.water = null
  source.terrain.elevation.biome = 'grassland'
  source.terrain.elevation.trail = {
    points: [
      [0, 0],
      [0, 10],
      [0, 35],
    ],
    width: 2,
    depth: 0.13,
  }
  const flat = {
    positions: new Float32Array([
      -16000, 10, -16000, 16000, 10, -16000, -16000, 10, 16000, 16000, 10, 16000,
    ]),
    indices: new Uint32Array([0, 2, 1, 1, 2, 3]),
  }
  const { engine } = setup(async () => ({ ...empty, terrain: flat }))
  assert.equal(engine.followTrail(true), false)
  await engine.load(JSON.stringify(source))
  engine.placeCamera(1, 6)
  assert.ok(engine.followTrail(true))
  assert.ok(Math.abs(engine.onTrail!.station - 6) < 1e-8)
  engine.moveCamera(1, 0, 0, 10)
  assert.deepEqual(engine.manual!.eye, [0, 11.7, 16])
  const old = engine.onTrail
  await assert.rejects(engine.load(JSON.stringify({ ...source, name: 'Fail' }), true))
  assert.deepEqual(engine.onTrail, old)
  engine.moveCamera(1, 1, 0, 3)
  assert.equal(engine.onTrail, undefined)
  assert.equal(engine.manual!.clearance, 1.7)
  assert.ok(engine.placeOnTrail(4, true, 1.9))
  engine.moveCamera(1, 0, 0, 3)
  assert.deepEqual(engine.manual!.eye, [0, 11.9, 1])
  engine.seekFrame(0)
  assert.equal(engine.onTrail, undefined)
  assert.equal(engine.manual, undefined)
  engine.placeOnTrail(12)
  engine.setTerrainFollow(false)
  assert.equal(engine.onTrail, undefined)
  engine.placeOnTrail(12)
  engine.placeCamera(300, 300)
  assert.equal(engine.onTrail, undefined)
  engine.placeOnTrail(12)
  await engine.load(a)
  assert.equal(engine.onTrail, undefined)
  assert.equal(engine.followTrail(true), false)
  assert.equal(engine.placeOnTrail(10), false)
  await engine.dispose()
})

test('Sculpting at a station rebinds the locked view transactionally and never follows a moved centreline by accident', async () => {
  const doc = JSON.parse(readFileSync('worlds/06-skye.json', 'utf8'))
  const e = doc.terrain.elevation
  e.trail.points = [
    [0, 0],
    [0, 100],
  ]
  let y = 16
  const { engine } = setup(async () => ({
    ...empty,
    terrain: {
      positions: new Float32Array([
        -16000,
        y,
        -16000,
        16000,
        y,
        -16000,
        -16000,
        y,
        16000,
        16000,
        y,
        16000,
      ]),
      indices: new Uint32Array([0, 2, 1, 1, 2, 3]),
    },
  }))
  await engine.load(JSON.stringify(doc))
  engine.placeOnTrail(36, true, 2.25)
  const first = engine.manual!
  first.look(-75, 30)
  first.fov = 75
  y = 23
  e.outcrops[0].rise += 1
  await assert.rejects(engine.load(JSON.stringify({ ...doc, name: 'Fail' }), true))
  assert.equal(engine.manual, first)
  assert.equal(engine.manual!.eye[1], 18.25)
  await engine.load(JSON.stringify(doc), true)
  assert.deepEqual(engine.onTrail, { station: 36, reverse: true, length: 100 })
  const view = engine.manual!
  assert.notEqual(view, first)
  assert.equal(view.yaw, first.yaw)
  assert.equal(view.pitch, first.pitch)
  assert.equal(view.fov, 75)
  assert.deepEqual(view.eye, [0, 25.25, 36])
  engine.moveCamera(1, 0, 0, 7)
  assert.deepEqual(view.eye, [0, 25.25, 29])
  e.trail.points[0][0] = 52
  await engine.load(JSON.stringify(doc), true)
  assert.equal(engine.onTrail, undefined)
  assert.deepEqual(engine.manual!.eye, [0, 25.25, 29])
  await engine.dispose()
})

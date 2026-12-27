/// <reference lib="es2024.promise" />
// A recording-device fixture, with the same shared sky and two-view boundary as valley.
import assert from 'node:assert/strict'
import { z } from 'zod'
import { frequency, library, defineFeature } from '../../packages/engine/src/composition/index'
import { cadence } from '../../packages/engine/src/signals/index'
import { range } from '../../packages/engine/src/units/index'
import { compile, fields, inputs, list } from '../../packages/engine/src/operation/index'
import { bindWorldOperation } from '../../packages/engine/src/worlds/index'
import {
  cycle,
  extent,
  feature,
  input as slot,
  lifetime,
  pass,
  read,
  render,
  texture,
  update,
  f32,
  vec3f,
  write,
  type RenderPort,
  type RenderingSource,
} from '../../packages/rendering/src/index'
import { createRecordingDevice } from '../../packages/rendering/src/backend'
import { rasterFeature, groundOf, sampleRaster } from '../../packages/rendering/src/features/index'
import {
  createRenderer,
  sceneHost,
  type RenderWorld,
  type Camera,
} from '../../packages/rendering/src/host/index'
import {
  linkRendering,
  openPresentation,
  type PresentationRequest,
  type PresentedFrame,
} from '../../packages/rendering/src/integration/index'
import { cameraValues, projectPoint } from '../../packages/rendering/src/scene/camera'
import { fault } from '../../packages/rendering/src/ir/fault'
import {
  take,
  input,
  heights,
  ford,
  effects,
  type State,
  type Commit,
  type Effect,
  type runFord,
} from './ford-execution'
const clock = cadence('sim', frequency(120))
const { ground, sky } = input
const size = ground.rowMm.length
const expectedSurface = [ground.revision, ground.levelRevision, ground.maskRevision]
const data = { wind: z.number(), tick: z.number(), wet: z.number(), depth: z.number() }
const values = inputs(data)
const plan = take(
  compile(
    fields({
      wind: list(values.wind, 0, 0),
      capture: values.tick,
      wet: values.wet,
      surface: list(values.depth, ground.levelMm / 1000, 0),
    }),
    { inputs: data },
  ),
)
const coords = ['x', 'y', 'z']
const specifications: Record<string, RenderPort> = {}
function port(
  id: string,
  unit: 'm' | 'm/s' | 'ratio' | 'normalized',
  components: string[],
  raster = false,
) {
  specifications[id] = {
    id,
    quantity: id,
    components,
    port: {
      direction: 'both',
      range: unit === 'normalized' ? range(0, 1) : range(unit, -1000, 1000),
      clock,
      space: 'ford',
    },
    ...(raster && { domain: { space: ford, axes: ['x', 'z'] } }),
  }
}
port('bed', 'm', ['height'], true)
port('wind', 'm/s', coords)
port('capture', 'ratio', ['tick'])
port('wet', 'normalized', ['moisture'])
port('surface', 'm', ['depth', 'level', 'reserved'])
for (const id of Object.keys(input.wheelsMm))
  port(id + 'Mask', 'normalized', ['inside', 'contact', 'deep'])
for (const id of Object.keys(input.wheelsMm)) port(id, 'm', coords)
const source: RenderingSource = {
  kind: 'rendering.source',
  version: 1,
  id: 'ford',
  program: { version: 1, compose: [{ use: 'test.ford@1', options: {} }] },
  bindings: Object.keys(specifications).map((id) => ({
    kind: id === 'bed' ? 'raster' : 'input',
    source: id,
    target: id,
    sample: 'hold',
  })),
}
const calls = library({
  'test.ford@1': defineFeature(z.strictObject({}), () =>
    render.define(
      'ford',
      rasterFeature('bed', { size: [size, size], precision: 'full' }),
      feature(
        'ford.sample',
        { category: 'debug', description: 'Inspect the field and contact inputs in one view.' },
        cycle('sky.make', { update: update.frequency(sky.hz), parts: sky.parts }),
        texture('sky.color', {
          format: 'rgba16float',
          size: extent.fixed(16, 16),
          lifetime: lifetime.persistent('world'),
        }),
        pass.image('sky.draw', {
          cycle: 'sky.make',
          writes: [write('sky.color', { as: 'color' })],
          uniforms: {
            wind: vec3f(slot('wind')),
            captured: f32(slot('capture')),
            humidity: f32(slot('wet')),
          },
          program:
            'fn kernel(id: vec3u) -> Out { return Out(vec4f(u.wind.x, u.captured, u.humidity, 1.0)); }',
        }),
        texture('display.color', {
          format: 'rgba8unorm',
          size: extent.output(),
          lifetime: lifetime.frame(),
        }),
        pass.image('display.draw', {
          reads: [read('sky.color', { as: 'sky' }), read('bed', { as: 'height' })],
          writes: [write('display.color', { as: 'color' })],
          uniforms: {
            fl: vec3f(slot('FL')),
            fr: vec3f(slot('FR')),
            rl: vec3f(slot('RL')),
            rr: vec3f(slot('RR')),
            moisture: f32(slot('wet')),
            water: vec3f(slot('surface')),
            splash: vec3f(slot('splash')),
            exitPoint: vec3f(slot('exitPoint')),
            flMask: vec3f(slot('FLMask')),
            frMask: vec3f(slot('FRMask')),
            rlMask: vec3f(slot('RLMask')),
            rrMask: vec3f(slot('RRMask')),
          },
          program: `fn kernel(id: vec3u) -> Out {
 let bed = textureLoad(height, vec2i(id.xy % vec2u(9)), 0).x;
 let pose = (u.fl + u.fr + u.rl + u.rr) * 0.25;
 return Out(vec4f(pose.x + bed, u.water.x + u.splash.y + u.moisture + u.exitPoint.y + dot(u.flMask + u.frMask, u.rlMask + u.rrMask), textureLoad(sky, vec2i(id.xy), 0).x, 1.0));
 }`,
        }),
        pass.present('output', { from: 'display.color' }),
      ),
    ),
  ),
})

const base: RenderWorld = {
  id: 'fixture',
  revision: 0,
  meshes: [],
  textures: [],
  surfaces: [],
  instances: [],
  lights: [],
  environment: {},
}
const near = (a: number, b: number, tolerance = 1e-6) =>
  assert.ok(Math.abs(a - b) <= tolerance, a + ' vs ' + b)
export type Failure = { stage: string; unknown: boolean }

export async function displayFor(first: Commit, owner?: ReturnType<typeof runFord>, compute = true) {
  const device = createRecordingDevice({ compute })
  const link = take(
    linkRendering(
      source,
      calls,
      { inputs: specifications, outputs: specifications },
      device.capabilities,
    ),
  )
  const { scope } = first
  const op = bindWorldOperation(scope, plan, (current: () => Commit) => ({
    inputs: {
      tick: () => current().tick,
      wind: () => current().state.weather[2],
      wet: () => current().state.weather[1],
      depth: () => (current().state.wheels[0][4] ?? 0) / 1000,
    },
  }))
  const unread = owner?.unread.slice() ?? []
  const binding = take(
    link.open<State>({
      scope,
      clock: 'sim',
      provider: {
        read(commit) {
          const r = op.read(commit)
          if (!r.ok) return r
          const wheels = Object.fromEntries(
            commit.state.wheels.map(([id, x, z, y]) => [id, [x / 1000, y / 1000, z / 1000]]),
          )
          const masks = Object.fromEntries(
            commit.state.wheels.map(([id, , , , depth, deep]) => [
              id + 'Mask',
              [Number(depth !== null), Number((depth ?? 0) > 0), Number(deep)],
            ]),
          )
          return { ok: true, value: { ...r.value, ...wheels, ...masks, bed: heights } }
        },
        dispose: () => op.dispose(),
      },
    }),
  )
  let latest = first
  function publish(c: Commit, events: Effect[] = [], actual = expectedSurface) {
    assert.deepEqual(c.state.ground, actual, 'surface revision mismatch')
    const old = unread.length
    if (c.tick !== latest.tick) {
      // Validate before publishing. A missing event cannot be repaired after both views accept.
      assert.equal(events.length, c.state.events.length, 'feedback mismatch')
      assert.deepEqual(events, effects(c), 'feedback mismatch')
      for (const event of events) {
        assert.deepEqual(event.source.scope, c.scope, 'feedback mismatch')
        assert.equal(event.source.at, c.at, 'feedback mismatch')
      }
      unread.push(...events)
    }
    const result = binding.publish(c)
    if (!result.ok) unread.length = old
    else latest = c
    return take(result)
  }
  publish(first)
  // The feedback cursor belongs to the display group, even if the producer does not move.
  let splash: readonly number[] = [0, 0, 0],
    exitPoint: readonly number[] = [0, 0, 0]
  const renderer = createRenderer({
    device,
    modules: [
      sceneHost(),
      ...binding.modules,
      { id: 'feedback', inputs: { splash: () => splash, exitPoint: () => exitPoint } },
    ],
  })
  const pinned = () => take(binding.pin())
  const camera = (c: Commit, eye: number): Camera => ({
    position: [c.state.wheels.reduce((sum, w) => sum + w[1], 0) / 4000 + eye * 0.064, 1.2, 6],
    rotation: [0, 0, 0, 1],
    near: 0.1,
    fov: Math.PI / 3,
  })
  const views = await Promise.all(
    input.views.map((id, i) =>
      renderer.view({
        id,
        document: link.document,
        world: pinned().apply(base),
        size: [16, 16],
        camera: camera(first, i),
        cycleBudget: 1,
      }),
    ),
  )
  const display = take(openPresentation({ id: 'fordDisplay', generation: scope.generation }, binding))
  const attempts: { stage: string; status: string; frame: number }[] = []
  const accepted: Effect[] = []
  const begin = device.begin.bind(device)
  let fail: Failure | undefined
  let order: string[] = []
  let viewIndex = 0
  let captured = -1,
    visible = -1
  const uniforms: Record<string, readonly number[]>[] = []
  device.begin = (frame) => {
    const offset = device.commands.length
    const encoder = begin(frame)
    return {
      ...encoder,
      submit() {
        const draws = device.commands.slice(offset).filter((x) => x.kind === 'raster')
        const shared = draws.some((r) => r.label === 'sky.draw')
        const stage = shared ? 'S' : order[viewIndex]
        const fields = Object.assign(
          {},
          ...draws.flatMap((r) =>
            r.batches.flatMap((b) =>
              b.bindings.flatMap((u) => (u.kind === 'uniform' && u.values ? [u.values] : [])),
            ),
          ),
        )
        if (fail?.stage === stage) {
          const { unknown } = fail
          fail = undefined
          attempts.push({ stage, frame, status: unknown ? 'unknown' : 'rejected' })
          if (unknown) throw Error('unconfirmed submission')
          throw fault('frameDropped', [stage], 'injected before submission')
        }
        encoder.submit()
        attempts.push({ stage, frame, status: 'accepted' })
        if (!shared) viewIndex++
        uniforms.push(fields)
      },
    }
  }
  let previous: number | undefined
  let active:
    | {
        request: PresentationRequest
        c: Commit
        pub: number
        events: Effect[]
        index: number
        submitted: number
        done: boolean
      }
    | undefined
  const settled = () => !active || active.done
  const detach = owner?.attach(settled)
  async function request(seq: number, budget: number, c = latest, reverse = false) {
    if (active && !active.done) throw Error('unresolved frame')
    const pin = pinned()
    assert.deepEqual([pin.stamp.scope, pin.stamp.at, pin.tick], [c.scope, c.at, c.tick], 'wrong pin')
    const bed = pin.raster('bed')
    const h = groundOf(bed, { filter: 'linear' })
    for (const [, x, z, y] of c.state.wheels) {
      near(sampleRaster(bed, x / 1000, z / 1000), y / 1000)
      near(h.height(x / 1000, z / 1000), y / 1000)
    }
    exitPoint = unread.find((e) => e.event[1] === 'leave')?.location ?? [0, 0, 0]
    splash = unread.find((e) => e.event[1] === 'enter')?.location ?? [0, 0, 0]
    const time = c.at / 1e6,
      delta = previous === undefined ? 0 : time - previous
    for (const [i, v] of views.entries()) {
      const eye = camera(c, i)
      const { values } = cameraValues(eye, {
        frame: seq,
        time,
        delta,
        render: [16, 16],
        output: [16, 16],
        jitter: false,
        previous: null,
      })
      for (const [, x, z, y] of c.state.wheels) {
        const p = projectPoint(values, [x / 1000, y / 1000, z / 1000], 'stableViewProjection')
        const d = 6 - z / 1000,
          k = Math.sqrt(3) / (2 * d)
        near(p.uv[0], 0.5 + (x / 1000 - eye.position[0]) * k, 1e-9)
        near(p.uv[1], 0.5 + (1.2 - y / 1000) * k, 1e-9)
        near(p.depth, 0.1 / d, 1e-9)
      }
      await v.update({ camera: eye })
    }
    const list = reverse ? [...views].reverse() : views
    order = list.map((v) => v.id)
    viewIndex = 0
    const request = {
      seq,
      views: list,
      cycleBudget: budget,
      committedThrough: c.at,
      time,
      delta,
      world: base,
    }
    active = {
      request,
      c,
      pub: pin.stamp.revision,
      events: unread.slice(),
      index: uniforms.length,
      submitted: attempts.length,
      done: false,
    }
    return request
  }
  async function submit(inject?: Failure) {
    const a = active!
    fail = inject
    const result = await display.render(a.request)
    if (!result.ok) return result
    if (!a.done) {
      owner?.consume(a.events)
      accepted.push(...unread.splice(0, a.events.length))
      previous = a.request.time
      a.done = true
    }
    return result
  }
  function report(shown: PresentedFrame) {
    const a = active!
    const { seq } = a.request
    assert.equal(shown.inputTick, a.c.tick)
    assert.deepEqual(shown.group.views, order)
    assert.deepEqual(shown.inputStamp, {
      scope: a.c.scope,
      clock: 'sim',
      at: a.c.at,
      revision: a.pub,
      source: ['published'],
    })
    const sky = shown.group.cycles.find((c) => c.id === 'sky.make')!
    const actual = uniforms.slice(a.index)
    const stages = attempts.slice(a.submitted).filter((x) => x.status === 'accepted')
    assert.deepEqual(
      shown.group.submissions.map(({ view, owner, submission }) => ({ view, owner, submission })),
      stages.map(({ stage, frame }) => ({
        view: stage === 'S' ? null : stage,
        owner: stage === 'S' ? null : stage,
        submission: frame,
      })),
    )
    assert.deepEqual(
      stages.map((x) => x.stage),
      [...(sky.parts ? ['S'] : []), ...order],
    )
    if (sky.parts) {
      const { captured: sample, wind } = actual[0]
      captured = sample[0]
      // The incomplete job must retain the very first sample, even on intermediate parts.
      const origin = seq === 0 ? a.c.tick : seq <= 6 ? 15 : seq <= 10 ? 30 : 119
      assert.equal(captured, origin)
      if (sky.completed === seq) visible = captured
      const [, , wet, speed] = input.weather.findLast(([t]) => t <= Math.round((captured * 1e6) / 120))!
      near(actual[0].humidity[0], wet)
      near(wind[0], speed)
    }
    const location = a.events.find((e) => e.event[1] === 'enter')?.location ?? [0, 0, 0]
    for (const fields of actual.slice(-2)) {
      for (const [id, x, z, y, depth, deep] of a.c.state.wheels) {
        assert.deepEqual(Array.from(fields[id.toLowerCase() + 'Mask']), [
          Number(depth !== null),
          Number((depth ?? 0) > 0),
          Number(deep),
        ])
        const [px, py, pz] = fields[id.toLowerCase()]
        near(px, x / 1000)
        near(py, y / 1000)
        near(pz, z / 1000)
      }
      near(fields.moisture[0], a.c.state.weather[1])
      near(fields.water[0], (a.c.state.wheels[0][4] ?? 0) / 1000)
      near(fields.water[1], ground.levelMm / 1000)
      location.forEach((x, i) => near(fields.splash[i], x))
      const leave = a.events.find((e) => e.event[1] === 'leave')?.location ?? [0, 0, 0]
      leave.forEach((x, i) => near(fields.exitPoint[i], x))
    }
    return {
      row: [
        seq,
        shown.inputTick,
        a.pub,
        sky.parts,
        sky.charged,
        sky.part,
        sky.completed,
        visible,
        stages.length,
      ],
      captured,
      stages,
      events: a.events,
      uniforms: actual,
      completion: 'recorded-only',
    }
  }
  return {
    publish,
    pinned,
    request,
    submit,
    report,
    attempts,
    accepted,
    display,
    unread,
    close() {
      detach?.()
      display.dispose()
      renderer.dispose()
      binding.dispose()
      assert.deepEqual(device.live, [])
      device.dispose()
    },
  }
}

import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import * as r from '@everlight/rendering/representation'
import * as observation from 'everlight-engine/observation'
import * as physics from '../../engine/src/physics'
import { quantity } from 'everlight-engine/units'
import { render, feature, pass, read, write } from '../src'
import { ok, type Result, operation } from '../src/engine'
import { frame, bilinearResolve, simpleToneMap, present } from '../src/features'
import { createRenderer } from '../src/host'
import { createRecordingDevice } from '../src/device/recording'
import {
  createWorldBinding,
  openPresentation,
  frameEvidence,
  createDisplayGroup,
} from '../src/integration'
import { fault } from '../src/ir/fault'
import { setup, world } from './host-kit'

const take = <T>(r: Result<T>) => {
  if (!r.ok) throw Error(JSON.stringify(r.error))
  return r.value
}
const scope = { id: 'grove', generation: 1 }
const budget = { deviceBytes: 1 << 20 }
const domain = { id: 'crown', measure: 'projected', direction: [0, -1, 0], basis: 'local', band: 'leaf' }
const project = {
  subject: 'grove.crowns',
  version: 1,
  offers: [
    { id: 'samples', from: 'scan', use: 'points.display@1', options: { mode: 'surfels' } },
    { id: 'tile', from: 'areas', use: 'statistics.estimate@1', options: domain },
    {
      id: 'filtered',
      from: ['samples', 'tile'],
      use: 'surface.filter@1',
      options: { write: ['slope'] },
    },
    { id: 'absorption', from: 'fog', use: 'voxel.display@1', options: { radiance: [0, 1, 0] } },
    { id: 'combined', from: ['filtered', 'absorption'], use: 'display.volume@1', options: {} },
  ],
  demands: [
    { id: 'near', requires: ['display', 'sampleId'], late: 'failFrame' },
    { id: 'far', requires: ['display', 'slope', 'transfer'], late: 'safeView' },
    { id: 'survey', requires: ['coverage'], conditions: { measure: 'projected' } },
  ],
}
const sources = {
  scan: { provides: ['points', 'frame'] },
  areas: {
    provides: ['areaSamples', 'slope'],
    conditions: { basis: 'local', measure: 'projected', direction: '0,-1,0', band: 'leaf' },
  },
  fog: { provides: ['density'] },
}
const program = r.compile(project, sources, r.standard)
test('R6 | area statistics cannot relabel surface observations or another direction', () => {
  for (const change of [{ measure: 'surface' }, { direction: '0,1,0' }, { band: 'wood' }]) {
    const areas = { ...sources.areas, conditions: { ...sources.areas.conditions, ...change } }
    assert.throws(() => r.compile(project, { ...sources, areas }, r.standard))
  }
})
const views = [
  { id: 'main', demand: 'far', routes: [{ offer: 'combined' }] },
  { id: 'detail', demand: 'near', routes: [{ offer: 'samples' }] },
]
function owner(id = 'grove') {
  const grant = observation.authorize({
    id,
    scope: id,
    generation: 1,
    fields: Object.keys(sources),
    span: [0, 100],
  })
  function pin(revision: number, tick = revision, standing = true, lag = 0) {
    const value = observation.pin(
      {
        source: 'live',
        generation: 1,
        scope: id,
        revision,
        at: tick,
        producerClock: 'sim',
        latest: tick + lag,
        committedThrough: tick + lag,
        values: {
          scan: {
            origin: [0, 0, 0],
            stepM: 0.002,
            samples: standing
              ? [
                  {
                    id: 'bark',
                    center: [0, 0, -3],
                    radius: 0.5,
                    color: [1, 0, 0],
                    normal: [0, 0, 1],
                    tangent: [1, 0, 0],
                    radii: [0.5, 1],
                  },
                ]
              : [],
          },
          areas: [{ weight: 1, coverage: standing ? 1 : 0, slope: [0, 0] }],
          fog: { origin: [-1, -1, -3], size: [2, 2, 2], cellM: 1, density: Array(8).fill(Math.LN2) },
        },
      },
      grant,
    )
    assert(value.ok)
    return value.value
  }
  return { grant, pin }
}

test('R9 | exact partition through a cross-parent edit, all six arrival permutations', () => {
  const part = (id: string, ...parts: number[]) => ({ id, parts, value: id })
  const roots = [part('ab', 1, 2), part('cd', 3, 4)]
  const step = (remove: string[], ...add: typeof roots) => ({
    remove,
    add,
    ready: true,
    boundaries: true,
    materials: true,
  })
  const steps = [
    step(['ab'], part('a', 1), part('b', 2)),
    step(['cd'], part('c', 3), part('d', 4)),
    step(['b', 'c'], part('x', 2), part('y', 3)),
  ]
  const cut = (ready: string[]) =>
    r
      .replace(
        [1, 2, 3, 4],
        roots,
        steps.map((s, i) => ({ ...s, ready: ready.includes('LRX'[i]) })),
      )
      .parts.map((p) => p.id)
  for (const order of ['LRX', 'LXR', 'RLX', 'RXL', 'XLR', 'XRL']) {
    for (let i = 0; i < 3; i++) assert(!cut(order.slice(0, i).split('')).includes('x'))
    assert.deepEqual(cut(order.split('')), ['a', 'd', 'x', 'y'])
  }
  assert.deepEqual(cut(['L', 'X']), ['a', 'b', 'cd'])
  assert.throws(() => r.replace([1, 2, 3, 4], roots, [step(['ab'], part('a', 1), part('b', 1))]))
  assert.throws(() => r.augment({ provides: ['coverage'] }, { provides: ['coverage'] }, ['coverage']))
})

test('R1, R11 | unobserved and two-view harvesting yield identical authoritative physics and events', () => {
  const deck = physics.space('Field', 'm'),
    pt = (x: number) => physics.point(deck, x, 0)
  const run = (visible: boolean, count = 2) => {
    const { pin } = owner(),
      editor = owner('editor').pin(42)
    const session = r.open(program),
      events: string[] = []
    const states = []
    let standing = true
    for (const tick of [42, 43, 44]) {
      if (tick === 43) {
        standing = false
        events.push('felled')
      }
      const layout = physics.controller(
        'Player',
        deck,
        quantity('m', 0.25),
        physics.stop(),
        ...(standing ? [physics.post('tree', pt(0), quantity('m', 0.5))] : []),
      )
      const hit = take(physics.compileController(layout).cast(pt(-2), pt(2)))
      states.push({ tick, standing, hit: hit?.contacts[0].id ?? null })
      if (visible) {
        const read = pin(tick, tick, standing)
        session.publish(read)
        const replies = r.query(program, read, views.slice(2 - count), budget)
        assert.equal(
          (replies.value('detail') as r.SampledFrame).points![0].block.samples.length,
          Number(standing),
        )
        if (count === 2)
          assert.equal((replies.value('main') as r.SampledFrame).volume!.block.density.length, 8)
        const stopped = session.prepare(views.slice(2 - count), budget, {
          seq: 2 * tick,
          deviceGeneration: 1,
        })
        const resumed = session.prepare(views.slice(2 - count), budget, {
          seq: 2 * tick + 1,
          deviceGeneration: 1,
        })
        assert.equal(stopped.decision.version.at, resumed.decision.version.at)
        if (!standing) assert.throws(() => session.publish(pin(42)))
        assert.equal(session.valid(r.version(editor)), false)
      }
    }
    session.close()
    return { states, events }
  }
  assert.deepEqual(run(false), run(true))
  assert.deepEqual(run(false), run(true, 1))
  assert.deepEqual(
    run(true).states.map((s) => s.hit),
    ['tree', null, null],
  )
  assert.deepEqual(run(true).events, ['felled'])
})

test('R8 | external directional transfer from a survey tile with no visualization or central switch', () => {
  const provider = r.provider(
    z.strictObject({ sun: z.number().nonnegative() }),
    (_, inputs) => {
      assert(inputs[0].provides.includes('coverage'))
      return { provides: ['light'], conditions: { direction: 'down' } }
    },
    ({ sun }, [tile]) => sun * (1 - r.statistics.read(tile as r.statistics.Tile).coverage!),
  )
  const add = { id: 'daylight', from: 'tile', use: 'studio.daylight@1', options: { sun: 80 } }
  const doc = {
    ...project,
    offers: [...project.offers, add],
    demands: [{ id: 'solar', requires: ['light'] }],
  }
  assert.throws(() => r.compile(doc, sources, r.standard))
  const program = r.compile(doc, sources, { ...r.standard, 'studio.daylight@1': provider })
  const observed = owner()
  const get = (standing: boolean) =>
    r
      .query(
        program,
        observed.pin(43, 43, standing),
        [{ id: 'sun', demand: 'solar', routes: [{ offer: 'daylight' }] }],
        budget,
      )
      .value('sun')
  const inputs = { plots: z.array(z.object({ light: z.number() })) }
  const exposed = operation.collection.filter(
    operation.inputs(inputs).plots,
    operation.compare.atLeast(operation.field<number>('light'), 60),
  )
  const crop = take(operation.compile(exposed, { inputs }))
  assert.deepEqual(
    take(
      operation.execute(crop, {
        inputs: { plots: [{ light: Number(get(true)) }, { light: Number(get(false)) }] },
      }),
    ),
    [{ light: 80 }],
  )
})

test('R11 | authority rollback, exact tick demands, stale preparation and replacement invalidation', () => {
  const { grant, pin } = owner()
  const session = r.open(program)
  session.publish(pin(42, 42, true, 1))
  const held = session.prepare(views, budget, { seq: 1, deviceGeneration: 1 })
  assert.equal(held.selection, null)
  assert.deepEqual(
    held.late.map((x) => x.status),
    ['safeView', 'waiting'],
  )
  session.publish(pin(43))
  const { selection } = session.prepare(views, budget, { seq: 2, deviceGeneration: 1 })
  assert(selection)
  session.publish(pin(44, 44, false))
  assert.throws(() => selection.value('main'))
  const result = session.prepare(views, budget, { seq: 3, deviceGeneration: 1 })
  grant.revoke()
  assert.throws(() => result.selection!.value('main'))
  session.close()
})

test('R12 | presentation, rejection after view A and retries publish exactly once per view', async () => {
  const binding = take(
    createWorldBinding({
      scope,
      clock: 'sim',
      bindings: [],
      ports: { inputs: {}, outputs: {} },
      provider: { read: () => ok({}), dispose() {} },
    }),
  )
  take(binding.publish({ scope, tick: 42, at: 42000, state: {}, outputs: [], stopped: false }))
  const { grant, pin } = owner()
  const session = r.open(program)
  session.publish(pin(1, 42))
  const { selection } = session.prepare(views, budget, { seq: 1, deviceGeneration: 1 })
  assert(selection)
  const display = take(openPresentation({ id: 'display', generation: 1 }, binding))
  const { device, renderer, view } = setup()
  const participants = await Promise.all(views.map((v) => view({ id: v.id })))
  device.timing = () => null
  const request = {
    seq: 1,
    selection,
    world: world(),
    views: participants,
    committedThrough: 42000,
    time: 0,
    delta: 0,
  }
  const begin = device.begin.bind(device)
  let attempts = 0
  device.begin = (n) => {
    const encoder = begin(n)
    return {
      ...encoder,
      submit() {
        if (++attempts === 2) throw fault('frameDropped', [], 'rejected')
        encoder.submit()
      },
    }
  }
  try {
    const failure = await display.render(request)
    assert(!failure.ok && failure.error.context.retry === true)
    assert.equal(session.previous('main')?.phase, 1)
    assert.equal(session.previous('detail'), undefined)
    const accepted = take(await display.render(request))
    take(await display.render(request))
    assert.equal(attempts, 3)
    assert.equal(session.previous('detail')?.phase, 1)
    const evidence = frameEvidence(accepted.group, participants[0].plan)
    assert.equal(evidence.at(-1)?.submission, session.previous('detail')?.submission)
    const probe = { profile: 'synthetic', setupMs: 3 }
    assert.equal(session.measure('detail', probe), undefined)
    const frame = session.previous('detail')!.submission
    // A delayed synthetic device result exercises the keyed join, not performance.
    device.timing = () => ({ frame, gpu: 1.75, passes: [] })
    const measured = session.measure('detail', probe)
    assert.equal(measured?.offer, 'samples')
    assert.equal(measured?.measurement.gpuMs, 1.75)
    assert.equal(measured?.submission, frame)
    assert.equal(session.measure('main', probe), undefined)
    grant.revoke()
    assert.equal((await display.render(request)).ok, false)
  } finally {
    display.dispose()
    renderer.dispose()
    session.close()
    binding.dispose()
  }
})

test('R10, R11 | selected expression reaches two actual view modules, then the edited samples disappear', async () => {
  const device = createRecordingDevice()
  const renderer = createRenderer({ device, modules: [r.displayHost()] })
  const group = createDisplayGroup()
  const scene = world()
  const camera = { position: [0, 0, 0], rotation: [0, 0, 0, 1], near: 0.1, fov: Math.PI / 2 } as const
  const light = feature(
    'test.light',
    { category: 'lighting', description: 'Inspect linear albedo.' },
    pass.image('test.light', {
      reads: [read('gbuffer.albedo', { as: 'albedo' })],
      writes: [write('scene.color', { as: 'color', stage: 'lighting' })],
      program:
        'fn kernel(id:vec3u)->Out{return Out(vec4f(textureLoad(albedo,vec2i(id.xy),0).rgb,1.0));}',
    }),
  )
  const document = render.define(
    'reader',
    frame(),
    r.sampledGeometry(),
    light,
    r.densityVolume(),
    bilinearResolve(),
    simpleToneMap(),
    present(),
  )
  const session = r.open(program),
    { pin } = owner()
  try {
    const cameras = await Promise.all(
      views.map((v) => renderer.view({ id: v.id, document, world: scene, camera, size: [192, 108] })),
    )
    for (const seq of [1, 2]) {
      session.publish(pin(41 + seq, 41 + seq, seq === 1))
      const { selection } = session.prepare(views, budget, { seq, deviceGeneration: 1 })
      assert(selection)
      group.render({ seq, selection, views: cameras, time: seq / 60, delta: 1 / 60 })
      const m = cameras.map((c) => c.inspect().metrics)
      assert.deepEqual(
        m.map((v) => v['render.sampled.points']),
        seq === 1 ? [1, 1] : [0, 0],
      )
      assert.deepEqual(
        m.map((v) => v['render.sampled.cells'] ?? 0),
        [8, 0],
      )
    }
  } finally {
    session.close()
    group.dispose()
    renderer.dispose()
    device.dispose()
  }
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import {
  advance,
  bake,
  checkpoint,
  clip,
  compile,
  compileTracks,
  crossingPage,
  crossings,
  cursor,
  derive,
  endPose,
  lane,
  observationAt,
  place,
  repeat,
  restoreRig,
  rescale,
  retime,
  sample,
  sectionAt,
  seek,
  sequence,
  skip,
  split,
  type Placement,
  type Rate,
} from '../../packages/engine/src/sequence/index.js'
import { evaluate, perspective, type RigState } from '../../packages/engine/src/camera/index.js'
import { ok, type Result } from '../../packages/engine/src/cinematic/result.js'
const data = JSON.parse(
  readFileSync(
    new URL('../../docs/features/cinematic-engine/fixtures/02/cases.json', import.meta.url),
    'utf8',
  ),
)
const scene = JSON.parse(
  readFileSync(
    new URL('../../docs/features/cinematic-engine/fixtures/02/scene.json', import.meta.url),
    'utf8',
  ),
)
const good = <T>(r: Result<T>): T => {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const error = (r: Result<unknown>, code: string) => {
  assert.equal(r.ok, false)
  if (!r.ok) assert.equal(r.error.code, 'cine.' + code)
}
const grip = clip({
  id: 'contact',
  length: 48,
  keys: [
    { at: 0, value: 0 },
    { at: 48, value: 1 },
  ],
  markers: [{ id: 'grip', kind: 'action', at: 12 }],
})
const a = place('a', grip, 0),
  b = place('b', grip, 12)
const light = lane({
  id: 'light',
  type: 'scalar',
  unit: 'intensity',
  port: 'light',
  gap: 0,
  mix: 'weighted',
  placements: [{ ...a, weight: 3 }, b],
})
const cue = lane({
  id: 'subtitle',
  type: 'caption',
  unit: 'text',
  port: 'subtitle',
  gap: '',
  mix: 'exclusive',
  placements: [
    place(
      's',
      clip({
        id: 'words',
        length: 48,
        keys: [
          { at: 0, value: 'start' },
          { at: 24, value: 'next' },
        ],
      }),
      0,
    ),
  ],
})
const root = sequence({ id: 'main', length: 120, lanes: [light, cue] })
const planFor = (...placements: Placement[]) =>
  good(compile(derive(root, { length: 400, lanes: [lane({ ...light, placements })] })))
test('P2-C · sample curves, fades and captions separately from occurrence candidates', () => {
  const probe = data.cases['P2-C']
  assert.deepEqual(
    [a, b].map((p) => good(sample(planFor(p), probe.sample)).light),
    probe.values,
  )
  const plan = good(compile(root))
  assert.deepEqual(good(sample(plan, 18)), { light: 0.3125, subtitle: 'start' })
  assert.equal(good(sample(plan, 24)).subtitle, 'next')
  assert.equal(good(sample(plan, 48)).subtitle, '')
  const hits = good(crossings(plan, 0, 60))
  assert.deepEqual(
    hits.map((x) => x.at),
    probe.crossings,
  )
  assert.notEqual(hits[0].key, hits[1].key)
  assert.ok(hits.every((x) => x.actionable))
  assert.deepEqual(good(crossings(plan, 0, 12)).concat(good(crossings(plan, 12, 60))), hits)
  assert.deepEqual(
    good(crossings(plan, 24, 12)).map((x) => [x.at, x.actionable]),
    [[12, false]],
  )
  assert.deepEqual(good(crossings(plan, 12, 12)), [])
  const state = cursor('take')
  const first = good(advance(plan, state, 30))
  assert.deepEqual(good(advance(plan, state, 30)), first)
  const reverse = good(advance(plan, first.cursor, 10))
  const replay = good(advance(plan, reverse.cursor, 30))
  assert.notEqual(replay.markers[0].key, first.markers[0].key)
  assert.deepEqual(good(skip(plan, state, 60)).markers, [])
  assert.equal(good(bake(plan, 0, 48)).length, 48)
  assert.equal(root.revision, 1)
})
test('P2-C · source Hermite slopes are per second and preserve both sides of a split', () => {
  const source = clip({
    id: 'cubic',
    length: 48,
    keys: [
      { at: 0, value: 0, mode: 'hermite', outSlope: 1 },
      { at: 48, value: 0, inSlope: -1 },
    ],
  })
  const p = place('test', source, 0)
  const whole = planFor(p),
    sliced = planFor(...split(p, 24, 'tail'))
  assert.equal(good(sample(whole, 24)).light, 0.5)
  assert.deepEqual(good(bake(whole, 0, 48)), good(bake(sliced, 0, 48)))
  const held = good(
    compile(
      sequence({
        id: 'hold',
        length: 60,
        lanes: [lane({ ...light, placements: [a], gap: { hold: 0 } })],
      }),
    ),
  )
  assert.equal(good(sample(held, 52)).light, 1)
})
test('P2-C · nested repeats, reverse, hold and seam ownership match a per-tick enumeration', () => {
  const source = clip({
    ...grip,
    markers: [...grip.markers, { id: 'end', at: 48 }, { id: 'enter', at: 0 }],
  })
  const warped = retime(place('warp', source, 0), data.cases['P2-C'].warp)
  const inner = derive(root, { length: 108, lanes: [{ ...light, placements: [warped] }] })
  const nested = repeat(place('child', inner, 0), 3),
    whole = planFor(nested)
  const chopped = planFor(...split(nested, 108, 'next'))
  const expected = Array.from({ length: 325 }, (_, t) => t).filter((t) => {
    const local = t % 108
    return local === 12 || local === 96
  })
  const hits = good(crossings(whole, 0, 324, { enter: true }))
  assert.deepEqual(
    hits.filter((x) => x.marker.id === 'grip').map((x) => x.at),
    expected,
  )
  assert.deepEqual(
    hits.filter((x) => x.marker.id === 'end').map((x) => x.at),
    [48, 156, 264],
  )
  assert.deepEqual(
    hits.filter((x) => x.marker.id === 'enter').map((x) => x.at),
    [0, 108, 108, 216, 216, 324],
  )
  assert.equal(new Set(hits.map((x) => x.key)).size, hits.length)
  for (const [from, to] of [
    [0, 324],
    [324, 0],
    [108, 23],
    [42, 108],
    [95, 109],
  ]) {
    const unsplit = good(crossings(whole, from, to))
    assert.deepEqual(good(crossings(chopped, from, to)), unsplit)
    if (to > from) {
      const steps = Array.from({ length: to - from }, (_, n) =>
        good(crossings(whole, from + n, from + n + 1)),
      ).flat()
      assert.deepEqual(steps, unsplit)
    }
  }
  assert.deepEqual(
    good(crossings(whole, 0, 108))
      .filter((x) => x.marker.id === 'grip')
      .map((x) => x.direction),
    [1, -1],
  )
})
test('P2-C · coincident markers can resume across 1024 and reject a foreign bookmark', () => {
  const many = clip({
    id: 'crowd',
    length: 10,
    markers: Array.from({ length: 2049 }, (_, i) => ({ id: 'note' + i, at: 1 })),
  })
  const plan = good(
    compile(
      sequence({
        id: 's',
        length: 10,
        lanes: [lane({ ...light, type: 'event', mix: 'exclusive', placements: [place('p', many, 0)] })],
      }),
    ),
  )
  const page = good(crossingPage(plan, 0, 1))
  assert.equal(page.items.length, 1024)
  assert.equal(good(crossings(plan, 0, 1)).length, 2049)
  const next = good(crossingPage(plan, 0, 1, {}, page.next))
  assert.equal(next.items.length, 1024)
  error(crossingPage(plan, 0, 2, {}, page.next), 'cursor')
  error(advance(plan, cursor('s'), 1, AbortSignal.abort()), 'cancelled')
})
test('P2-C · cyclic references, duplicate IDs and implicit unit or writer changes are rejected', () => {
  error(compile(derive(root, { lanes: [{ ...light, placements: [a, a] }] })), 'duplicate')
  error(compile(derive(root, { lanes: [{ ...light, mix: 'exclusive' }] })), 'writer')
  error(
    compile(derive(root, { lanes: [{ ...light, unit: 'time', placements: [place('bad', root, 0)] }] })),
    'unit',
  )
  const cycle = structuredClone(root)
  Object.assign(cycle.lanes[0].placements[0], { source: cycle })
  const rejected = compile(cycle)
  error(rejected, 'cycle')
  if (!rejected.ok) assert.deepEqual(rejected.error.path, ['lanes', 0, 'placements', 0, 'source'])
  error(compileTracks([root, root]), 'writer')
  assert.equal(good(compileTracks([root])).length, 1)
  for (const [f, id] of [
    [1079, 'rideSection'],
    [1080, 'outside'],
    [2591, 'tracking'],
    [2592, 'loop'],
    [2880, undefined],
  ] as const)
    assert.equal(sectionAt<{ id: string; span: readonly [number, number] }>(scene.sections, f)?.id, id)
})
test('P2-D · all fractional film boundaries and live/recorded samples are independently constrained', () => {
  const timing = data.cases['P2-D']
  const us = [1000000, 1] as const
  for (let tick = 0; tick <= timing.last; tick++) {
    const rounded = rescale(tick, timing.rate, us)
    assert.ok(Math.abs(rounded * 24000 - tick * 1001 * 1000000) <= 12000)
    assert.equal(rescale(tick, timing.rate, [data.audioHz, 1]), tick * 2002)
  }
  assert.deepEqual(
    [1, 2, 3, 4, 5].map(
      (i) => rescale(i, [30000, 1001], [48000, 1]) - rescale(i - 1, [30000, 1001], [48000, 1]),
    ),
    [1602, 1601, 1602, 1601, 1602],
  )
  assert.equal(rescale(-1, [2, 1], [1, 1]), 0)
  assert.equal(rescale(-1, [2, 1], [1, 1], 'floor'), -1)
  assert.equal(rescale(3, [Number.MAX_SAFE_INTEGER, 2], [Number.MAX_SAFE_INTEGER, 3]), 2)
  assert.throws(() => rescale(1, [0, 1], [60, 1]))
  const film: Rate = [24, 1],
    game: Rate = [60, 1]
  const live = good(observationAt(timing.request, film, game, timing.denyFuture))
  assert.equal(rescale(live.through, game, us), 108033333)
  assert.deepEqual(live, { left: 6482, right: 6482, through: 6482, fraction: 0 })
  assert.deepEqual(good(observationAt(timing.request, film, game, timing.denyFuture, 'recorded')), {
    left: 6482,
    right: 6483,
    through: 6482,
    fraction: 0.5,
  })
  error(observationAt(timing.request, film, game, 6481), 'stale')
})
test('P2-D · restore a stateful 120 Hz camera and reject damaged or cancelled replays', () => {
  const stamp = {
    planDigest: 'plan',
    take: 'test',
    branch: 'game',
    generation: 1,
    origin: 1,
    assets: 'a',
    collision: 'b',
    rigStateVersion: 1,
  }
  const step = (state: RigState | null, tick: number) => {
    const r = evaluate(
      { mode: 'follow', lens: perspective(1), shakeM: 0.025 },
      { target: [tick / 1000, 0, 0], generation: 1 },
      { seq: tick, aspect: 1, dt: 1 / 120 },
      state ?? undefined,
    )
    return r.ok ? ok(r.value.state) : r
  }
  const config = { stamp, points: [], step, initial: null }
  const full = good(seek<RigState | null>(12960, config))
  const first = good(seek<RigState | null>(12840, config))
  const cp = checkpoint(stamp, first.tick, first.state)
  const resumed = good(seek<RigState | null>(12960, { ...config, points: [cp] }))
  assert.equal(resumed.from, 12840)
  assert.deepEqual(resumed.state, full.state)
  assert.equal(
    good(seek<RigState | null>(12841, { ...config, points: [cp], stamp: { ...stamp, generation: 2 } }))
      .from,
    0,
  )
  error(seek<RigState | null>(12960, { ...config, points: [{ ...cp, tick: 12841 }] }), 'checkpoint')
  error(
    seek<RigState | null>(12960, { ...config, points: [cp], signal: AbortSignal.abort() }),
    'cancelled',
  )
})
test('P2-C · exact inverse images survive fractional nested timing and split boundaries', () => {
  const section = clip({
    id: 'fraction',
    length: 49,
    keys: [{ at: 0, value: 0 }],
    markers: [{ id: 'key', at: 1 }],
  })
  const first = retime(place('speed', section, 0), [
    [0, 0],
    [1, 49],
  ])
  const child = derive(root, { length: 1, lanes: [{ ...light, placements: [first] }] })
  const restored = retime(place('outer', child, 0), [
    [0, 0],
    [49, 1],
  ])
  const plan = planFor(...split(restored, 1, 'tail'))
  assert.deepEqual(
    good(crossings(plan, 0, 1)).map((e) => e.at),
    [1],
  )
  assert.deepEqual(good(crossings(plan, 1, 49)), [])
  assert.deepEqual(
    good(crossings(plan, 49, 1)).map((e) => e.at),
    [1],
  )
  const outside = 9007199254740000
  const lost = retime(place('unsafe', section, outside), [
    [0, 0],
    [1, 49],
  ])
  error(
    compile(derive(root, { length: outside + 1, lanes: [{ ...light, placements: [lost] }] })),
    'warp',
  )
})
test('P2-C · nested bindings read only their own port, including the outgoing endpoint in reverse', () => {
  const blocked = { ...cue, gap: { error: true as const }, placements: [] }
  const source = derive(root, { length: 48, lanes: [{ ...light, placements: [a] }, blocked] })
  const backwards = planFor(
    retime(place('back', source, 0), [
      [0, 48],
      [48, 0],
    ]),
  )
  assert.equal(good(sample(backwards, 0)).light, 1)
  assert.equal(good(sample(backwards, 24)).light, 0.5)
  assert.equal(good(sample(backwards, 48)).light, 0)
  const second = place('two', clip({ id: 'two', length: 48, keys: [{ at: 0, value: 3 }] }), 0)
  const track = { ...light, placements: [a, second], gap: { hold: 42 } }
  const held = good(compile(derive(root, { lanes: [track] })))
  assert.equal(good(sample(held, 60)).light, 2)
  const end = good(compile(derive(root, { lanes: [{ ...track, gap: 0 }], length: 48 })))
  assert.equal(good(sample(end, 48)).light, 0)
  assert.equal(good(endPose(end)).light, 2)
})
test('P2-D · the 24 fps replay port only reads the five committed substeps and resumes from whole seconds', () => {
  const stamp = {
    planDigest: 'follow',
    take: 'motion',
    branch: 'route',
    generation: 1,
    origin: 0,
    assets: 'a',
    collision: 'b',
    rigStateVersion: 1,
  }
  const samples = Array.from(
    { length: 126 },
    (_, i) =>
      ({
        rig: { mode: 'follow', lens: perspective(1), shakeM: 0.02 },
        observation: { generation: 1, target: [i / 120, 0, 0] },
        controls: { aspect: 1, mouseRad: [0.001, 0] },
      }) as const,
  )
  const full = good(restoreRig(25, { stamp, samples }))
  assert.equal(full.tick, 125)
  assert.deepEqual(
    full.points.map((p) => p.tick),
    [0, 120],
  )
  const tail = samples.map((s, i) => (i <= 120 ? null : s))
  const short = good(restoreRig(25, { stamp, samples: tail, points: full.points }))
  assert.equal(short.from, 120)
  assert.deepEqual(short.state, full.state)
  assert.deepEqual(short.points, [])
  error(restoreRig(25, { stamp, samples: tail }), 'missing')
  error(restoreRig(25, { stamp, samples: samples.slice(0, 125), points: full.points }), 'missing')
  error(restoreRig(25, { stamp, samples, signal: AbortSignal.abort() }), 'cancelled')
})

test('P2-C exact forward sampling and the inverse marker index agree at a nonrepresentable key', () => {
  const source = clip({
    id: 'buttons',
    length: 49,
    keys: [
      { at: 0, value: 0, mode: 'step' },
      { at: 1, value: 1, mode: 'step' },
    ],
    markers: [{ id: 'press', at: 1, kind: 'action' }],
  })
  const placement = retime(place('warp', source, 0), [
    [0, 0],
    [1, 49],
  ])
  const plan = planFor(placement)
  const to = { frame: 1, rate: [49 * 24, 1] as const }
  const row = good(advance(plan, cursor('input'), to))
  assert.equal(row.values.light, 1)
  assert.deepEqual(
    row.markers.map((m) => m.marker.id),
    ['press'],
  )
  assert.deepEqual(row.cursor.grid, ['1', '49'])
  const second = good(advance(plan, row.cursor, { ...to, frame: 2 }))
  assert.equal(second.markers.length, 0)
  const reverse = good(advance(plan, second.cursor, to))
  assert.deepEqual(
    reverse.markers.map((m) => [m.marker.id, m.actionable]),
    [['press', false]],
  )
})

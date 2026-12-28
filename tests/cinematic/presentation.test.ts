import { test } from 'node:test'
import assert from 'node:assert/strict'
import { evaluate, perspective, type RigState } from '../../packages/engine/src/camera/index.js'
import { historyStep } from '../../packages/rendering/src/features/temporal/policy'
import { compile, derive, rig } from '../../packages/engine/src/cinematic/index.js'
import { ok, fail, type Result } from '../../packages/engine/src/cinematic/result.js'
import { clip, sequence, lane, place, retime } from '../../packages/engine/src/sequence/index.js'
import { presentation, type Frame, type Output } from '../../packages/engine/src/cinematic/render.js'
import { plan, settings, request, scene, get, presets } from './fixture.js'

const show = (frame: number, seq: number, source: 'live' | 'take' = 'live') => ({
  ...request(frame, seq, source),
  aspect: 2.32,
})
const receipt = (f: Frame, n: number) =>
  ok({
    ...f.history,
    submission: n,
    deviceGeneration: 1,
    view: f.candidate.trace.view,
    sequence: f.candidate.trace.seq,
  })
const check = (r: Result<unknown>, reason: string) =>
  assert.equal(r.ok ? null : r.error.code, 'cine.' + reason)
const clip1 = clip({
  id: 'open',
  length: 2880,
  keys: [
    { at: 0, value: 0.6 },
    { at: 2880, value: 1.2 },
  ],
  markers: [{ id: 'signal', at: 2592, kind: 'action' }],
})
const program = (unit: string) =>
  sequence({
    id: 'lens',
    length: 2880,
    lanes: [
      lane({
        id: 'zoom',
        port: 'lens.verticalRad',
        type: 'scalar',
        unit,
        mix: 'exclusive',
        gap: 1,
        placements: [place('zoom', clip1, 0)],
      }),
    ],
  })
test('P1-A history and sequence settle together at the accepted submission only', async () => {
  check(compile({ ...scene, tracks: [program('deg')] }, presets), 'unit')
  const compiled = get(compile({ ...scene, tracks: [program('rad')] }, presets))
  let count = 0,
    attempts = 0
  const keys: string[] = []
  const out: Output = {
    historyStep,
    async submit(f) {
      const { trace, markers } = f.candidate
      if (trace.frame === 2592) {
        assert.equal(markers.length, 1)
        assert.equal(markers[0].actionable, true)
        keys.push(markers[0].key)
        if (++attempts === 1) return fail('notSubmitted')
      } else assert.equal(markers.length, 0)
      return receipt(f, ++count)
    },
  }
  const session = get(
    presentation(compiled, { ...settings('main', 'play'), effects: ['game.submit', 'display'] }, out),
  )
  for (let i = 0; i <= 2880; i++) {
    const q = show(i, i + 1)
    if (i === 2592) {
      check(await session.present(q), 'notSubmitted')
      assert.equal(session.inspect()?.trace.frame, 2591)
      check(await session.present({ ...q, aspect: 2 }), 'conflict')
    }
    const result = get(await session.present(q))
    assert.equal(result.receipt.cut, [0, 240, 1080, 1800].includes(i))
    if (i === 2880)
      assert.ok(result.pose.lens.kind === 'perspective' && result.pose.lens.verticalRad === 1.2)
    if (i === 2592) {
      assert.equal(result.trace.tick, 6480)
      assert.equal(result.history.storage, 'keep')
      assert.ok(
        result.pose.lens.kind === 'perspective' && Math.abs(result.pose.lens.verticalRad - 1.14) < 1e-10,
      )
      assert.equal(get(await session.present(q)), result)
      check(await session.present({ ...q, aspect: 1 }), 'conflict')
    }
  }
  assert.equal(count, 2881)
  assert.equal(keys.length, 2)
  assert.equal(keys[0], keys[1])
  session.dispose()
})
test('P1-B one pending display, four preview round trips, uncertain receipt never replayed', async () => {
  const latch = Promise.withResolvers<void>()
  let submissions = 0
  const main = get(
    presentation(plan, settings('main', 'play'), {
      historyStep,
      async submit(f) {
        submissions++
        if (submissions === 2) await latch.promise
        if (submissions === 3) throw Error('unknown result')
        return receipt(f, submissions)
      },
    }),
  )
  const guest = get(
    presentation(plan, settings(), {
      historyStep,
      async submit(f) {
        return receipt(f, f.candidate.trace.seq)
      },
    }),
  )
  get(await main.present(show(1079, 1)))
  const active = main.present(show(1080, 2))
  check(await main.present(show(1081, 3)), 'pending')
  let seq = 0
  for (let i = 0; i < 4; i++)
    for (const frame of [2591, 2592, 2591]) {
      const sample = get(await guest.present({ ...show(frame, ++seq, 'take'), intent: 'seek' }))
      assert.equal(sample.history.cut, true)
      assert.equal(sample.history.delta, 0)
    }
  guest.dispose()
  assert.equal(main.inspect()?.trace.frame, 1079)
  latch.resolve()
  assert.equal(get(await active).history.storage, 'reset')
  check(await main.present(show(1081, 3)), 'uncertain')
  check(await main.present(show(1081, 3)), 'uncertain')
  assert.equal(submissions, 3)
  assert.equal(main.inspect()?.trace.frame, 1080)
  main.dispose()
})
test('P1-C fallback requires explicit pose, scale revalidates, revoked read cannot commit', async () => {
  const config = settings('live', 'play')
  const player = get(
    presentation(plan, config, {
      historyStep,
      async submit(f) {
        return receipt(f, f.candidate.trace.seq)
      },
    }),
  )
  const pose = get(await player.present(show(2591, 1))).pose
  const input = { ...show(2592, 2), ready: false, elapsedMs: 300 }
  check(await player.present(input), 'notReady')
  assert.equal(get(await player.present({ ...input, fallback: pose })).quality, 'safeView')
  assert.equal(get(await player.present(show(2593, 3))).history.storage, 'reset')
  assert.equal(
    get(await player.present({ ...show(2594, 4), scale: [2, 3] })).history.storage,
    'revalidate',
  )
  config.grant.revoke()
  check(await player.present(show(2595, 5)), 'authority')
  player.dispose()
})
test('P2-D seek suppresses actions, checkpoint retains visit and consumed serial, no lookahead', () => {
  const p = get(compile({ ...scene, tracks: [program('rad')] }, presets))
  const a = get(p.open(settings()))
  const q = request(2593, 1)
  check(
    a.prepare({ ...q, observation: { ...q.observation, committedThrough: 6484, at: 6483 } }),
    'future',
  )
  const before = get(a.prepare(request(2591, 1)))
  get(a.commit(before, 1))
  const cue = get(a.prepare(request(2593, 2)))
  assert.equal(cue.markers[0].actionable, false)
  get(a.discard(cue))
  const b = get(p.open(settings('edit', 'preview', 2), get(a.snapshot())))
  check(b.prepare(request(2593, 2)), 'conflict')
  const again = get(b.prepare(request(2593, 3)))
  assert.deepEqual(again.markers, cue.markers)
  get(b.commit(again, 4))
  const seek = get(b.prepare(request(2591, 4, 'take', 'seek')))
  assert.equal(seek.markers.length, 0)
  a.dispose()
  b.dispose()
})

test('P2-A a derived orthographic call resets once at the projection change', async () => {
  const def = rig('orthographic', { mode: 'follow', heightM: 4, damping: 0, offset: [0, 0, 8] })
  const custom = get(compile(get(derive(scene, 'return', def)), presets))
  const session = get(
    presentation(custom, settings('player', 'play'), {
      historyStep,
      async submit(f) {
        return receipt(f, f.candidate.trace.seq)
      },
    }),
  )
  get(await session.present(show(2591, 1)))
  const frame = get(await session.present(show(2592, 2)))
  assert.equal(frame.pose.lens.kind, 'orthographic')
  assert.equal(frame.history.storage, 'reset')
  assert.equal(get(await session.present(show(2593, 3))).history.storage, 'keep')
  session.dispose()
})

test('P4-A private values cannot change display identity or trigger a getter', async () => {
  const config = settings('public', 'watch')
  let submits = 0
  const screen = get(
    presentation(plan, config, {
      historyStep,
      async submit(f) {
        return receipt(f, ++submits)
      },
    }),
  )
  const q = request(0, 1, 'public')
  const values = { ...q.observation.values, hidden: 300 }
  const first = get(await screen.present({ ...q, aspect: 2, observation: { ...q.observation, values } }))
  Object.defineProperty(values, 'hidden', {
    get() {
      throw Error('private')
    },
  })
  assert.equal(
    get(await screen.present({ ...q, aspect: 2, observation: { ...q.observation, values } })),
    first,
  )
  assert.equal(submits, 1)
  screen.dispose()
})

test('P1-B a stale submit or a different device generation cannot advance a borrowed view', async () => {
  for (const bad of [
    { submission: 1 },
    { deviceGeneration: 2 },
    { deviceGeneration: -1 },
    { deviceGeneration: NaN },
  ]) {
    let submits = 0
    const viewer = get(
      presentation(plan, settings(), {
        historyStep,
        async submit(f) {
          const valid = get(receipt(f, ++submits))
          return ok(submits === 1 ? valid : { ...valid, ...bad })
        },
      }),
    )
    const first = get(await viewer.present(show(1079, 1, 'take')))
    const next = show(1080, 2, 'take')
    check(await viewer.present(next), 'uncertain')
    check(await viewer.present(next), 'uncertain')
    assert.equal(submits, 2)
    assert.equal(viewer.inspect(), first)
    viewer.dispose()
  }
})

const recording: Output = {
  historyStep,
  async submit(f) {
    return receipt(f, f.candidate.trace.seq)
  },
}

test('P2-D producer rate is mandatory and clock or space changes invalidate accepted history', async () => {
  for (const use of ['play', 'preview'] as const) {
    const options = settings('edit', use)
    check(plan.open({ ...options, producerRate: undefined } as unknown as typeof options), 'clock')
  }
  const player = get(presentation(plan, settings(), recording))
  const q = show(0, 1, 'take')
  get(await player.present(q))
  for (const [i, changes] of [
    { originRevision: 1 },
    { originRevision: 1, frameOfReference: 'local' },
    { originRevision: 1, frameOfReference: 'local', producerClock: 'replacement' },
    { originRevision: 1, frameOfReference: 'local', producerClock: 'replacement', revision: 8 },
  ].entries()) {
    const sample = show(i + 1, i + 2, 'take')
    const next = get(
      await player.present({ ...sample, observation: { ...sample.observation, ...changes } }),
    )
    assert.deepEqual(next.history, { cut: true, delta: 0, storage: 'reset' })
  }
  player.dispose()
})

test('P2-C exact crossings survive a 24 fps to 8 Hz clock conversion, seek and checkpoint restore', () => {
  const source = clip({
    id: 'contact',
    length: 3,
    keys: [
      { at: 0, value: 0 },
      { at: 3, value: 3 },
    ],
    markers: [
      { at: 1, id: 'touch', kind: 'action' },
      { at: 2, id: 'release', kind: 'action' },
    ],
  })
  const track = sequence({
    id: 'turns',
    rate: [8, 1],
    length: 1,
    lanes: [
      lane({
        id: 'signal',
        port: 'signal',
        type: 'scalar',
        unit: 'normalized',
        mix: 'exclusive',
        gap: -1,
        placements: [
          retime(place('fast', source, 0), [
            [0, 0],
            [1, 3],
          ]),
        ],
      }),
    ],
  })
  const compiled = get(compile({ ...scene, tracks: [track] }, presets))
  const config = { ...settings('player', 'play'), effects: ['game.submit'] as const }
  const first = get(compiled.open(config))
  for (const frame of [0, 1]) {
    const c = get(first.prepare(request(frame, frame + 1, 'live')))
    assert.equal(c.channels.signal, frame)
    assert.deepEqual(
      c.markers.map((m) => [m.marker.id, m.actionable]),
      frame ? [['touch', true]] : [],
    )
    get(first.commit(c, frame + 1))
  }
  const restored = get(
    compiled.open(
      { ...config, scope: { ...config.scope, generation: 2 } },
      JSON.parse(JSON.stringify(get(first.snapshot()))),
    ),
  )
  first.dispose()
  for (const [i, frame] of [2, 1, 2].entries()) {
    const c = get(restored.prepare(request(frame, 3 + i, 'live', i === 1 ? 'seek' : 'advance')))
    assert.deepEqual(
      c.markers.map((m) => m.marker.id),
      i === 1 ? [] : ['release'],
    )
    get(restored.commit(c, 3 + i))
  }
  restored.dispose()
})

test('P2-A a continuous camera switch preserves renderer history without inheriting the previous yaw', async () => {
  const next = rig('turn', { ...get(plan.inspect(576)).definition.body, yaw: 0.5 })
  const custom = get(compile(get(derive(scene, 'rush', next)), presets))
  const viewer = get(presentation(custom, settings(), recording))
  get(await viewer.present(show(575, 1, 'take')))
  const sample = get(await viewer.present(show(576, 2, 'take')))
  const seek = get(await viewer.present({ ...show(576, 3, 'take'), intent: 'seek' }))
  assert.equal(sample.history.cut, false)
  assert.equal(seek.history.cut, true)
  assert.deepEqual(sample.pose, seek.pose)
  assert.ok(sample.pose.position[0] > 2)
  viewer.dispose()
})

test('P2-D presentation restores damping and noise from closed samples at 120 Hz without extra submissions', async () => {
  const body = { ...get(plan.inspect(0)).definition.body, damping: 0.4, shakeM: 0.06 }
  const custom = get(compile(get(derive(scene, 'eye', rig('damped', body))), presets))
  const sequential = get(presentation(custom, settings(), recording))
  let expected: RigState | undefined
  for (let tick = 0; tick <= 240; tick++) {
    const f = Math.floor(tick / 5)
    expected = get(
      evaluate(
        { ...body, lens: perspective(Math.atan(0.5) * 2), seed: scene.seed },
        { target: [0.25 * Math.sin((f * Math.PI) / 144), 1, 0], generation: 3 },
        { seq: tick, dt: tick === 0 ? 0 : 1 / 120, aspect: 2.32 },
        expected,
      ),
    ).state
    if (tick % 5 === 0) {
      const got = get(await sequential.present(show(f, f + 1, 'take')))
      assert.deepEqual(got.pose, JSON.parse(JSON.stringify(expected.display)))
    }
  }
  const sample = sequential.inspect()!
  sequential.dispose()
  let submissions = 0
  const config = settings()
  const reads: number[] = []
  const viewer = get(
    presentation(
      custom,
      {
        ...config,
        readFrame(frame) {
          reads.push(frame)
          return config.readFrame!(frame)
        },
      },
      {
        historyStep,
        async submit(f) {
          return receipt(f, ++submissions)
        },
      },
    ),
  )
  const direct = get(await viewer.present({ ...show(48, 1, 'take'), intent: 'seek' }))
  assert.deepEqual(direct.pose, sample.pose)
  assert.equal(direct.history.cut, true)
  assert.equal(submissions, 1)
  assert.deepEqual(
    reads,
    Array.from({ length: 48 }, (_, i) => i),
  )
  reads.length = 0
  get(await viewer.present({ ...show(27, 2, 'take'), intent: 'seek' }))
  assert.deepEqual(reads, [25, 26])
  viewer.dispose()
  const unrecorded = get(presentation(custom, { ...settings(), readFrame: undefined }, recording))
  check(await unrecorded.present({ ...show(48, 1, 'take'), intent: 'seek' }), 'missing')
  assert.equal(unrecorded.inspect(), undefined)
  for (let f = 0; f < 48; f++) get(await unrecorded.present(show(f, f + 2, 'take')))
  for (let seq = 50; seq <= 51; seq++) {
    const repeated = get(await unrecorded.present({ ...show(48, seq, 'take'), intent: 'seek' }))
    assert.deepEqual(repeated.pose, sample.pose)
    assert.equal(repeated.history.cut, true)
  }
  unrecorded.dispose()
})

test('P2-D failed restores do not publish checkpoints and a dropped retry reuses the exact closed sample', async () => {
  const body = { ...get(plan.inspect(0)).definition.body, damping: 0.4 }
  const custom = get(compile(get(derive(scene, 'eye', rig('smooth', body))), presets))
  const config = settings()
  const reads: number[] = []
  let wrongBasis = true
  const attempts: Frame['pose'][] = []
  const viewer = get(
    presentation(
      custom,
      {
        ...config,
        readFrame(frame) {
          reads.push(frame)
          const { observation, aspect } = get(config.readFrame!(frame))
          return ok({
            aspect,
            observation:
              wrongBasis && frame === 25 ? { ...observation, originRevision: 42 } : observation,
            control: { mouseRad: [0.001, 0] },
          })
        },
      },
      {
        historyStep,
        async submit(f) {
          attempts.push(f.pose)
          return attempts.length === 1 ? fail('notSubmitted') : receipt(f, 1)
        },
      },
    ),
  )
  const seek = { ...show(26, 1, 'take'), intent: 'seek' as const }
  check(await viewer.present(seek), 'checkpoint')
  assert.equal(attempts.length, 0)
  wrongBasis = false
  reads.length = 0
  const valid = { ...seek, seq: 2 }
  check(await viewer.present(valid), 'notSubmitted')
  assert.equal(viewer.inspect(), undefined)
  assert.deepEqual(
    reads,
    Array.from({ length: 26 }, (_, i) => i),
  )
  wrongBasis = true
  reads.length = 0
  const retried = get(await viewer.present(valid))
  assert.deepEqual(reads, [])
  assert.deepEqual(retried.pose, attempts[0])
  assert.equal(attempts.length, 2)
  viewer.dispose()
})

test('P2-D a continuous edit within one damped rig does not reset its pose or seed', async () => {
  const body = { ...get(plan.inspect(0)).definition.body, damping: 0.4, shakeM: 0.06 }
  const one = get(derive(scene, 'eye', rig('steady', body)))
  const first = one.sections[0]
  const split = {
    ...one,
    sections: [
      { ...first, span: [0, 12] },
      { ...first, id: 'continued', entry: 'continuous', span: [12, first.span[1]] },
      ...one.sections.slice(1),
    ],
  }
  const before = get(presentation(get(compile(one, presets)), settings(), recording))
  const after = get(presentation(get(compile(split, presets)), settings(), recording))
  for (let frame = 0; frame <= 25; frame++) {
    const q = show(frame, frame + 1, 'take')
    const baseline = get(await before.present(q))
    const actual = get(await after.present(q))
    assert.deepEqual(actual.pose, baseline.pose)
    assert.equal(actual.history.cut, baseline.history.cut)
  }
  const jumped = get(await after.present({ ...show(14, 27, 'take'), intent: 'seek' }))
  assert.deepEqual(
    jumped.pose,
    get(await before.present({ ...show(14, 27, 'take'), intent: 'seek' })).pose,
  )
  before.dispose()
  after.dispose()
})

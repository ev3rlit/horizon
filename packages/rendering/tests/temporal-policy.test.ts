import assert from 'node:assert/strict'
import { test } from 'node:test'
import { uniformValues } from '../src/device/recording'
import { motionBlur } from '../src/features/post'
import {
  chooseScale,
  historyStep,
  temporalPolicySchema,
  renderScales,
  type ScaleState,
  type Transition,
} from '../src/features/temporal'
import { createTemporalView, temporalGroup } from '../src/host/temporal'
import { createDisplayGroup } from '../src/integration/group'
import { cycle, extent, feature, lifetime, pass, render, texture, update, write } from '../src/index'
import { fault } from '../src/ir/fault'
import { viewLayout } from '../src/shader/layout'
import { hardWorld, temporal } from './gpu/temporal.world'
import { camera, codeOf, output, setup, uniformsOf } from './host-kit'

const transition = (time: number, override: Partial<Transition> = {}): Transition => ({
  time,
  continuity: 'continuous',
  sameScope: true,
  sameProjectionModel: true,
  scale: [1, 1],
  ...override,
})

test('a cut wins over a scale change; compatible handoffs keep elapsed time', () => {
  const transitions = [
    [44.99, 45, { continuity: 'cameraCut' }, 'reset'],
    [107.99, 108, {}, 'keep'],
    [119.99, 120, { continuity: 'handoff' }, 'keep'],
    [120, 41.5, {}, 'reset'],
    [41.5, 41.7, { continuity: 'seek' }, 'reset'],
    [41.5, 41.7, {}, 'keep'],
    [41.5, 41.7, { scale: [2, 3] }, 'revalidate'],
    [41.5, 41.7, { continuity: 'worldReplaced' }, 'reset'],
    [2, 2, { scale: [2, 2] }, 'keep'],
    [2, 3, { sameScope: false, scale: [2, 3] }, 'reset'],
    [2, 3, { continuity: 'handoff', sameProjectionModel: false }, 'reset'],
  ] as const
  for (const [from, to, change, storage] of transitions) {
    assert.deepEqual(historyStep(transition(from), transition(to, change)), {
      cut: storage === 'reset',
      delta: storage === 'reset' ? 0 : to - from,
      storage,
    })
  }
  assert.deepEqual(historyStep(null, transition(0)), { cut: true, delta: 0, storage: 'reset' })
  assert.throws(() => historyStep(null, transition(NaN)), codeOf('render.time'))
  assert.throws(
    () => historyStep(transition(-Number.MAX_VALUE), transition(Number.MAX_VALUE)),
    codeOf('render.time'),
  )
  assert.throws(() => historyStep(null, transition(0, { scale: [1, 0] })), codeOf('render.viewScale'))
})

const start: ScaleState = Object.freeze({ level: 0, high: 0, low: 0, sinceSwitch: 0, lastSeq: -1 })
const cost = (seq: number, milliseconds: number | null, level = 0) => ({
  seq,
  level,
  milliseconds,
  targetMs: 10,
})

test('three expensive samples after 12 valid observations lower scale; 30 spare ones restore it', () => {
  let state = start
  for (let i = 0; i < 42; i++) {
    const { next, reason } = chooseScale(state, cost(i, i < 9 ? 9 : i < 12 ? 11 : 7, state.level))
    assert.equal(reason, i === 11 ? 'over' : i === 41 ? 'spare' : 'hold')
    assert.equal(next.level, i < 11 || i === 41 ? 0 : 1)
    state = next
  }
  assert.deepEqual(state, { ...start, lastSeq: 41 })
  const early = chooseScale({ ...start, high: 2, sinceSwitch: 2 }, cost(3, 11))
  assert.equal(early.reason, 'hold')
  assert.equal(early.next.sinceSwitch, 3)
})

test('the policy ignores duplicates, revokes runs on missing times and respects closed thresholds and limits', () => {
  const long = { ...start, sinceSwitch: 14, high: 2, lastSeq: 13 }
  for (const sample of [cost(13, 11), cost(12, null), cost(14, 11, 1)]) {
    const stale = chooseScale(long, sample)
    assert.equal(stale.reason, 'stale')
    assert.equal(stale.next, long)
  }
  for (const value of [null, NaN, -1, Infinity]) {
    const missed = chooseScale(long, cost(14, value))
    assert.equal(missed.reason, 'missing')
    assert.deepEqual(missed.next, { ...long, lastSeq: 14, high: 0 })
    assert.equal(chooseScale(missed.next, cost(15, 11)).next.high, 1)
  }
  for (const value of [10.5, 8]) {
    const atBoundary = chooseScale(long, cost(14, value))
    assert.equal(atBoundary.next.high, 0)
    assert.equal(atBoundary.next.low, 0)
  }
  assert.equal(chooseScale(long, cost(14, 11), { maxLevel: 0 }).reason, 'hold')
  assert.equal(
    chooseScale({ ...long, high: 0, low: 29, level: 2, sinceSwitch: 29 }, cost(14, 7, 2), {
      minLevel: 2,
    }).reason,
    'hold',
  )
  for (const targetMs of [0, -1, NaN, Infinity]) {
    assert.throws(() => chooseScale(start, { ...cost(0, 11), targetMs }), codeOf('render.viewScale'))
  }
  assert.equal(
    temporalPolicySchema.safeParse({ deviceGeneration: 0, targetMs: 1, minLevel: 2, initial: 1 })
      .success,
    false,
  )
  assert.equal(
    temporalPolicySchema.safeParse({ deviceGeneration: 0, targetMs: 1, maxLevel: 4 }).success,
    false,
  )
})

const policy = { targetMs: 10, deviceGeneration: 1 }
const request = (seq: number) => ({ seq, time: seq / 60, continuity: 'continuous' as const })

for (const compute of [true, false]) {
  test(`changing resolution keeps output histories, a cut discards both, compute=${compute}`, async () => {
    const { view, renderer, device, work } = setup({ recording: { compute } })
    const size = [1393, 601] as const
    try {
      for (const blur of [false, true]) {
        const begin = work('temporal.accumulate').length
        const document = blur ? temporal({}, motionBlur()) : temporal()
        const v = await view({ id: 'speed' + Number(blur), world: hardWorld(), document, size })
        const controller = createTemporalView(v, policy)
        for (let seq = 0; seq < 12; seq++) {
          const ticket = await controller.render(request(seq))
          const result = controller.observe(ticket, seq < 9 ? 9 : 11)
          assert.equal(result.next.level, seq === 11 ? 1 : 0)
        }
        assert.deepEqual(v.inspect().renderSize, size)
        const first = await controller.render(request(12))
        assert.equal(first.storage, 'revalidate')
        assert.deepEqual(first.scale, renderScales.quality)
        assert.deepEqual(v.inspect().renderSize, [929, 401])
        assert.deepEqual(v.inspect().outputSize, size)
        assert.equal(await controller.render(request(12)), first)
        await assert.rejects(
          controller.render({ ...request(12), time: 99 }),
          codeOf('render.frameIdentity'),
        )
        await controller.render({ ...request(13), continuity: 'seek' })
        await controller.render(request(14))
        const observed = work('temporal.accumulate').slice(begin).map(uniformsOf)
        for (const key of ['valid_history', 'valid_surface'])
          assert.deepEqual(
            observed.map((x) => x[key][0]),
            [0, ...Array(12).fill(1), 0, 1],
          )
        assert.equal(work('motionBlur.apply').length, blur ? 15 : 0)
        controller.dispose()
        v.dispose()
      }
    } finally {
      renderer.dispose()
      assert.deepEqual(device.live, [])
      device.dispose()
    }
  })
}

test('at 46 m/s the stable view matrices reproduce two depths independently of jitter', async () => {
  const { view, renderer, work } = setup()
  try {
    const v = await view({
      document: temporal(),
      world: hardWorld(),
      camera,
      size: [640, 320],
      jitter: true,
    })
    const controller = createTemporalView(v, policy)
    let seq = 0
    for (const fps of [60, 24]) {
      await v.update({ camera })
      await controller.render({ seq: seq++, time: 0, continuity: 'cameraCut' })
      const distance = 46 / fps
      await v.update({ camera: { ...camera, position: [distance, 0, 10] } })
      await controller.render({ seq: seq++, time: 1 / fps, continuity: 'continuous' })
      const job = work('temporal.prepare').at(-1)!
      const bindings = job.kind === 'compute' ? job.bindings : job.batches[0].bindings
      const block = bindings.find((x) => x.name === 'view')
      assert.ok(block?.kind === 'uniform')
      const data = uniformValues(viewLayout, Uint8Array.from(block.bytes))
      assert.notDeepEqual(data.jitter, data.previousJitter)
      for (const depth of [4, 12]) {
        // Stable projection of a stationary point on the previous optical axis.
        const uv = (m: readonly number[]) =>
          0.5 +
          (0.5 * (-distance * m[0] - depth * m[8] + m[12])) / (-distance * m[3] - depth * m[11] + m[15])
        const expected = -distance / (4 * depth * Math.tan(camera.fov / 2))
        const motion = uv(data.stableViewProjection) - uv(data.previousViewProjection)
        assert.ok(Math.abs(motion - expected) < 1e-6)
      }
    }
    controller.dispose()
  } finally {
    renderer.dispose()
  }
})

const sky = render.define(
  'sky',
  feature(
    'sky',
    { category: 'sky', description: 'A shared light.' },
    cycle('sky.make', { update: update.frequency(8), parts: 4 }),
    texture('sky.color', {
      format: 'rgba16float',
      size: extent.fixed(16, 16),
      lifetime: lifetime.persistent('world'),
    }),
    pass.image('sky.draw', {
      cycle: 'sky.make',
      writes: [write('sky.color', { as: 'color' })],
      program: 'fn kernel(id: vec3u) -> Out { return Out(vec4f(1.0)); }',
    }),
  ),
  output('sky.color'),
)

test('delayed per-view costs do not alter an open group or duplicate shared work after rejection', async () => {
  const { view, renderer, device, work } = setup()
  const group = createDisplayGroup()
  try {
    const views = await Promise.all(['left', 'right'].map((id) => view({ id, document: sky })))
    const [a, b] = views.map((v) => createTemporalView(v, policy))
    let left
    for (let i = 0; i < 12; i++) {
      const frame = temporalGroup([await a.prepare(request(i)), await b.prepare(request(i))])
      const report = group.render({ ...frame, views })
      left = a.accept(report)
      assert.equal(b.observe(left, 11).reason, 'stale')
      if (i < 11) a.observe(left, i < 9 ? 9 : 11)
      b.observe(b.accept(report), 9)
    }
    // Jump to the next due shared update.
    const crossing = { ...request(12), time: 0.25 }
    const first = await a.prepare(crossing)
    const second = await b.prepare(crossing)
    const count = work('sky.draw').length
    let submissions = 0
    const begin = device.begin.bind(device)
    device.begin = (n) => {
      const encoder = begin(n)
      return {
        ...encoder,
        submit() {
          if (++submissions === 3) throw fault('frameDropped', [], 'retry')
          encoder.submit()
        },
      }
    }
    assert.throws(() => group.render({ ...temporalGroup([first, second]), views }), /retry/)
    assert.equal(a.observe(left!, 11).reason, 'over')
    assert.equal(a.observe(left!, 11).reason, 'stale')
    assert.equal(await a.prepare(crossing), first)
    assert.equal(await b.prepare(crossing), second)
    assert.equal(a.inspect().level, 1)
    assert.equal(b.inspect().level, 0)
    const retried = group.render({ ...temporalGroup([first, second]), views })
    assert.equal(submissions, 4)
    assert.deepEqual(
      retried.submissions.map((r) => r.owner),
      [null, 'left', 'right'],
    )
    assert.equal(new Set(retried.submissions.map((r) => r.submission)).size, 3)
    assert.equal(work('sky.draw').length, count + 1)
    const old = a.accept(retried)
    assert.equal(old.level, 0)
    assert.equal(old, a.accept(retried))
    assert.equal(a.observe(old, 11).reason, 'stale')
    b.accept(retried)
    const next = { ...request(13), time: 0.25 + 1 / 60 }
    const frame = temporalGroup([await a.prepare(next), await b.prepare(next)])
    const receipt = group.render({ ...frame, views })
    assert.equal(a.accept(receipt).storage, 'revalidate')
    assert.equal(b.accept(receipt).storage, 'keep')
    assert.deepEqual(
      views.map((v) => v.inspect().renderSize),
      [
        [43, 22],
        [64, 32],
      ],
    )
    const replacement = createTemporalView(views[0], { ...policy, deviceGeneration: 2 })
    await assert.rejects(replacement.render(request(14)), codeOf('render.frameIdentity'))
    assert.equal(replacement.observe(a.accept(receipt), 11).reason, 'stale')
    assert.deepEqual(replacement.inspect(), start)
    replacement.dispose()
    a.dispose()
    b.dispose()
  } finally {
    group.dispose()
    renderer.dispose()
    assert.deepEqual(device.live, [])
  }
})

test('the view timer consumes only the requested submission and cannot invent missing GPU time', async () => {
  const { view, device, renderer } = setup()
  const v = await view()
  const c = createTemporalView(v, policy)
  const recorded = device.timing.bind(device)
  try {
    device.timing = () => null
    const t = await c.render(request(0))
    assert.equal(c.poll(t), undefined)
    assert.equal(recorded()?.frame, t.submission)
    device.timing = () => ({
      frame: t.submission,
      gpu: 11,
      passes: [{ label: 'draw', begin: 0, end: 11, milliseconds: 11 }],
    })
    assert.equal(c.poll(t)?.next.high, 1)
    assert.equal(c.poll(t)?.reason, 'stale')
    device.timing = recorded
    const t1 = await c.render(request(1))
    const t2 = await c.render(request(2))
    assert.equal(c.poll(t1)?.reason, 'missing')
    assert.equal(c.poll(t2)?.reason, 'missing')
    assert.equal(c.inspect().high, 0)
  } finally {
    c.dispose()
    renderer.dispose()
    assert.deepEqual(device.live, [])
  }
})

test('matching view names on different renderers cannot exchange receipts', async () => {
  const a = setup(),
    b = setup()
  const group = createDisplayGroup()
  try {
    const v = await a.view()
    const other = await b.view()
    const controller = createTemporalView(v, policy)
    const frame = await controller.prepare(request(1))
    const wrong = group.render({ ...frame, views: [other] })
    assert.throws(() => controller.accept(wrong), codeOf('render.frameIdentity'))
    assert.equal((await controller.render(request(1))).frame, 0)
    controller.dispose()
  } finally {
    group.dispose()
    a.renderer.dispose()
    b.renderer.dispose()
  }
})

test('a cut in the second view invalidates only its history and is part of group identity', async () => {
  const { view, renderer, work } = setup()
  const group = createDisplayGroup()
  try {
    const views = [await view({ id: 'left' }), await view({ id: 'right' })]
    const [a, b] = views.map((v) => createTemporalView(v, policy))
    for (let seq = 0; seq < 3; seq++) {
      const first = await a.prepare(request(seq))
      const second = await b.prepare({ ...request(seq), sameScope: seq !== 1 })
      const grouped = { ...temporalGroup([first, second]), views }
      const accepted = group.render(grouped)
      a.accept(accepted)
      b.accept(accepted)
      if (seq === 1) {
        assert.equal(grouped.cut, false)
        assert.deepEqual(grouped.cuts, { right: true })
        assert.throws(() => group.render({ ...grouped, cuts: {} }), codeOf('render.frameIdentity'))
        assert.throws(
          () => temporalGroup([first, { ...second, time: 3 }]),
          codeOf('render.frameIdentity'),
        )
        assert.throws(() => temporalGroup([first, first]), codeOf('render.frameIdentity'))
        assert.equal(group.render(grouped), accepted)
      }
    }
    assert.deepEqual(
      work('temporal.resolve').map((x) => uniformsOf(x).valid_history[0]),
      [0, 0, 1, 0, 1, 1],
    )
    a.dispose()
    b.dispose()
  } finally {
    group.dispose()
    renderer.dispose()
  }
})

test('an uncertain submission does not advance the controller or permit replay', async () => {
  const { view, renderer, device } = setup()
  try {
    const v = await view()
    const control = createTemporalView(v, policy)
    await assert.rejects(control.render({ ...request(0), time: Infinity }), codeOf('render.time'))
    let calls = 0
    const begin = device.begin.bind(device)
    device.begin = (n) => ({
      ...begin(n),
      submit() {
        calls++
        throw Error('unknown')
      },
    })
    for (let i = 0; i < 2; i++)
      await assert.rejects(control.render(request(0)), codeOf('render.displayFrame'))
    assert.equal(calls, 1)
    assert.equal((await control.prepare(request(1))).storage, 'reset')
    assert.throws(() => control.accept({ seq: 1, views: ['foreign'] }), codeOf('render.frameIdentity'))
    control.dispose()
    await assert.rejects(control.render(request(2)), codeOf('render.disposed'))
  } finally {
    renderer.dispose()
  }
})

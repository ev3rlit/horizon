import test from 'node:test'
import assert from 'node:assert/strict'
import * as c from '../../packages/engine/src/composition/index.js'
import { compileWorlds } from '../../packages/engine/src/worlds/index.js'
import {
  compileStreaming,
  streaming,
  grid,
  chunk,
  meters,
} from '../../packages/engine/src/streaming/index.js'
import {
  authorize,
  interpolate,
  pin,
  valid,
  fork,
  readiness,
  demand,
  pagePool,
  queuePages,
  publish,
  reserve,
  release,
  coverage,
  type Page,
  type ObservationQuery,
} from '../../packages/engine/src/observation/index.js'
import { cases, denied, take } from './host-fixture.js'
import { historyStep } from '../../packages/rendering/src/features/temporal/policy.js'
import { compile } from '../../packages/engine/src/cinematic/index.js'
import { presentation } from '../../packages/engine/src/cinematic/render.js'
import { ok } from '../../packages/engine/src/cinematic/result.js'
import { presets, scene, request, settings } from './fixture.js'

const grant = () =>
  authorize({ id: 'public1', scope: 'testWorld', generation: 3, fields: ['x'], span: [0, 7801] })

test('P1-C · a declared failFrame blocks fallback submission until exact readiness for every use', async () => {
  const sources = {
    play: 'live',
    watch: 'public',
    preview: 'take',
    master: 'take',
    set: 'stage',
  } as const
  for (const use of ['play', 'watch', 'preview', 'master', 'set'] as const) {
    const build = (late: 'failFrame' | 'markedProxy' | 'safeView') =>
      compile(
        {
          ...scene,
          uses: { ...scene.uses, [use]: { ...scene.uses[use]!, late } },
        },
        presets,
      )
    const plan = take(build('failFrame'))
    let submissions = 0
    const view = take(
      presentation(plan, settings('policy', use), {
        historyStep,
        async submit(frame) {
          return ok({
            ...frame.history,
            submission: ++submissions,
            deviceGeneration: 1,
            view: frame.candidate.trace.view,
            sequence: frame.candidate.trace.seq,
          })
        },
      }),
    )
    const first = take(await view.present({ ...request(0, 1, sources[use]), aspect: 2 }))
    const next = { ...request(1, 2, sources[use]), aspect: 2, ready: false, fallback: first.pose }
    denied(await view.present({ ...next, elapsedMs: 300 }), 'cine.notReady')
    denied(await view.present({ ...next, elapsedMs: 5000 }), 'cine.missing')
    assert.equal(submissions, 1)
    assert.equal(view.inspect(), first)
    assert.equal(take(await view.present({ ...next, ready: true })).quality, 'exact')
    assert.equal(submissions, 2)
    view.dispose()
    const prohibited = use === 'preview' ? 'safeView' : 'markedProxy'
    denied(build(prohibited), 'cine.authority')
    denied(readiness(use, false, 300, prohibited), 'cine.authority')
  }
})
const query = (at: number, x: number): ObservationQuery => ({
  source: 'live',
  scope: 'testWorld',
  generation: 3,
  revision: 7,
  at,
  committedThrough: at,
  values: { x },
})

test('P3-A · a supplied observation clock and coordinate space need stable names', () => {
  const g = grant()
  const read = take(pin(query(0, 1), g))
  assert.equal(read.producerClock, 'game')
  assert.equal(read.frameOfReference, g.scope)
  read.release()
  for (const name of ['producerClock', 'frameOfReference']) {
    for (const value of [null, 0, {}, ' ', '']) {
      denied(pin({ ...query(0, 1), [name]: value }, g), 'cine.schema')
    }
  }
})

test('P2-D / P3-A · immutable public projection, bounded holds and interpolation, no missing data fallback', () => {
  const g = grant()
  const { through, denyFuture } = cases['P2-D']
  const values = {
    x: [1, 2],
    get hidden(): never {
      throw new Error('private getter')
    },
  }
  const obs = take(pin({ ...query(through, 2), values, dependencies: { x: ['a'], hidden: ['b'] } }, g))
  values.x[0] = 7
  assert.deepEqual(obs.values, { x: [1, 2] })
  assert.deepEqual(obs.dependencies, ['a'])
  assert.throws(() => {
    ;(obs.values.x as number[])[0] = 5
  })
  assert.ok(valid(obs))
  obs.release()
  assert.ok(!valid(obs))
  denied(pin({ ...query(through, 2), at: denyFuture }, g), 'cine.future')
  denied(pin({ ...query(through, 2), generation: 2 }, g), 'cine.generation')
  denied(pin({ ...query(through, 2), fields: ['hidden'] }, g), 'cine.authority')
  denied(pin({ ...query(through, 2), values: {} }, g), 'cine.missing')
  denied(pin({ ...query(through, 2), latest: through + 2 }, g), 'cine.notReady')
  denied(pin(query(7801, 0), g), 'cine.range')
  assert.equal(take(pin({ ...query(through, 2), latest: through + 1 }, g)).quality, 'hold')
  const a = take(pin({ ...query(through, 2), source: 'take' }, g))
  const b = take(pin({ ...query(denyFuture, 3), source: 'take' }, g))
  assert.equal(take(interpolate(a, b, 'x', through + 0.5, true)), 2.5)
  denied(interpolate(a, b, 'x', through + 0.5, false), 'cine.missing')
  denied(interpolate(a, b, 'x', through + 2, true), 'cine.range')
  const stage = take(pin({ ...query(through, 1), source: 'stage' }, g))
  denied(interpolate(stage, b, 'x', through + 0.5, true), 'cine.missing')
  g.revoke()
  assert.ok(!valid(stage))
  denied(interpolate(a, b, 'x', through + 0.5, true), 'cine.authority')
  denied(pin(query(0, 0), g), 'cine.authority')
})

const game = c.game(
  c.entity(
    'Actor',
    c.component('x', 0),
    c.when(c.event('move'), c.increment('x', 1), c.emit('moveOut', 1)),
  ),
)
test('P3-A · prediction is isolated, disposed and recreated from the same world snapshot', () => {
  const live = compileWorlds({ version: 1, definitions: [{ id: 'game', game }] }).create()
  const h = live.instantiate('game', 'actor', 71)
  let sent = 0,
    closed = 0
  live.subscribe(h, () => {
    sent++
  })
  live.start(h)
  const seed = live.snapshot(h)
  const port = {
    open: (saved: typeof seed) => live.fork(saved, 'prediction'),
    advance: (branch: typeof h, ticks: number) => {
      live.post(branch, 'move')
      live.step(branch, ticks)
    },
    projection: (branch: typeof h): ObservationQuery => ({
      ...query(1, live.read(branch, c.ref('Actor', 'x'))!),
      source: 'fork',
    }),
    close: (branch: typeof h) => {
      live.dispose(branch)
      closed++
    },
  }
  try {
    const a = take(fork(port, seed, 1, grant()))
    const b = take(fork(port, seed, 1, grant()))
    assert.deepEqual(a.values, { x: 1 })
    assert.deepEqual(a.values, b.values)
    assert.equal(closed, 2)
    assert.deepEqual(live.snapshot(h), seed)
    assert.equal(sent, 0)
  } finally {
    live.close()
  }
})

test('P3-A · external processors without serializable state surface the original world refusal', () => {
  const external: c.Processor = {
    id: 'Socket',
    version: 1,
    link: () => ({
      dependencies: { reads: [], writes: [], emits: ['send'] },
      open: () => ({
        api: {},
        save() {
          throw Error('unportable')
        },
        dispose() {},
      }),
    }),
  }
  const source = { ...game, processors: [{ id: 'Socket', version: 1, parameters: {} }] }
  const live = compileWorlds(
    { version: 1, definitions: [{ id: 'game', game: source }] },
    { processors: [external] },
  ).create()
  const h = live.instantiate('game', 'live')
  live.start(h)
  try {
    const result = fork(
      {
        open: () => live.fork(live.snapshot(h), 'prediction'),
        advance: () => assert.fail('must not advance'),
        projection: () => assert.fail('must not read live'),
        close: () => assert.fail('no branch'),
      },
      undefined,
      1,
      grant(),
    )
    denied(result, 'world.unsupported')
    if (!result.ok) assert.equal(result.error.context.system, 'Socket')
    assert.equal(live.inspect(h).status, 'running')
  } finally {
    live.close()
  }
})

test('P3-B · negative origin, signed cell and area edges, independent cut demand via read-only streaming selection', () => {
  const input = cases['P3-B']
  const requests = input.xM.map((xM: number) => take(demand({ ...input, xM, space: 'm' })))
  assert.deepEqual(
    requests.map((r: { cell: number }) => r.cell),
    [-1, 0, 0, 1],
  )
  assert.equal(requests[0].localM, 1023.75)
  assert.equal(requests[0].leadM, 23)
  assert.deepEqual(requests[0].areas, [-1, 0, -10])
  const plan = compileStreaming(
    streaming(
      'Map',
      grid(meters(64)),
      chunk('before', -1, 0, game),
      chunk('at', 0, 0, game),
      chunk('cut', -10, 0, game),
    ),
  )
  assert.deepEqual(
    requests[0].areas.flatMap((i: number) => take(plan.select(i * 64, 0))),
    ['before', 'at', 'cut'],
  )
  denied(demand({ ...input, xM: 0, space: 'ft' }), 'cine.space')
  denied(demand({ ...input, xM: 0, space: 'm', allowed: (i: number) => i >= 0 }), 'cine.authority')
  assert.deepEqual(
    take(demand({ ...input, space: 'm', speed: -46, xM: 0, cutM: undefined })).areas,
    [0, -1],
  )
})

const page = (id: string, bytes: number): Page => ({
  grantClass: 'public1',
  artifactDigest: 'digest' + id,
  output: 'surface',
  page: id,
  quality: 'fine',
  bytes,
})
test('P1-C / P3-C · physical admission includes transfers and pending fences, cancellation is per reader', () => {
  const fixture = cases['P3-C'],
    g = grant()
  const pool = pagePool('gpu', fixture.limit)
  const [a, b, c] = fixture.bytes
  const base = take(reserve(pool, page('base', a), g))
  const active = take(reserve(pool, page('old', b), g))
  const watch = take(reserve(pool, page('old', b), g))
  const old = take(pool.begin(active, 48))
  release(pool, active)
  take(pool.ready(old.ticket, 'digestold'))
  take(pool.publish([watch]))
  const fence = take(pool.submit([watch]))
  release(pool, watch)
  const reject = reserve(pool, page('next', c), g)
  denied(reject, 'cine.budget')
  if (!reject.ok) assert.equal(reject.error.context.short, fixture.short)
  assert.equal(pool.stats().retiring, 1)
  pool.complete({ ...fence })
  assert.equal(pool.stats().used, 80)
  pool.complete(fence)
  const next = take(reserve(pool, page('next', c), g))
  assert.equal(pool.stats().used, fixture.after)
  denied(pool.begin(next, 1), 'cine.budget')
  const load = take(pool.begin(next, 64))
  denied(publish(pool, [next]), 'cine.notReady')
  release(pool, next)
  assert.equal(pool.stats().used, 96)
  denied(pool.ready(load.ticket, 'digestnext'), 'cine.stale')
  assert.equal(pool.stats().used, 32)
  pool.lose()
  denied(pool.begin(base, 32), 'cine.stale')
  assert.equal(pool.stats().used, 0)
  const again = take(pool.reserve(page('next', c), g))
  const retry = take(pool.begin(again, c))
  denied(pool.ready(retry.ticket, 'stale'), 'cine.stale')
  const last = take(pool.begin(again, c))
  take(pool.ready(last.ticket, 'digestnext'))
  take(pool.publish([again]))
  assert.deepEqual(pool.resident(g), [page('next', c)])
  g.revoke()
  assert.equal(pool.stats().used, 0)
  assert.equal(take(readiness('play', false, 300)), 'safeView')
  assert.equal(take(readiness('watch', false, 300)), 'safeView')
  assert.equal(take(readiness('preview', false, 300)), 'markedProxy')
  assert.equal(take(readiness('master', false, 300)), 'waiting')
  denied(readiness('master', false, 5000), 'cine.missing')
  assert.equal(take(readiness('play', true, 300)), 'exact')
})

test('P3-C · all children or their complete parent, per-grant deduplication with hidden requests isolated', () => {
  const g = grant(),
    pool = pagePool('gpu', 1024)
  const prepare = (id: string) => {
    const lease = take(pool.reserve(page(id, 32), g))
    const read = take(pool.begin(lease, 32))
    take(pool.ready(read.ticket, 'digest' + id))
    return lease
  }
  const p = prepare('full')
  take(pool.publish([p]))
  const prior = pool.resident(g)
  const children = [prepare('left'), prepare('right')]
  const f = cases['P3-C']
  denied(pool.publish(children, { parent: f.parent, children: f.bad }), 'cine.coverage')
  denied(pool.publish(children, { ...f, mips: false }), 'cine.mip')
  denied(pool.publish(children, { ...f, material: false }), 'cine.missing')
  denied(coverage(f.parent, [[0, 1], [2]]), 'cine.coverage')
  assert.deepEqual(pool.resident(g), prior)
  take(pool.publish(children, f))
  pool.release(p)
  assert.deepEqual(
    pool.resident(g).map((p) => p.page),
    ['left', 'right'],
  )
  assert.deepEqual(
    prior.map((p) => p.page),
    ['full'],
  )
  const r = {
    reader: 'left',
    page: page('left', 32),
    priority: 'optional' as const,
    deadline: 5,
    errorPx: 1,
  }
  const q = queuePages([
    r,
    { ...r, reader: 'right', priority: 'game' },
    { ...r, reader: 'private', page: { ...r.page, grantClass: 'private' } },
  ])
  assert.deepEqual(
    q.map((group) => group.map((a) => a.reader)),
    [['right', 'left'], ['private']],
  )
})

test('P3-B · read-only area selection preserves game activation and the save revision, whereas competing writers conflict', async () => {
  const { memoryStore } = await import('../../packages/engine/src/persistence/store.js')
  const plan = compileStreaming(
    streaming('Road', grid(meters(64)), chunk('before', -1, 0, game), chunk('at', 0, 0, game)),
  )
  const store = memoryStore(),
    live = plan.open(store)
  const forbidden = plan.open(store)
  try {
    take(await live.focus(0, 0))
    const at = take(live.get('at'))
    take(at.send('move'))
    const before = take(at.snapshot())
    const preview = take(demand({ xM: -0.25, speed: 46, leadSeconds: 0.5, space: 'm' }))
    assert.deepEqual(
      preview.areas.flatMap((i) => take(plan.select(i * 64, 0))),
      ['before', 'at'],
    )
    assert.deepEqual(live.active, ['at'])
    assert.equal(take(await store.read('stream.Road/at')), null)
    assert.deepEqual(take(at.snapshot()), before)
    take(await forbidden.focus(0, 0))
    take(await forbidden.suspend())
    const saved = take(await store.read('stream.Road/at'))
    assert.equal(saved?.revision, 1)
    denied(await live.suspend(), 'save.conflict')
    assert.deepEqual(take(at.snapshot()), before)
    assert.deepEqual(take(await store.read('stream.Road/at')), saved)
  } finally {
    take(forbidden.discard())
    take(live.discard())
  }
})

/** Reproduce the last three 03 motion states with identical checks after every
 * publication. Replacement keeps existing view handles. Rebuilding is a separate
 * cold-owner control and is not a legal swap under an outstanding lease. */
import assert from 'node:assert/strict'
import { count, stable, moving, options, start, element, make, updates } from './movement'
import { context, median, shift, time, bytes } from './measure'

const trial = Number(process.argv[2])
const eye = [20, 25, 10] as const
const policy = { strategy: 'clipmap', eye, radius: 64 } as const
const direction = [1, 0, 1] as const
const meta = context(trial, {
  count,
  stable,
  moving,
  ticks: [360, 420, 480],
  options,
  policy,
  direction,
})
type Route = 'patch' | 'replace' | 'rebuild'
const methods: Route[] = ['patch', 'replace', 'rebuild']
const initial = time(() => make(start))
let tree = initial.value
let view = tree.residency()
const first = time(() => view.prepare(policy, 8 * 1024 * 1024))
const run = (extent: number) => {
  const frames = [
    { extent, off: true, tick: 420 },
    { extent, off: false, tick: 480 },
  ]
  const reference = frames.map((frame) => {
    const oracle = make(frame)
    const a = oracle.query({ mode: 'full', direction })
    const b = oracle.query({
      mode: 'full',
      receiver: { position: eye, normal: [0, 0, -1] },
      from: stable,
      to: count,
    })
    return { flux: a.value, active: a.active, irradiance: b.value }
  })
  function pair(method: Route) {
    return frames.map((frame, i) => {
      const begin = performance.now()
      let work
      if (method === 'rebuild') {
        tree = make(frame)
        view = tree.residency()
      } else if (method === 'patch') work = tree.update(updates(frame))
      else work = tree.replace((id) => element(id, frame))
      const publish = performance.now()
      const pages = view.prepare(policy, 8 * 1024 * 1024)
      const prepared = performance.now()
      const read = view.query({ direction })
      const end = performance.now()
      assert.equal(read.status, 'ready')
      assert.equal(read.active, reference[i].active)
      assert(Math.abs(read.value - reference[i].flux) <= 1e-9 * Math.max(1, Math.abs(read.value)))
      const movingTerm = tree.query({
        receiver: { position: eye, normal: [0, 0, -1] },
        from: stable,
        to: count,
        tolerance: 0.001,
      })
      assert.equal(movingTerm.status, 'ready')
      const error = Math.abs(movingTerm.value - reference[i].irradiance)
      assert(error <= movingTerm.error + 1e-9)
      for (const id of [0, Math.max(0, extent - 1), stable - 1, stable, stable + 5000, count - 1]) {
        const expected = element(id, frame)
        assert.equal(tree.sample(id).radiance, expected.radiance)
        assert.deepEqual(tree.sample(id).position, expected.position)
      }
      return {
        method,
        tick: frame.tick,
        editMs: publish - begin,
        prepareMs: prepared - publish,
        readMs: end - prepared,
        totalMs: end - begin,
        work,
        pages,
        error,
        bound: movingTerm.error,
        value: read.value,
        active: read.active,
      }
    })
  }
  const permutations = methods.flatMap((_, i) => [shift(methods, i), shift(methods, i).toReversed()])
  const warm = shift(methods, trial - 1).flatMap(pair)
  const train = shift(permutations, trial).flatMap((order) => order.flatMap(pair))
  const profile = frames.map(({ tick }) => {
    const ms = (method: Route) =>
      median(train.filter((r) => r.method === method && r.tick === tick).map((r) => r.totalMs))
    return { tick, count, affected: extent + moving, patchMs: ms('patch'), replaceMs: ms('replace') }
  })
  const runs = shift(permutations, trial - 1).flatMap((order) => order.flatMap(pair))
  return { affected: extent + moving, reference, warm, train, profile, runs, memory: bytes() }
}
const cases = shift([0, 1000, 45000, stable], trial - 1).map(run)
console.log(JSON.stringify({ ...meta, initialMs: initial.ms, firstCopyMs: first.ms, cases }))

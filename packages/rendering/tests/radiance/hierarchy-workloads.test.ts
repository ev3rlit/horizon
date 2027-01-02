import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as radiance from '@everlight/rendering/radiance'

const count = 100000
const street = () =>
  radiance.hierarchy(count, (i) => ({
    position: [i, 0, 0],
    area: 1 + (i % 2),
    luminance: [1 + (i % 3), 2 + (i % 5), 3 + (i % 7)],
  }))
const median = (values: readonly number[]) => [...values].sort((a, b) => a - b)[1]
function time<T>(fn: () => T) {
  const begin = performance.now(),
    result = fn()
  return { ms: performance.now() - begin, result }
}

// Narrow, closed shutters alternate over one local section of street.
function shutters(x: number): NonNullable<radiance.HierarchyQuery['visibility']> {
  return ({ from, to }) => (to <= x - 16 || from >= x + 16 ? 1 : to === from + 1 ? from % 2 : null)
}

test('R01: select only after time and quality comparisons. A discontinuous shadow forces the tree back to individual elements.', (t) => {
  const h = street()
  const cases: Readonly<Record<string, radiance.HierarchyQuery>> = {
    cold: {},
    revisit: { visibility: shutters(512) },
    jump: { visibility: ({ from, to }) => (to === from + 1 ? from % 2 : null) },
  }
  for (const [profile, q] of Object.entries(cases)) {
    const full: number[] = [],
      tree: number[] = [],
      auto: number[] = []
    const oracle = h.query({ ...q, mode: 'full' })
    let visited = 0,
      evaluated = 0
    for (let i = 0; i < 3; i++) {
      const a = time(() => h.query({ ...q, mode: 'full' }))
      const b = time(() => h.query({ ...q, mode: 'tree' }))
      assert.deepEqual(a.result.value, oracle.value)
      assert.deepEqual(b.result.value, oracle.value)
      assert.equal(b.result.error, 0)
      visited = b.result.visited
      evaluated = b.result.evaluated
      full.push(a.ms)
      tree.push(b.ms)
    }
    const costs = {
      profile,
      tree: { profile, cpuMs: median(tree), gpuMs: 0, setupMs: 0 },
      full: { profile, cpuMs: median(full), gpuMs: 0, setupMs: 0 },
    }
    const selected = median(tree) <= median(full) ? 'tree' : 'full'
    for (let i = 0; i < 3; i++) {
      const c = time(() => h.query({ ...q, mode: 'auto', costs }))
      assert.equal(c.result.mode, selected)
      assert.deepEqual(c.result.value, oracle.value)
      assert.equal(c.result.status, 'ready')
      auto.push(c.ms)
    }
    if (profile === 'jump') assert.equal(evaluated, count)
    else assert(evaluated <= 64)
    t.diagnostic(
      JSON.stringify({
        profile,
        count,
        selected,
        visited,
        evaluated,
        fullMs: full,
        treeMs: tree,
        autoMs: auto,
      }),
    )
  }
})

test('P1: camera-centred levels and sparse boxes transfer only changed payloads at a jump and at a one-window edit', (t) => {
  for (const strategy of ['sparse', 'clipmap'] as const) {
    const trial: number[][] = []
    for (let i = 0; i < 3; i++) {
      const h = street(),
        view = h.residency()
      assert.throws(() => view.query())
      const moves: number[] = []
      for (const [frame, x] of [512, 512, 81234].entries()) {
        const policy: radiance.TilePolicy =
          strategy === 'clipmap'
            ? { strategy, eye: [x, 0, 4], radius: 128 }
            : { strategy, regions: [{ minimum: [x - 128, -128, -128], maximum: [x + 128, 128, 128] }] }
        const q = { visibility: shutters(x) }
        const oracle = h.query({ ...q, mode: 'full' })
        const { ms, result } = time(() => {
          const stats = view.prepare(policy)
          const out = view.query(q)
          return { stats, out }
        })
        const { stats, out } = result
        assert.equal(out.status, 'ready')
        assert.deepEqual(out.value, oracle.value)
        assert(stats.elements < 400)
        assert(stats.bytes < h.bytes)
        assert.equal(stats.incoming === 0, frame === 1)
        assert.deepEqual(
          view.query({ from: x - 7, to: x + 10 }).value,
          h.query({ from: x - 7, to: x + 10 }).value,
        )
        assert.equal(view.query({ from: 99001, to: 99008 }).reason, 'residency')
        if (i === 0)
          t.diagnostic(
            JSON.stringify({
              strategy,
              frame,
              x,
              ...stats,
              visited: out.visited,
              evaluated: out.evaluated,
            }),
          )
        if (frame === 2) {
          const movement = h.update([{ index: x, position: [x, 0, i + 1], luminance: 12 + i }])
          assert.throws(() => view.query())
          const updated = view.prepare(policy)
          assert(updated.reused > 0)
          assert.equal(
            updated.incoming,
            movement.writtenBytes - movement.stagedBytes - movement.visited * 8 + h.leafSize * 80,
          )
          assert.deepEqual(view.query(q).value, h.query({ ...q, mode: 'full' }).value)
        }
        moves.push(ms)
      }
      trial.push(moves)
    }
    t.diagnostic(JSON.stringify({ strategy, coldRevisitJumpMs: trial }))
  }
})

test('P1: no nonresident raw fallback. A resident coarse interval can answer only if the whole tolerance is met.', () => {
  const h = street()
  const a = h.residency()
  const view = { strategy: 'sparse', regions: [] } as const
  const stats = a.prepare(view)
  assert.equal(stats.pages, 1)
  assert.equal(stats.elements, 0)
  assert.deepEqual(a.query().value, h.query().value)
  const q = { visibility: shutters(34000) }
  const unresolved = a.query(q)
  assert.equal(unresolved.reason, 'residency')
  assert.equal(unresolved.evaluated, 0)
  const allowed = a.query({ ...q, tolerance: unresolved.error })
  assert.equal(allowed.status, 'ready')
  const full = h.query({ ...q, mode: 'full' })
  full.value.forEach((v, i) => assert(Math.abs(allowed.value[i] - v) <= allowed.error))
  const other = h.residency()
  other.prepare({ strategy: 'clipmap', eye: [34000, 0, 0], radius: 40 })
  assert.deepEqual(other.query(q).value, full.value)
  assert.equal(a.query(q).reason, 'residency')
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as radiance from '@everlight/rendering/radiance'

const sizes = [1_000, 10_000, 100_000]
if (process.env.EVERLIGHT_RADIANCE_STRESS === '1') sizes.push(1_000_000, 10_000_000)
const measure = <T>(work: () => T) => {
  const start = performance.now(),
    value = work()
  return { ms: performance.now() - start, value }
}
const median = (times: number[]) => [...times].sort((a, b) => a - b)[1]

for (const count of sizes)
  test('T10 | linear CPU emission and a fixed dark divider over ' + count + ' elements', (t) => {
    const build = measure(() =>
      radiance.hierarchy(count, (i) => ({
        position: [i % 128, Math.floor(i / 128) % 128, Math.floor(i / 16384)],
        area: 1 + (i % 2),
        luminance: [i % 8, (i % 12) / 4, Math.floor((i % 8) / 2)],
      })),
    )
    const tree = build.value
    const divider = Math.floor(count / 3)
    const visibility: NonNullable<radiance.HierarchyQuery['visibility']> = ({ from, to }) =>
      to <= divider ? 1 : from >= divider ? 0 : null
    const full: number[] = [],
      cut: number[] = []
    for (let i = 0; i < 3; i++) {
      const a = measure(() => tree.query({ mode: 'full' }))
      const b = measure(() => tree.query({ mode: 'tree' }))
      assert.equal(a.value.evaluated, count)
      assert.deepEqual(b.value.value, a.value.value)
      assert.equal(b.value.visited, 1)
      assert.equal(b.value.evaluated, 0)
      full.push(a.ms)
      cut.push(b.ms)
    }
    const masked = tree.query({ visibility }),
      reference = tree.query({ mode: 'full', visibility })
    assert.deepEqual(masked.value, reference.value)
    assert(masked.evaluated <= tree.leafSize)
    const verify = () => assert.deepEqual(tree.query().value, tree.query({ mode: 'full' }).value)
    const edit = tree.update([{ index: 1, luminance: 0 }])
    assert.equal(edit.evaluated, tree.leafSize)
    verify()
    const countByDistrict = Math.floor(count / 100)
    const floor = tree.update(
      Array.from({ length: tree.leafSize }, (_, i) => ({ index: 32 + i, luminance: 0 })),
    )
    assert.equal(floor.evaluated, tree.leafSize)
    verify()
    const blackout = tree.update(
      Array.from({ length: countByDistrict }, (_, i) => ({ index: 128 + i, luminance: 0 })),
    )
    assert(blackout.evaluated <= countByDistrict + tree.leafSize)
    verify()
    const moved = tree.update(
      Array.from({ length: countByDistrict }, (_, i) => ({
        index: count - i - 1,
        position: [i, 0, 0.75] as const,
      })),
    )
    assert(moved.evaluated <= countByDistrict + tree.leafSize)
    const receiver = { position: [0, 0, 2], normal: [0, 0, -1] } as const
    const near = { receiver, from: count - countByDistrict, to: count }
    const exact = tree.query({ ...near, mode: 'full' })
    const approx = tree.query({ ...near, tolerance: 0.001 })
    assert.equal(approx.status, 'ready')
    assert(approx.evaluated < countByDistrict || countByDistrict < tree.leafSize * 8)
    approx.value.forEach((v, k) => assert(Math.abs(v - exact.value[k]) <= approx.error + 1e-9))
    verify()
    t.diagnostic(
      JSON.stringify({
        count,
        buildMs: build.ms,
        bytes: tree.bytes,
        fullMs: median(full),
        cutMs: median(cut),
        maskedVisited: masked.visited,
        maskedEvaluated: masked.evaluated,
        editVisited: edit.visited,
        editEvaluated: edit.evaluated,
        floor,
        blackout,
        moved,
        receiverVisits: approx.visited,
        receiverError: approx.error,
      }),
    )
  })

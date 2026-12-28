import assert from 'node:assert/strict'
import { evaluateRound, percentile, type Display, type Round } from './results'

export const endpoints = [1580, 2080] as const
export type Frame = Display & {
  matte: boolean
  size: [number, number]
  camera: unknown
  rebuilt: string[]
}
export type Gesture = Omit<Round, 'display'> & {
  from: number
  down: number
  downTrusted: boolean
  upTrusted: boolean
  display: Frame[]
  sent: number[]
}

// Move throughout the entire first second. Hold the endpoint from 1100 to
// 1260 ms so a busy renderer can deliver the native range input before up.
// Keep the timestamps unaltered. Any inversion still invalidates the run.
export function schedule(from: number, target: number) {
  if (!endpoints.some((n) => n === from) || !endpoints.some((n) => n === target) || from === target)
    throw Error('Expected 1580 → 2080 or 2080 → 1580')
  return [
    { type: 'mousePressed' as const, value: from, at: 0 },
    ...Array.from({ length: 50 }, (_, i) => ({
      type: 'mouseMoved' as const,
      value: from + ((target - from) * (i + 1)) / 50,
      at: 22 * (i + 1),
    })),
    { type: 'mouseReleased' as const, value: target, at: 1260 },
  ]
}

function samples(r: Gesture) {
  if (r.display.some((f) => f.input.preview)) return evaluateRound(r)
  // A complete monotone trace with only release detail is a measured miss.
  // Never count detail as a preview or assign an artificial preview latency.
  const f = r.display[0]
  assert.equal(r.display.length, 1)
  assert.equal(f.input.at, r.up)
  assert.equal(f.input.values.bedLength, r.target)
  assert.ok(f.input.at <= f.started && f.started <= f.built && f.built <= f.done && f.done <= f.seen)
  return {
    inputs: r.inputs.length,
    shown: 0,
    firstSecond: 0,
    duration: r.up - r.inputs[0].at,
    p95: null,
    breakdown: null,
    allP95: percentile(r.inputs.map((e) => f.seen - e.at)),
    release: f.seen - r.up,
    handles: f.handles,
    bytes: f.bytes,
    meshes: f.meshes,
    bed: r.target,
  }
}

export function evaluateGestures(rounds: Gesture[]) {
  assert.equal(rounds.length, 6)
  let last: Frame | undefined
  const stats = rounds.map((r, i) => {
    const from = endpoints[i % 2],
      to = endpoints[(i + 1) % 2]
    assert.deepEqual([r.from, r.target], [from, to])
    assert.ok(r.downTrusted && r.upTrusted && r.down > 0 && r.up > r.down)
    const path = schedule(from, to)
    assert.equal(r.sent.length, path.length)
    const jitter = Math.max(...r.sent.map((t, k) => Math.abs(t - path[k].at)))
    assert.ok(Number.isFinite(jitter))
    assert.ok(r.inputs.length && r.display.length)
    let at = r.down,
      value: number = from
    for (const e of r.inputs) {
      assert.ok(e.trusted && at <= e.at && e.at <= r.up, 'Invalid input time or origin')
      assert.ok((to - from) * (e.value - value) > 0 && (e.value - from) % 10 === 0, 'Reversed input')
      at = e.at
      value = e.value
    }
    assert.equal(value, to)
    for (const f of r.display) {
      assert.ok(Number.isSafeInteger(f.frame) && f.frame >= 0)
      assert.ok(Number.isSafeInteger(f.revision) && f.revision > 0)
      if (last) {
        assert.ok(f.frame > last.frame && f.revision > last.revision, 'Frame or revision went backwards')
        assert.ok(f.input.at >= last.input.at && f.seen >= last.seen, 'Out-of-order display')
        assert.deepEqual(f.camera, last.camera)
        assert.deepEqual(f.size, last.size)
      }
      assert.ok(f.matte && f.camera && Array.isArray(f.rebuilt))
      if (f.input.preview)
        assert.ok(
          r.inputs.some((e) => e.at === f.input.at && e.value === f.input.values.bedLength),
          'Display has no matching trusted input',
        )
      last = f
    }
    const metrics = samples(r)
    const detail = r.display.at(-1)!
    return {
      ...metrics,
      passed:
        metrics.duration >= 1000 &&
        metrics.p95 !== null &&
        metrics.p95 <= 100 &&
        metrics.allP95 <= 100 &&
        metrics.firstSecond >= 10 &&
        metrics.release <= 1000,
      pointerMs: r.up - r.down,
      jitter,
      detail: {
        input: detail.started - r.up,
        build: detail.built - detail.started,
        submit: detail.done - detail.built,
        boundary: detail.seen - detail.done,
      },
    }
  })
  const stable = stats.every((n, i) => {
    const warm = stats[i % 2]
    return n.handles === warm.handles && n.meshes === warm.meshes && n.bytes === warm.bytes
  })
  return {
    stats,
    stable,
    passed: stable && stats.every((s) => s.passed),
    worst: {
      p95: stats.some((s) => s.p95 === null) ? null : Math.max(...stats.map((s) => s.p95!)),
      allP95: Math.max(...stats.map((s) => s.allP95)),
      release: Math.max(...stats.map((s) => s.release)),
      firstSecond: Math.min(...stats.map((s) => s.firstSecond)),
    },
  }
}

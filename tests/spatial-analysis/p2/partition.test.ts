import test from 'node:test'
import assert from 'node:assert/strict'
import * as analysis from 'everlight-engine/observation/analysis'
test('A17 / one plan and bounded leases / 257 wide, weighted mask, reordered merges', async () => {
  const h = analysis.input('h', { quantity: 'height', unit: 'm' })
  const p = analysis.compile(
    analysis.request(
      analysis.profile({
        stats: analysis.moments(h),
        hist: analysis.histogram(h, [0, 1, 3, 20, 60, 257]),
      }),
    ),
  )
  assert.ok(p.ok)
  const n = 257 * 256
  const volumes: number[] = []
  const bindings = {
    h: analysis.grid(
      {
        quantity: 'height',
        unit: 'm',
        role: 'elevation',
        width: 257,
        height: 256,
        values: Float64Array.from({ length: n }, (_, i) => i % 257),
        weights: Float64Array.from({ length: n }, (_, i) => 1 + (i % 5)),
        validity: Uint8Array.from({ length: n }, (_, i) => +(i % 7 !== 0)),
      },
      { onRead: (box) => volumes.push(analysis.windows.volume(box)) },
    ),
  }
  const whole = await analysis.execute(p.value, bindings)
  assert.ok(whole.ok)
  volumes.length = 0
  for (const tile of [
    [64, 32],
    [32, 16],
  ] as const) {
    const result = await analysis.execute(p.value, bindings, { tile, budget: 60000 })
    assert.ok(result.ok)
    const a = result.value.features
    const b: Record<string, analysis.Feature> = whole.value.features
    assert.deepEqual(a.hist, b.hist)
    assert.equal(a.stats.n, b.stats.n)
    assert.ok(Math.abs(a.stats.value! - b.stats.value!) < 1e-9)
    const moments = (x: analysis.Feature) => x.details as Record<string, number>
    for (const [k, v] of Object.entries(moments(a.stats)))
      assert.ok(Math.abs(v - moments(b.stats)[k]) < 1e-8, k)
  }
  assert.ok(Math.max(...volumes) <= 2048)
  volumes.length = 0
  const fail = await analysis.execute(p.value, bindings, { tile: [64, 32], budget: 1 })
  assert.ok(!fail.ok && fail.error.code === 'analysis.budget')
  assert.equal(volumes.length, 0)
})

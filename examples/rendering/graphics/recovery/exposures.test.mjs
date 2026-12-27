import test from 'node:test'
import assert from 'node:assert/strict'
import { effects } from './exposures.mjs'

for (const [height, mode, n, better, worse] of [
  [720, 'temporal', 13974, 106, 10],
  [720, 'taa', 13974, 62, 7],
  [1080, 'temporal', 14730, 64, 7],
  [1080, 'taa', 14730, 43, 2],
]) {
  test(height + 'p ' + mode + ' checks every age including the worst local regression', () => {
    const r = effects(height, mode)
    const t = r.total
    assert.deepEqual([t.n, t.better, t.worse], [n, better, worse])
    assert.equal(t.same, n - better - worse)
    assert.equal(r.ages.length, 3)
    for (const k of ['n', 'same', 'better', 'worse']) {
      assert.equal(
        r.ages.reduce((sum, s) => sum + s[k], 0),
        t[k],
      )
    }
    for (const key of ['p95', 'p99', 'mean']) assert(t[key][1] < t[key][0])
    assert(r.best.reduction > 0 && r.worst.reduction < 0)
    if (height === 720 && mode === 'temporal') {
      const at = (p) => [p.seq, p.x, p.y, p.age]
      assert.deepEqual(at(r.best), [239, 665, 416, 2])
      assert.deepEqual(at(r.worst), [214, 692, 416, 0])
      assert(Math.abs(r.worst.b - 75.463) < 1e-6)
    }
  })
}

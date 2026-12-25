import { test } from 'node:test'
import assert from 'node:assert/strict'
import { navigation, projectMarker, presentation, confirmOnce } from '../packages/engine/src/ui/index.js'
test('back consumes one exclusive surface, holds and focus belong to instances', () => {
  const n = navigation([
    { id: 'page', order: 1, input: 'normal' },
    { id: 'dialog', order: 2, input: 'exclusive', hold: true },
    { id: 'note', order: 3, input: 'pass' },
  ])
  const s = n.start({ id: 'root', layer: 'page' })
  n.top(s).focus = 'reef'
  const a = n.push(s, { id: 'edit', layer: 'dialog' }, 'open')
  n.push(s, { id: 'edit', layer: 'dialog' }, 'open')
  n.push(s, { id: 'tip', layer: 'note', back: 'consume' }, 'open')
  assert.equal(n.inspect(s).input?.key, 3)
  assert.ok(n.back(s))
  assert.ok(n.inspect(s).held)
  assert.deepEqual(
    n.close(s, a.key).map((e) => e.key),
    [4, 3, 2],
  )
  assert.equal(n.top(s).focus, 'reef')
  assert.ok(!n.back(s) && !n.inspect(s).held)
  assert.throws(() => n.push(s, { id: 'oops', layer: 'missing' }))
})
test('one submission even on reentry and late completions are ignored', () => {
  const p = presentation(0)
  let count = 0,
    pending: { key: number; command: number } | undefined = { key: 1, command: 3 }
  const submit = (): boolean =>
    confirmOnce(
      pending,
      1,
      () => (pending = undefined),
      (n) => {
        p.publish(n)
        return !submit()
      },
    )
  const off = p.subscribe(() => count++)
  const late = p.guard(() => p.publish(4))
  assert.ok(submit())
  assert.ok(!submit())
  p.invalidate()
  late()
  off()
  assert.equal(p.read(), 3)
  assert.equal(count, 1)
  assert.equal(p.subscribers, 0)
})
test('clip homogeneous coordinates to CSS viewport', () => {
  const box = { left: 80, top: 30, width: 840, height: 390 }
  assert.deepEqual(projectMarker([1, 1, 0, 2], box), { x: 710, y: 127.5 })
  for (const w of [0, -1, NaN, 0.5]) assert.equal(projectMarker([1, 0, 0, w], box), undefined)
})

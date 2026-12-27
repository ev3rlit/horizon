import assert from 'node:assert/strict'
import test from 'node:test'
import { compilePlan, createSchedule, cycle, lever, scheduleFrame, update } from '../src/index'
import { color, documentOf, image, read, show, webgpu, write } from './graph-fixtures'

function chain(adjustable = false) {
  const document = documentOf(
    color('source'),
    cycle('write', { update: update.frequency(adjustable ? 16 : 8), parts: 2 }),
    image('make', { cycle: 'write', writes: [write('source')] }),
    color('result'),
    cycle('read', { update: update.frequency(2) }),
    image('consume', { cycle: 'read', reads: [read('source')], writes: [write('result')] }),
    show('result'),
    ...(adjustable
      ? [
          lever('speed', {
            description: '',
            controls: { kind: 'rate', cycle: 'write' },
            levels: [1, 8, 16],
          }),
        ]
      : []),
  )
  let state = createSchedule(compilePlan(document, webgpu))
  let frame = 0
  let previous = 0
  return (time: number, speed = 8) => {
    const result = scheduleFrame(state, {
      frame: frame++,
      time,
      delta: time - previous,
      budget: 1,
      ...(adjustable && { levers: { speed } }),
      cycleOrder: 'dependency',
      sizes: { render: [32, 32], output: [32, 32] },
    })
    state = result.state
    previous = time
    return result.decisions.filter((d) => d.parts).map((d) => [d.id, d.tick, d.part])
  }
}

test('An increased rate does not defer a due producer until its old, slower period ends', () => {
  const step = chain(true)
  step(0, 1)
  assert.deepEqual(step(0.5, 8), [['write', 4, 1]])
  assert.deepEqual(step(0.52, 8), [['write', 4, 0]])
  assert.deepEqual(step(0.54, 8), [['read', 1, 0]])
})

for (const adjustable of [false, true])
  test(
    'A producer finishing an old split keeps its next release ahead of a co-due reader (' +
      (adjustable ? 'lever' : 'fixed') +
      ')',
    () => {
      const step = chain(adjustable)
      step(0)
      assert.deepEqual(step(3 / 8), [['write', 3, 1]])
      assert.deepEqual(step(4 / 8), [['write', 3, 0]])
      // Both become due at 0.5s. Only the reader accumulated a budget wait then.
      assert.deepEqual(step(0.52), [['write', 4, 1]])
      assert.deepEqual(step(0.54), [['write', 4, 0]])
      // The reader of 0.5s must still precede a strictly newer producer at 0.625s.
      assert.deepEqual(step(5 / 8), [['read', 1, 0]])
      assert.deepEqual(step(5 / 8), [['write', 5, 1]])
    },
  )

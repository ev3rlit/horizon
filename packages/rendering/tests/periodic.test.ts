import assert from 'node:assert/strict'
import test from 'node:test'
import {
  compilePlan,
  createSchedule,
  cycle,
  scheduleFrame,
  update,
  type FrameRequest,
} from '../src/index'
import { color, documentOf, image, read, show, webgpu, webgl, write, fault } from './graph-fixtures'

const pair = documentOf(
  color('source'),
  color('derived'),
  color('out'),
  cycle('map', { update: update.frequency(8), parts: 3, interpolate: true }),
  cycle('sample', { update: update.frequency(8), parts: 2 }),
  image('map.draw', { cycle: 'map', writes: [write('source')] }),
  image('filter', {
    cycle: 'sample',
    reads: [read('source', { blend: true })],
    writes: [write('derived')],
  }),
  image('compose', {
    reads: [read('derived'), read('source', { blend: true })],
    writes: [write('out')],
  }),
  show('out'),
)
function playback(caps = webgpu) {
  let state = createSchedule(compilePlan(pair, caps))
  return (frame: number, cycleOrder?: FrameRequest['cycleOrder']) => {
    const result = scheduleFrame(state, {
      frame,
      time: frame / 24,
      delta: 1 / 24,
      budget: 2,
      sizes: { render: [32, 32], output: [32, 32] },
      cycleOrder,
    })
    state = result.state
    return result
  }
}
test('Only dependency order accelerates linked frequency jobs and pins a multi-part reader blend', () => {
  for (const caps of [webgpu, webgl]) {
    const run = playback(caps),
      old = playback(caps),
      paced = playback(caps)
    const weights: number[] = []
    for (let i = 0; i < 9; i++) {
      const frame = run(i, 'dependency')
      assert.deepEqual(old(i).decisions, paced(i, 'paced').decisions)
      if (i === 3)
        assert.deepEqual(
          frame.decisions.map((c) => c.charged),
          [2, 0],
        )
      if (i === 4)
        assert.deepEqual(
          frame.decisions.map((c) => c.charged),
          [1, 1],
        )
      if (i > 0) assert.ok(frame.decisions.reduce((sum, c) => sum + c.charged, 0) <= 2)
      for (const step of frame.steps)
        if (step.kind === 'pass' && step.pass === 'filter' && i >= 4) weights.push(step.reads[0]!.mix)
    }
    assert.equal(weights.length, 4)
    assert.equal(weights[0], weights[1])
    assert.equal(weights[2], weights[3])
  }
})
test('An unknown cycle order fails before consuming a sequence', () => {
  const run = playback()
  fault(() => run(0, 'invalid' as 'paced'), 'frame')
  assert.equal(run(0, 'dependency').decisions.length, 2)
})

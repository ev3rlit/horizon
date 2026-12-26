import assert from 'node:assert/strict'
import { test } from 'node:test'
import { panelSample } from '../scripts/interface-intent/p3-panels.mjs'
import { comparisonSample } from '../scripts/interface-intent/p4-compare.mjs'
import { markerSample } from '../scripts/interface-intent/p5-markers.mjs'
import panels from '../docs/measurements/interface-intent/p3-03/panels.json' with { type: 'json' }
import comparison from '../docs/measurements/interface-intent/integrated-03/comparison.json' with { type: 'json' }
import markers from '../docs/measurements/interface-intent/integrated-03/markers.json' with { type: 'json' }

for (const [label, sample, expected, start, stop, count] of [
  [
    'P3 moves and one real edit',
    panelSample,
    panels,
    'beforeMove',
    'afterSubmit',
    (data) => {
      assert.equal(data.moves.length, 8)
      assert.deepEqual([data.moveGenerations, data.editGenerations, data.stale], [0, 1, 'conflict'])
    },
  ],
  [
    'P4 sort and replace prior damage',
    comparisonSample,
    comparison,
    'beforeSort',
    'afterSort',
    (data) => {
      assert.equal(data.rows.length, 8)
      assert.deepEqual([data.initial, data.sortSimulations, data.changedInput.reevaluations], [2, 0, 2])
    },
  ],
  [
    'P5 update one thousand authorized markers',
    markerSample,
    markers,
    'beforeUpdate',
    'afterFrame',
    (data) => {
      assert.equal(data.frames.length, 8)
      for (const frame of data.frames)
        assert.deepEqual(
          [frame.observations, frame.visibleCommands, frame.occludedCommands],
          [1000, 100, 0],
        )
    },
  ],
]) {
  test(label + ' matches the functional sample and brackets one input', async () => {
    const hooks = []
    const data = await sample({ [start]: () => hooks.push(start), [stop]: () => hooks.push(stop) })
    assert.deepEqual(hooks, [start, stop])
    count(data)
    assert.deepEqual(data, expected)
  })
}

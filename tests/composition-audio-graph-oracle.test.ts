import test from 'node:test'
import assert from 'node:assert/strict'
import {
  audioGraph,
  bus,
  speaker,
  looping,
  mix,
  compileAudioGraphResult,
  compileAudioGraph,
} from '../packages/engine/src/audio'

test('all directed four-bus graphs agree with matrix closure on cycles, signal ancestry and execution order', (t) => {
  const ids = ['air', 'shore', 'cave', 'echo']
  const edges = ids.flatMap((_, i) => ids.flatMap((_, j) => (i === j ? [] : [[i, j]])))
  let accepted = 0,
    rejected = 0,
    wires = 0
  for (let bits = 0; bits < 1 << edges.length; bits++) {
    const parents = ids.map(() => [] as string[])
    const reached = ids.map(() => ids.map(() => false))
    for (const [e, [i, j]] of edges.entries()) {
      if ((bits & (1 << e)) === 0) continue
      parents[i].push(ids[j])
      reached[i][j] = true
    }
    for (let k = 0; k < 4; k++)
      for (let i = 0; i < 4; i++)
        for (let j = 0; j < 4; j++) reached[i][j] ||= reached[i][k] && reached[k][j]
    const cyclic = ids.some((_, i) => reached[i][i])
    const result = compileAudioGraphResult(
      audioGraph(
        'Studio',
        speaker('main', mix('echo')),
        ids.map((id, i) => bus(id, parents[i].length ? mix(parents[i]) : looping('sample' + i))),
      ),
    )
    if (cyclic) {
      if (result.ok) assert.fail('accepted ' + bits)
      assert.equal(result.error.code, 'audio.cycle')
      const cycle = result.error.context.cycle
      assert.ok(Array.isArray(cycle))
      assert.equal(cycle.at(-1), cycle[0])
      for (let i = 1; i < cycle.length; i++)
        assert.ok(parents[ids.indexOf(String(cycle[i - 1]))].includes(String(cycle[i])))
      const part = ids.indexOf(String(cycle[0]))
      assert.deepEqual(result.error.path, [
        'parts',
        part + 1,
        'input',
        'inputs',
        parents[part].indexOf(String(cycle[1])),
      ])
      rejected++
      continue
    }
    if (!result.ok) assert.fail(JSON.stringify(result.error))
    const { buses, assets, output, unused } = result.value
    const needed = ids.filter((_, i) => i === 3 || reached[3][i])
    assert.deepEqual(buses.map((n) => n.id).sort(), needed.toSorted())
    assert.deepEqual(unused.toSorted(), ids.filter((id) => !needed.includes(id)).sort())
    assert.deepEqual(
      assets.toSorted(),
      needed
        .filter((id) => !parents[ids.indexOf(id)].length)
        .map((id) => 'sample' + ids.indexOf(id))
        .sort(),
    )
    assert.equal(buses[output.inputs[0]].id, 'echo')
    for (const [slot, row] of buses.entries()) {
      if (row.input.kind !== 'mix') continue
      assert.ok(row.input.inputs.every((p) => p < slot))
      assert.deepEqual(
        row.input.inputs.map((p) => buses[p].id),
        parents[ids.indexOf(row.id)],
      )
      wires += row.input.inputs.length
    }
    accepted++
  }
  assert.equal(accepted, 543)
  assert.equal(rejected, 3553)
  t.diagnostic(JSON.stringify({ accepted, rejected, wires }))
})

test('a full 4096-entry patch is lowered iteratively including forward references', () => {
  const lines = Array.from({ length: 4095 }, (_, i) =>
    bus('b' + i, i === 4094 ? looping('sound') : mix('b' + (i + 1))),
  )
  const plan = compileAudioGraph(audioGraph('Long', speaker('out', mix('b0')), lines))
  assert.equal(plan.buses[0].id, 'b4094')
  assert.equal(plan.buses.at(-1)?.id, 'b0')
  assert.deepEqual(plan.output.inputs, [4094])
  assert.deepEqual(plan.assets, ['sound'])
})

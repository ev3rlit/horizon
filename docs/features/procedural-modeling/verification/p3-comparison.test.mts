// Exercise P1 prototypes and attachment constraints without building a P3 cache or exporter.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  boxSolid,
  combineAssembly,
  openModelSource,
  solidVolume,
  type Assembly,
} from 'everlight-engine/modeling'
import { value, problem } from '../../../../tests/support/operation.ts'
import { armorSource } from '../../../../examples/procedural-modeling/armor.ts'
import { assets, edits } from './p3-reference.mts'

test('P3-B: 30 effective changes per asset keep a neighbour fixed and recover the initial panel', () => {
  for (const asset of assets) {
    const source = armorSource()
    const place = source.program.compose.find((s) => s.options.id === 'port')!.options
    const lift = source.program.compose.find((s) => s.options.id === 'lift')!.options
    place.position = [...asset.origin]
    const start = value(openModelSource(source))
    const sequence = [...edits(asset)]
    assert.equal(sequence.length, 30)
    let color = '#315C84'
    for (const [i, { base, revision, field, before, value: next, expected }] of sequence.entries()) {
      assert.deepEqual([base, revision, field], [i, i + 1, ['color', 'offsetX', 'lift'][i % 3]])
      assert.notEqual(before, next)
      if (field === 'color') color = String(next)
      if (field === 'offsetX') place.position![0] = asset.origin[0] + Number(next)
      if (field === 'lift') lift.distance = Number(next)
      const [part, other] = value(openModelSource(source)).parts
      assert.deepEqual(other, start.parts[1])
      const top = part.solid.faces.find((f) => f.key[1] === 'cap')!
      const capY = part.solid.vertices[top.vertices[0]][1] + part.matrix[10]
      assert.deepEqual({ color, position: part.matrix.slice(9), capY }, expected)
      assert.equal(solidVolume(other.solid), 240)
    }
    assert.equal(color, '#315C84')
    assert.deepEqual(value(openModelSource(source)).parts, start.parts)
  }
})

test('P3-E: distinguish a missing cockpit, swept-cylinder interference and a clearance violation at the boundary', () => {
  const check = (x: number, include = true) => {
    const part = (id: string, x: number): Assembly['children'][number] => ({
      id,
      position: [x, 3, -5],
      shape: 'body',
      color: '#315C84',
    })
    const ship: Assembly = {
      id: 'ship',
      children: [part('engine', 6), ...(include ? [part('cockpit', x)] : [])],
      clearances: [{ kind: 'parallelCylinders', left: ['engine'], right: ['cockpit'], minimum: 0.25 }],
    }
    return combineAssembly(ship, { body: boxSolid('body', [3.2, 2, 2.4]) })
  }
  assert.equal(value(check(10.25)).clearances[0].gap, 0.25)
  assert.equal(problem(check(10.125)).code, 'model.clearance')
  assert.equal(problem(check(9.75)).code, 'model.interference')
  assert.equal(problem(check(10.25, false)).code, 'model.missingPart')
})

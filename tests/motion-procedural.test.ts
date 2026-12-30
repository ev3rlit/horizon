import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import * as operation from 'everlight-engine/operation'
import * as animation from 'everlight-engine/animation'
import { geometry } from 'everlight-engine/geometry'
import { morph, deform } from '@everlight/deformation'
import { span } from '../examples/procedural-morphing/span.ts'

const hose = JSON.parse(readFileSync('docs/features/procedural-morphing/span.source.json', 'utf8'))
const section = {
  id: 'span',
  sites: { input: 'section' },
  params: { travel: { input: 'travel' }, width: { input: 'width' } },
  directions: { kind: 'surface' },
} as const
const tube = { input: 'surface' }
test('PM03 | the public fragment is the saved recipe, independent of application style', () => {
  const direct = morph.offset(section, span, tube)
  const pipe = operation.pipe(tube, operation.partial(morph.offset, section, span))
  const curry = operation.curry(morph.offset)(section)(span)(tube)
  for (const result of [direct, pipe, curry]) {
    assert.deepEqual(animation.animationRecipe({ result }), {
      program: hose.program,
      outputs: hose.outputs,
    })
  }
  const again = morph.offset({ ...section, id: 'next' }, span, direct)
  const recipe = animation.animationRecipe({ result: again, previous: direct })
  assert.equal(recipe.program.compose.length, 2)
  assert.deepEqual(recipe.program.compose[1].options.surface, direct.ref)
  assert.throws(() => animation.animationRecipe({ direct, pipe }))
})
test('PM04/05 | explicit capture preserves representable bind channels only', () => {
  const g = geometry.create({
    key: 'plane',
    positions: [
      [0, 0, 0],
      [1, 0, 0],
      [0, 1, 0],
    ],
    corners: [0, 1, 2],
  })
  const taller = deform.stretch(1, 2, g)
  const captured = morph.capture('tall', g, taller)
  assert.ok(captured.ok)
  assert.deepEqual(deform.morph([captured.value], [1], g).positions, taller.positions)
  assert.equal(morph.capture('bad', g, { ...g, winding: [-1] }).ok, false)
  assert.equal(morph.capture('world', g, { ...g, stage: 'world' }).ok, false)
})
test('PM04 | ambiguous stations and zero axes refuse to bind', () => {
  const g = geometry.create({
    key: 'axis',
    positions: [
      [0, 0, 0],
      [0, 1, 0],
    ],
  })
  const fields = [
    { carry: 0, wall: 0 },
    { carry: 1, wall: 0 },
  ]
  const stations = {
    kind: 'stations',
    centers: [
      [0, 0, 0],
      [0, 1, 0],
    ],
  } as const
  const layout = {
    address: {
      kind: stations.kind,
      centers: stations.centers.map((p) => [...p] as [number, number, number]),
      radius: 0.1,
    },
    fields,
  }
  const bound = morph.sites(g, layout)
  assert.ok(bound.ok)
  assert.deepEqual(
    bound.value.rows.map((r) => r.station),
    [0, 1],
  )
  assert.equal(morph.sites(g, { ...layout, address: { ...layout.address, radius: 1.1 } }).ok, false)
  assert.equal(morph.sites(g, { address: { kind: 'axis', start: [0, 0, 0], end: [0, 0, 0] } }).ok, false)
})

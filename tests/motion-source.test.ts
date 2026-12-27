import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse, stringify } from 'yaml'
import {
  compileAnimationSource,
  animationSubgraph,
  animationRefSchema,
  type AnimationProvider,
} from 'everlight-engine/animation'
import { declarationReader } from 'everlight-engine/authoring'
import { pipe, partial } from 'everlight-engine/composition'
import { z } from 'zod'
import { geometry, type Geometry } from 'everlight-engine/geometry'
import { garden, reedRecipe } from '../examples/motion/reed.js'
import { type Result } from 'everlight-engine/result'
const source = JSON.parse(readFileSync('docs/features/character-animation/reed.source.json', 'utf8'))
function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const plant = geometry.create({
  key: 'stem',
  revision: 7,
  positions: [
    [0, 0, 0],
    [1, 0, 0.125],
    [2, 0, 0],
    [0, 0.5, 0],
    [1, 0.5, 0],
    [2, 0.5, 0],
  ],
  corners: [0, 1, 4, 0, 4, 3, 1, 2, 5, 1, 5, 4],
})
test('A/D • portable plant recipe, reversed YAML, repeated requests and independent sockets', () => {
  assert.deepEqual({ ...source, ...reedRecipe() }, source)
  for (const document of [source, parse(stringify(source)), { ...source, ...reedRecipe() }]) {
    for (const reverse of [false, true]) {
      const copy = structuredClone(document)
      if (reverse) copy.program.compose.reverse()
      const plan = value(compileAnimationSource(copy, garden))
      assert.equal(plan.bind({ plant: { revision: 8, value: plant } }).ok, false)
      const b = value(plan.bind({ plant: { revision: 7, value: plant } }))
      assert.deepEqual(value(b.evaluate({ angle: 0 }, ['sockets'])).executed, ['axis', 'bent', 'placed'])
      const sample = value(b.evaluate({ angle: 90 }, ['stem', 'sockets', 'stem']))
      assert.equal(sample.executed.length, 5)
      const g = sample.values.stem as Geometry
      for (const [i, x] of [0.5, 0.5, 0.125].entries())
        assert.ok(Math.abs(g.positions[1][i] - x) < 1e-10)
      assert.equal(b.evaluate({ angle: 91 }).ok, false)
      assert.deepEqual(
        (value(b.evaluate({ angle: 0 })).values.stem as Geometry).positions,
        plant.positions,
      )
    }
  }
})
test('A • two isolated subgraphs share input declarations and reject recursive definitions', () => {
  const schema = z.strictObject({ id: z.string(), angle: animationRefSchema, plant: animationRefSchema })
  const nested = {
    ...source,
    program: {
      version: 1,
      compose: ['left', 'right'].map((id) => ({
        use: 'plant.reed@1',
        options: { id, angle: { input: 'angle' }, plant: { input: 'plant' } },
      })),
    },
    outputs: { a: { from: 'left', output: 'stem' }, b: { from: 'right', output: 'stem' } },
  }
  const build = (document: unknown, provider: () => AnimationProvider) =>
    animationSubgraph(schema, {
      revision: '1',
      sockets: ({ plant, angle }) => ({
        plant: { ref: plant, path: ['plant'], expect: { kind: 'geometry' } },
        angle: { ref: angle, path: ['angle'], expect: { kind: 'scalar' } },
      }),
      recipe: () => ({ source: document, provider: provider() }),
    })
  const provider = { ...garden, operations: { 'plant.reed@1': build(source, () => garden) } }
  const read = declarationReader((doc) => value(compileAnimationSource(doc, provider)))
  const fromText = read.yaml(stringify(nested))
  assert.deepEqual(fromText.order, read.json(JSON.stringify(nested)).order)
  assert.deepEqual(
    fromText.nodes.map((n) => n.children?.[0].id),
    ['axis', 'axis'],
  )
  const bound = value(fromText.bind({ plant: { revision: 7, value: plant } }))
  const sample = partial(
    (angle: number, name: string) => value(bound.evaluate({ angle }, [name])).values[name],
    45,
  )
  assert.deepEqual(pipe('a', sample), sample('b'))
  assert.throws(() => read.json('{"kind":"animation.source","kind":"animation.source"}'))
  assert.throws(() => read.yaml('kind: a\nkind: b'))
  const loop: AnimationProvider = {
    ...garden,
    operations: { 'plant.reed@1': build(nested, () => loop) },
  }
  const result = compileAnimationSource(nested, loop)
  if (result.ok) assert.fail('recursive expansion accepted')
  assert.equal(result.error.code, 'animation.recursiveRecipe')
})
test('A • reject unused invalid calls, duplicate IDs, wrong library and directed cycles at source', () => {
  for (const reverse of [false, true]) {
    const doc = structuredClone(source)
    doc.program.compose[4].options.pose = { from: 'bent', output: 'local' }
    delete doc.outputs.stem
    if (reverse) doc.program.compose.reverse()
    const r = compileAnimationSource(doc, garden)
    assert.equal(r.ok, false)
    if (!r.ok) {
      assert.equal(r.error.code, 'animation.portKind')
      assert.deepEqual(r.error.path, [
        'program',
        'compose',
        reverse ? 0 : 4,
        'options',
        'pose',
        'output',
      ])
    }
  }
  const loop = structuredClone(source)
  loop.program.compose[2].options.pose.from = 'placed'
  for (const doc of [
    loop,
    { ...source, library: 'garden@2' },
    {
      ...source,
      program: { version: 1, compose: [...source.program.compose, source.program.compose[0]] },
    },
  ])
    assert.equal(compileAnimationSource(doc, garden).ok, false)
})

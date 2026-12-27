import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import {
  animationRevisionScope,
  compileAnimationSource,
  animationOperation,
  animationSubgraph,
  animationRefSchema,
  type AnimationSource,
  type AnimationProvider,
} from 'everlight-engine/animation'
import { geometry } from 'everlight-engine/geometry'
import { garden } from '../examples/motion/reed.js'
import { value, problem } from './support/operation.ts'

const reed: AnimationSource = JSON.parse(
  readFileSync('docs/features/character-animation/reed.source.json', 'utf8'),
)
const g = geometry.create({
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
const different = geometry.create({ ...g, positions: g.positions.map(([x, y, z]) => [x, y, z + 1]) })
const bound = (v: unknown = g) => ({ plant: { revision: 7, value: v } })
const use = 'plant.chain@1'
function provider(body: unknown, revision = '1'): AnimationProvider {
  return {
    ...garden,
    operations: { ...garden.operations, [use]: { ...garden.operations[use], revision, body } },
  }
}
test('A | compare detached fixed outputs by declared identity, never frame samples or object order', () => {
  const plan = value(compileAnimationSource(reed, garden))
  const mutable = structuredClone(g)
  const first = value(plan.bind(bound(mutable)))
  const still = value(first.evaluate({ angle: 0 }))
  const bent = value(first.evaluate({ angle: 90 }))
  assert.notDeepEqual(bent.values.stem, still.values.stem)
  const reordered = Object.fromEntries(Object.entries(g).reverse())
  assert.deepEqual(value(value(plan.bind(bound(reordered))).evaluate({ angle: 0 })), still)
  const fault = problem(plan.bind(bound(different)))
  assert.equal(fault.code, 'animation.assetConflict')
  assert.equal(fault.phase, 'compile')
  assert.deepEqual(fault.path, ['inputs', 'plant'])
  assert.deepEqual(fault.context, { asset: 'reedModel', revision: 7, output: 'stem' })
  assert.deepEqual(value(first.evaluate({ angle: 0 })), still)
  assert.equal(
    problem(plan.bind({ ...bound(), other: { revision: 7, value: g } })).code,
    'animation.asset',
  )
  assert.equal(
    problem(plan.bind({ plant: { ...bound().plant, asset: 'wrong' } })).code,
    'animation.asset',
  )
  assert.equal(
    problem(plan.bind({ plant: { ...bound().plant, output: 'wrong' } })).code,
    'animation.asset',
  )
  assert.ok(value(compileAnimationSource(reed, garden)).bind(bound(different)).ok)
})
test('A | aliases cannot publish inconsistent bodies and distinct public outputs stay independent', () => {
  const plant = { asset: 'reedModel', revision: 7, output: 'stem' }
  const make = (output: string) => {
    const second = { ...plant, output }
    const source = { ...reed, inputs: { ...reed.inputs, second } }
    const inputs = { ...garden.inputs, second: { ...garden.inputs.plant, declaration: second } }
    return value(compileAnimationSource(source, { ...garden, inputs }))
  }
  const assets = { ...bound(), second: bound(different).plant }
  const plan = make('stem')
  const err = problem(plan.bind(assets))
  assert.equal(err.code, 'animation.assetConflict')
  assert.deepEqual(err.path, ['inputs', 'second'])
  // The first attempt failed. Both slots can still publish the second version together.
  assert.ok(plan.bind({ ...bound(different), second: bound(different).plant }).ok)
  assert.ok(make('canopy').bind(assets).ok)
})
test('A | explicit project scope compares same source revisions across links and assets across plans', () => {
  const project = animationRevisionScope()
  const a = value(project.compile(reed, garden, 1))
  assert.equal(a.sourceRevision, 1)
  value(a.bind(bound()))
  const edit = { ...reed, outputs: { socket: reed.outputs.sockets } }
  const issue = problem(project.compile(edit, garden, 1))
  assert.equal(issue.code, 'animation.sourceConflict')
  assert.deepEqual(issue.context, { id: 'reed', revision: 1 })
  const b = value(project.compile(edit, garden, 2))
  assert.equal(problem(b.bind(bound(different))).code, 'animation.assetConflict')
  assert.ok(b.bind(bound()).ok)
  assert.ok(animationRevisionScope().compile(edit, garden, 1).ok)
  assert.equal(problem(project.compile(edit, garden, -1)).code, 'animation.sourceRevision')
  assert.ok(project.compile(structuredClone(reed), garden, 1).ok)
})
test('A | definition changes require a new definition revision and unsuccessful links publish nothing', () => {
  const scope = animationRevisionScope()
  const bad = { ...reed, outputs: { stem: { from: 'bad', output: 'mesh' } } }
  assert.equal(problem(scope.compile(bad, provider({ segments: 3 }), 1)).code, 'animation.output')
  const body = { segments: 2, axis: 'x' }
  value(scope.compile(reed, provider(body), 1))
  body.segments = 4
  assert.ok(scope.compile(reed, provider({ axis: 'x', segments: 2 }), 1).ok)
  const issue = problem(scope.compile(reed, provider(body), 1))
  assert.equal(issue.code, 'animation.definitionConflict')
  assert.deepEqual(issue.context, { library: 'garden@1', use, revision: '1' })
  assert.deepEqual(issue.path, ['program', 'compose', 0, 'use'])
  assert.ok(scope.compile(reed, provider(body, '2'), 1).ok)
  const kernel = garden.operations[use]
  if ('recipe' in kernel) assert.fail('expected kernel')
  const raw = animationRevisionScope()
  value(raw.compile(reed, garden, 1))
  const replacement = {
    ...garden,
    operations: { ...garden.operations, [use]: { ...kernel, evaluate: () => ({}) } },
  }
  assert.equal(problem(raw.compile(reed, replacement, 2)).code, 'animation.definitionConflict')
})
test('A | forwarding a signal through a recipe asset socket does not pin the first tick', () => {
  const schema = z.strictObject({ id: z.string(), x: animationRefSchema })
  const scalar = { kind: 'scalar', unit: 'deg', clock: 'growth' }
  const sockets = ({ x }: z.output<typeof schema>) => ({ x: { ref: x, path: ['x'], expect: scalar } })
  const asset = { asset: 'slot', revision: 1, output: 'v' }
  const angle = { source: 'windBend', unit: 'deg' as const, clock: 'growth' }
  const doc = (id: string, use: string, input: typeof angle | typeof asset) => ({
    kind: 'animation.source',
    version: 1,
    id,
    library: 'demo@1',
    inputs: { x: input },
    program: { version: 1, compose: [{ use, options: { id: 'sample', x: { input: 'x' } } }] },
    outputs: { result: { from: 'sample', output: 'result' } },
  })
  const child = doc('inner', 'pass@1', asset)
  const inner: AnimationProvider = {
    library: 'demo@1',
    inputs: { x: { declaration: asset, port: scalar } },
    operations: {
      'pass@1': animationOperation(schema, {
        revision: 'a',
        body: { kind: 'identity' },
        sockets,
        outputs: () => ({ result: scalar }),
        evaluate: (_, values) => ({ result: values.x }),
      }),
    },
  }
  const outer: AnimationProvider = {
    library: 'demo@1',
    inputs: { x: { declaration: angle, port: scalar } },
    operations: {
      'child@1': animationSubgraph(schema, {
        revision: 'a',
        sockets,
        recipe: () => ({ source: child, provider: inner }),
      }),
    },
  }
  const source = doc('outer', 'child@1', angle)
  const scope = animationRevisionScope()
  const plan = value(scope.compile(source, outer, 1))
  const instance = value(plan.bind({}))
  for (const x of [0, 45, 90, 0]) assert.equal(value(instance.evaluate({ x })).values.result, x)
  inner.operations['pass@1'] = { ...inner.operations['pass@1'], body: { kind: 'other' } }
  const error = problem(scope.compile(source, outer, 2))
  assert.equal(error.code, 'animation.definitionConflict')
  assert.deepEqual(error.path, ['program', 'compose', 0, 'options', 'program', 'compose', 0, 'use'])
})

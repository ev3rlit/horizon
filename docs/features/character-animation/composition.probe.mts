// Exercise the proposal's source example directly. Only the first fragment constructs a real skeleton.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { z } from 'zod'
import {
  drive,
  joint,
  skeleton,
  space,
  turn,
  compileSkeleton,
} from '../../../packages/engine/src/animation/index.ts'
import { declarationWriter, declarationSource } from '../../../packages/engine/src/authoring.ts'
import {
  checkConnection,
  compose,
  declares,
  defineFeature,
  executionOrder,
  frequency,
  library,
  pipe,
  refersTo,
  symbols,
} from '../../../packages/engine/src/composition/index.ts'
import { cadence } from '../../../packages/engine/src/signals/index.ts'
import { range } from '../../../packages/engine/src/units/index.ts'
import { problem, value } from '../../../tests/support/operation.ts'

const md = readFileSync(new URL('./proposal-v2.ko.md', import.meta.url), 'utf8')
const json = md.split('```json\n')[1].split('\n```')[0]
const source = JSON.parse(json) as {
  program: { version: 1; compose: { use: string; options: Record<string, unknown> }[] }
}
const name = z.string().min(1)
const id = name.meta(symbols(declares('animation.call')))
const ref = z.strictObject({ from: name.meta(symbols(refersTo('animation.call'))), output: name })
const input = z.strictObject({ input: name })
const chain = defineFeature(z.strictObject({ id, segments: z.literal(2) }), ({ id }) => ({
  id,
  kind: 'chain' as const,
  rig: skeleton(
    space('Plant', 'm'),
    joint('Root', null),
    joint('Stem', 'Root', turn('z', drive('bend', 'deg'))),
  ),
}))
// Strict option shapes. These four return descriptions, never a pose or deformed mesh.
const drivePose = defineFeature(
  z.strictObject({ id, skeleton: ref, channels: z.strictObject({ bend: input }) }),
  (o) => ({ ...o, kind: 'drive' as const }),
)
const forward = defineFeature(z.strictObject({ id, pose: ref }), (o) => ({
  ...o,
  kind: 'forward' as const,
}))
const bind = defineFeature(
  z.strictObject({ id, geometry: input, skeleton: ref, weights: name, bindPose: z.literal('rest') }),
  (o) => ({ ...o, kind: 'bind' as const }),
)
const deform = defineFeature(z.strictObject({ id, geometry: input, binding: ref, pose: ref }), (o) => ({
  ...o,
  kind: 'deform' as const,
}))
const lib = library({
  'plant.chain@1': chain,
  'pose.drive@1': drivePose,
  'pose.forward@1': forward,
  'skin.bind@1': bind,
  'deform.skin@1': deform,
})
type Part = ReturnType<typeof lib.expand>[number]
function graph(parts: readonly Part[]) {
  const edges = new Map<string, string[]>()
  for (const p of parts) {
    const deps =
      p.kind === 'chain'
        ? []
        : p.kind === 'deform'
          ? [p.binding.from, p.pose.from]
          : p.kind === 'forward'
            ? [p.pose.from]
            : [p.skeleton.from]
    edges.set(p.id, deps)
  }
  return edges
}
const program = source.program
const inverse = { ...program, compose: program.compose.toReversed() }
test('A1 | source envelope, direct feature, pipe, reuse and both codecs', () => {
  problem(lib.expandResult(source))
  const opts = { id: 'axis', segments: 2 } as const
  const axis = chain(opts)
  assert.deepEqual(compileSkeleton(axis.rig).order, ['Root', 'Stem'])
  const parts = lib.expand(program)
  assert.deepEqual(parts[0], axis)
  assert.deepEqual(pipe(opts, chain), axis)
  const recipe = defineFeature(z.strictObject({}), () => compose(chain(opts), parts.slice(1)))
  assert.deepEqual(
    library({ 'garden.reed@1': recipe }).expand({
      version: 1,
      compose: [{ use: 'garden.reed@1', options: {} }],
    }),
    parts,
  )
  for (const format of ['json', 'yaml'] as const) {
    const text = value(declarationWriter(format)(source))
    const read = value(declarationSource(text, format).read()) as typeof source
    assert.deepEqual(read, source)
    assert.deepEqual(value(lib.expandResult(read.program)), parts)
  }
  const rev = lib.expand(inverse)
  assert.deepEqual(rev.toReversed(), parts)
  assert.deepEqual(graph(rev), graph(parts))
  assert.deepEqual(executionOrder(graph(parts)), ['axis', 'bent', 'binding', 'placed', 'flex'])
  assert.deepEqual(executionOrder(graph(rev)), ['axis', 'binding', 'bent', 'placed', 'flex'])
  const bad = structuredClone(program)
  bad.compose[0].options.segments = 0
  const failure = problem(lib.expandResult(bad))
  assert.deepEqual(failure.path, ['compose', 0, 'options', 'segments'])
})
test('A2 | generic validation and ordering leave domain errors to the caller', () => {
  for (const src of [program, inverse]) {
    const changed = structuredClone(src)
    const i = changed.compose.findIndex((c) => c.use === 'deform.skin@1')
    changed.compose[i].options.pose = { from: 'bent', output: 'local' }
    const origins: number[] = []
    const parts = lib.expand(changed, (call, part) => {
      origins[part] = call
    })
    assert.equal(executionOrder(graph(parts)).length, 5)
    // A test-side oracle for this exact one-output port, absent from library / executionOrder.
    const failures = parts.flatMap((p, j) =>
      p.kind === 'deform' && p.pose.output !== 'resolved'
        ? [['program', 'compose', origins[j], 'options', 'pose', 'output']]
        : [],
    )
    assert.deepEqual(failures, [
      ['program', 'compose', src === program ? 4 : 0, 'options', 'pose', 'output'],
    ])
  }
  const twice = lib.expand({
    ...program,
    compose: [...program.compose, structuredClone(program.compose[0])],
  })
  assert.equal(twice.length, 6)
  assert.equal(graph(twice).size, 5)
  for (const from of ['absent', 'flex']) {
    const changed = structuredClone(program)
    changed.compose[4].options.pose = { from, output: 'resolved' }
    const g = graph(lib.expand(changed))
    assert.throws(() => executionOrder(g), from === 'absent' ? /absent/ : /flex.*flex/)
  }
})
test('A3 | symbols survive catalog export, and scalar contracts can catch field unit loss upstream', () => {
  const [item] = lib.search('pose.forward')
  assert.equal(item.use, 'pose.forward@1')
  const options = JSON.stringify(item.input)
  assert.match(options, /"x-everlight-symbols"/)
  assert.match(options, /"kind":"declare"/)
  assert.match(options, /"kind":"refer"/)
  assert.match(JSON.stringify(lib.catalog()), /animation\.call/)
  const source = {
    direction: 'output',
    clock: cadence('growth', frequency(2)),
    space: 'Ground',
    range: range('m/s', 0, 10),
  }
  const target = { ...source, direction: 'input' }
  value(checkConnection({ source, target }))
  assert.deepEqual(
    problem(checkConnection({ source: { ...source, range: range('m', 0, 10) }, target })).path,
    ['target', 'range', 'unit'],
  )
  assert.equal(
    problem(checkConnection({ source, target: { ...target, space: 'Body' } })).code,
    'signal.space',
  )
  assert.equal(
    problem(checkConnection({ source, target: { ...target, clock: cadence('growth', frequency(1)) } }))
      .code,
    'signal.clock',
  )
})

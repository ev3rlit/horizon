import assert from 'node:assert/strict'
import test from 'node:test'
import {
  compose,
  define,
  defineFeature,
  describeFeature,
  extend,
  feature,
  hashDocument,
  implementation,
  input,
  material,
  module,
  override,
  parameter,
  remove,
  render,
  update,
  cycle,
  within,
  withParameters,
  f32,
} from '../src/index'
import { color, draw, fault, image, pass, read, show, write } from './graph-fixtures'

const simple = (id: string, ...parts: Parameters<typeof feature>[2][]) =>
  feature(id, { category: 'test', description: id }, ...parts)
const rock = (id = 'rock') =>
  material(id, {
    sets: ['opaque'],
    modules: [module(`${id}.surface`, { description: id, code: '', fills: 'material.surface' })],
  })

test('Compositions nest and a document can be a part of another one', () => {
  const lighting = compose(simple('a'), compose(simple('b'), []))
  const inner = define('inner', lighting, rock())
  const outer = define('outer', inner, simple('c'))
  assert.deepEqual(
    outer.features.map((item) => item.id),
    ['a', 'b', 'c'],
  )
  assert.deepEqual(outer.edits, [
    { action: 'add', id: 'a', from: 'outer/inner' },
    { action: 'add', id: 'b', from: 'outer/inner' },
    { action: 'add', id: 'rock', from: 'outer/inner' },
    { action: 'add', id: 'c', from: 'outer' },
  ])
  assert.equal(hashDocument(define('x', compose())), hashDocument(define('x')))
})

test('The same id twice is an error unless the author overrides it', () => {
  const issue = fault(() => define('d', simple('a'), simple('a')), 'duplicate')
  assert.deepEqual(issue.path, ['d', 'a'])
  const changed = feature('a', { category: 'test', description: 'changed' })
  const document = define('d', simple('a'), simple('b'), override(changed))
  assert.deepEqual(
    document.features.map((item) => item.description),
    ['changed', 'b'],
  )
  assert.deepEqual(document.edits!.at(-1), { action: 'override', id: 'a', from: 'd' })
  fault(() => define('d', override(changed)), 'unknownPart')
  fault(() => define('d', rock(), rock()), 'duplicate')
})

test('Removing a part records it, and a missing part cannot be removed', () => {
  const inner = define('inner', simple('a'), simple('b'), remove('a'))
  assert.deepEqual(
    inner.features.map((item) => item.id),
    ['b'],
  )
  assert.deepEqual(define('outer', inner).edits, [
    { action: 'remove', id: 'a', from: 'outer/inner' },
    { action: 'add', id: 'b', from: 'outer/inner' },
  ])
  const issue = fault(() => define('d', simple('b'), remove('a')), 'unknownPart')
  assert.deepEqual(issue.context.known, ['b'])
})

test('A feature shares loose parts among its implementations', () => {
  const made = simple(
    'fog',
    color('fog.color'),
    implementation('compute', { needs: ['compute'] }, image('fog.a', { writes: [write('fog.color')] })),
    implementation('draw', {}, draw('fog.b', { writes: [write('fog.color')] })),
  )
  assert.deepEqual(
    made.implementations.map((item) => [
      item.id,
      item.needs,
      item.resources?.length,
      item.passes![0].id,
    ]),
    [
      ['compute', ['compute'], 1, 'fog.a'],
      ['draw', undefined, 1, 'fog.b'],
    ],
  )
  fault(() => simple('x', color('a'), color('a')), 'duplicate')
  fault(() => simple('x', implementation('i', {}), implementation('i', {})), 'duplicate')
  // A resource and the pass that makes it may have the same name.
  assert.equal(simple('x', color('a'), image('a', { writes: [write('a')] })).implementations.length, 1)
})

test('Extending a feature keeps the original and says what changed', () => {
  const base = simple(
    'fog',
    color('fog.color'),
    implementation('one', {}, image('fog.a', { writes: [write('fog.color')] })),
    implementation('two', {}, image('fog.a', { writes: [write('fog.color')] })),
  )
  const before = JSON.stringify(base)
  const next = extend(
    base,
    override(color('fog.color', {}, 'rgba8unorm')),
    within('two', remove('fog.a'), image('fog.b', { writes: [write('fog.color')] })),
    implementation('three', { needs: ['subgroups'] }, color('fog.other')),
  )
  assert.equal(JSON.stringify(base), before)
  assert.deepEqual(
    next.implementations.map((item) => [item.id, item.passes?.map((entry) => entry.id)]),
    [
      ['three', undefined],
      ['one', ['fog.a']],
      ['two', ['fog.b']],
    ],
  )
  const format = next.implementations[1].resources![0]
  assert(format.kind === 'texture' && format.format === 'rgba8unorm')
  assert.deepEqual(
    next.edits!.map((edit) => `${edit.action} ${edit.id} ${edit.from}`),
    [
      'add three extend(fog)',
      'override fog.color extend(fog).one',
      'override fog.color extend(fog).two',
      'remove fog.a extend(fog).two',
      'add fog.b extend(fog).two',
    ],
  )
  fault(() => extend(base, remove('nothing')), 'unknownPart')
  fault(() => extend(base, within('nine', remove('fog.a'))), 'unknownPart')
  fault(() => extend(base, image('fog.a', { writes: [write('fog.color')] })), 'duplicate')
})

const fog = defineFeature({
  id: 'volume.fog',
  version: 2,
  category: 'volume',
  description: 'Fog near the ground',
  parameters: {
    density: parameter.number(0.1, 'Extinction near the ground', { minimum: 0, unit: '1/m' }),
    samples: parameter.integer(16, 'Steps along a ray', { minimum: 4, maximum: 128 }),
    detail: parameter.choice('low', ['low', 'high'], 'Noise octaves'),
    tint: parameter.color([1, 1, 1], 'Scattering colour'),
  },
  build: ({ density, samples, detail }) => [
    color('volume.fog'),
    cycle('volume.fogCycle', { update: update.onChange('weather.fog') }),
    module('volume.integrated', {
      description: 'Fog along a ray',
      code: '',
      fills: 'volume.medium',
      reads: [read('volume.fog')],
    }),
    image('volume.fogMarch', {
      uses: ['terrain.height'],
      cycle: 'volume.fogCycle',
      reads: [read('scene.depth'), read('lighting.shadow', { optional: true })],
      writes: [write('volume.fog')],
      uniforms: {
        density: f32(density, '1/m'),
        samples: { type: 'u32', value: samples },
        octaves: { type: 'u32', value: detail === 'high' ? 6 : 3 },
        sun: { type: 'vec3f', value: input('sun.direction') },
      },
    }),
    draw('volume.apply', {
      reads: [read('volume.fog')],
      writes: [write('scene.color', { stage: 'volume', mode: 'modify', blend: 'premultiplied' })],
      depth: { resource: 'scene.depth', write: false },
    }),
  ],
})

test('A feature is a function of its options and records the values it used', () => {
  const made = fog({ density: 0.4, detail: 'high' })
  assert.equal(made.parameters.density.value, 0.4)
  assert.equal(made.parameters.samples.value, 16)
  const [march] = made.implementations[0].passes!
  assert.deepEqual(march.uniforms!.octaves, { type: 'u32', value: 6 })
  assert.deepEqual(fog(), fog({}))
})

test('Options are checked against the parameters', () => {
  assert.deepEqual(fault(() => fog({ density: -1 }), 'parameter').path, [
    'volume.fog',
    'parameters',
    'density',
  ])
  fault(() => fog({ samples: 4.5 }), 'parameter')
  fault(() => fog({ samples: 129 }), 'parameter')
  fault(() => fog({ detail: 'medium' as 'low' }), 'parameter')
  fault(() => fog({ tint: [1, 2] }), 'parameter')
  fault(() => fog({ density: NaN }), 'parameter')
  const unknown = fault(() => fog({ colour: 1 } as object), 'unknownParameter')
  assert.deepEqual(unknown.context.known, ['density', 'samples', 'detail', 'tint'])
  fault(
    () =>
      defineFeature({
        id: 'x',
        category: 'x',
        description: '',
        parameters: { a: parameter.number(5, 'Too large', { maximum: 1 }) },
        build: () => [],
      }),
    'parameter',
  )
})

test('Parameters can be changed on a definition and on a feature it made', () => {
  const dense = withParameters(fog, { density: 2 })
  assert.equal(dense().parameters.density.value, 2)
  assert.equal(fog().parameters.density.value, 0.1)
  const made = dense({ samples: 32 })
  const changed = withParameters(made, { density: 3 })
  assert.deepEqual([changed.parameters.density.value, changed.parameters.samples.value], [3, 32])
  fault(() => withParameters(JSON.parse(JSON.stringify(made)), { density: 3 }), 'definition')
})

test('The contract of a feature comes from its passes', () => {
  const contract = describeFeature(fog)
  assert.deepEqual(
    {
      requires: contract.requires,
      optional: contract.optional,
      provides: contract.provides,
      modifies: contract.modifies,
      slots: contract.slots,
      inputs: contract.inputs,
      capabilities: contract.capabilities,
    },
    {
      requires: ['scene.depth'],
      optional: ['lighting.shadow'],
      provides: ['volume.fog'],
      modifies: [{ resource: 'scene.color', stages: ['volume'] }],
      slots: { declares: [], fills: ['volume.medium'], uses: ['terrain.height'] },
      inputs: ['sun.direction', 'weather.fog'],
      capabilities: [],
    },
  )
  assert.equal(contract.parameters.samples.maximum, 128)
  assert.deepEqual(describeFeature(fog({ density: 1 })).requires, contract.requires)
})

test('A compute pass makes the implementation need compute, unless it names its own needs', () => {
  const compute = (needs?: ['compute']) =>
    describeFeature(
      simple(
        'x',
        color('a'),
        pass.compute('c', { program: '', writes: [write('a')], workgroups: [1, 1, 1], needs }),
      ),
    ).implementations[0].needs
  assert.deepEqual(compute(), ['compute'])
  assert.deepEqual(compute(['compute']), [])
})

test('The namespace and the single functions are the same', () => {
  assert.equal(render.define, define)
  assert.deepEqual(
    render.define('d', simple('a', color('c'), show('c'))),
    define('d', simple('a', color('c'), show('c'))),
  )
})

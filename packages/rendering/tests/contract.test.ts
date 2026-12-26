import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as entry from '@everlight/rendering/device'
import type { Device, Encoder, LinkedProgram } from '@everlight/rendering/device'
import { simpleToneMap } from '../src/features'
import { linkProgram } from '../src/shader'
import {
  compilePlan,
  compose,
  createSchedule,
  cycle,
  define,
  explainPlan,
  extend,
  extent,
  f32,
  feature,
  input,
  lever,
  lifetime,
  material,
  module,
  order,
  override,
  parseDocument,
  remove,
  render,
  scheduleFrame,
  serializeDocument,
  slot,
  update,
  within,
  debugView,
  type Document,
  type Feature,
  type FeaturePart,
  type FrameRequest,
  type Material,
  type RasterPass,
  type Remove,
  type Step,
} from '../src/index'
import {
  buffer,
  color,
  documentOf,
  draw,
  fault,
  image,
  pass,
  read,
  show,
  texture,
  webgl,
  webgpu,
  words,
  write,
} from './graph-fixtures'
import { codeOf, run, setup, world } from './host-kit'

/** What the fields of a declaration promise: each one acts as its comment says or is rejected. */

const plan = (...parts: FeaturePart[]) => compilePlan(documentOf(...parts), webgpu)
const sizes = { render: [64, 32], output: [64, 32] } as const
/** Runs frames of a document and returns the steps of the last one. */
function frames(count: number, parts: FeaturePart[], request: Partial<FrameRequest> = {}) {
  let state = createSchedule(plan(...parts))
  let steps: readonly Step[] = []
  for (let frame = 0; frame < count; frame++) {
    const made = scheduleFrame(state, { time: frame / 60, delta: 1 / 60, frame, sizes, ...request })
    ;({ state, steps } = made)
  }
  return steps
}
const square = (edge: number, more: Partial<Parameters<typeof texture>[1]> = {}) => ({
  size: extent.fixed(edge, edge),
  ...more,
})
/** A pass with an effect, so that nothing it reads is left out. */
const look = (...from: string[]) =>
  image('look', { reads: from.map((id) => read(id)), writes: [write('seen')], effect: true })
const seen = color('seen')

// ---------------------------------------------------------------- copies and readbacks

/** Copies of a document as the device gets them. */
async function copies(...parts: FeaturePart[]) {
  const { view, all } = setup()
  const main = await view({ document: documentOf(...parts) })
  run(main)
  return all('copyTexture').map(({ from, to, width, height, layers }) => ({
    from,
    to,
    size: [width, height, layers],
  }))
}
const fill = (id: string, options: Parameters<typeof write>[1] = {}) =>
  pass.image(`fill.${id}.${options?.mip ?? 0}`, {
    writes: [write(id, { as: 'o', ...options })],
    program: 'fn kernel(id: vec3u) -> Out { return Out(vec4f(1.0)); }',
  })

test('A copy takes exactly the mip and the layer that it names', async () => {
  const strip = (made: Awaited<ReturnType<typeof copies>>) =>
    made.map(({ from, to, size }) => [
      [from.texture.split('#')[0], from.mip, from.layer],
      [to.texture.split('#')[0], to.mip, to.layer],
      size,
    ])
  const source = await copies(
    color('a', square(8, { mips: 2 })),
    color('b', square(4)),
    fill('a'),
    fill('a', { mip: 1 }),
    pass.copy('copy', { from: 'a', to: 'b', reads: [read('a', { mip: 1 })], effect: true }),
  )
  assert.deepEqual(strip(source), [
    [
      ['a', 1, 0],
      ['b', 0, 0],
      [4, 4, 1],
    ],
  ])
  const target = await copies(
    color('a', square(4)),
    color('b', { size: extent.fixed(8, 8, 3), shape: '2d-array', mips: 2 }),
    fill('a'),
    pass.copy('copy', { from: 'a', to: 'b', writes: [write('b', { mip: 1, layer: 2 })], effect: true }),
  )
  assert.deepEqual(strip(target), [
    [
      ['a', 0, 0],
      ['b', 1, 2],
      [4, 4, 1],
    ],
  ])
  const whole = await copies(
    color('a', square(4, { mips: 2 })),
    color('b', square(4, { mips: 2 })),
    fill('a'),
    fill('a', { mip: 1 }),
    pass.copy('copy', { from: 'a', to: 'b', effect: true }),
  )
  assert.deepEqual(strip(whole), [
    [
      ['a', 0, 0],
      ['b', 0, 0],
      [4, 4, 1],
    ],
    [
      ['a', 1, 0],
      ['b', 1, 0],
      [2, 2, 1],
    ],
  ])
})

test('A copy of the whole chain counts as a write of every mip', () => {
  const parts = (...more: FeaturePart[]) => [
    color('a', square(8, { mips: 2 })),
    color('b', square(8, { mips: 2 })),
    seen,
    image('a0', { writes: [write('a')] }),
    image('a1', { writes: [write('a', { mip: 1 })] }),
    pass.copy('copy', { from: 'a', to: 'b' }),
    ...more,
  ]
  const reader = image('look', {
    reads: [read('b', { mip: 1 })],
    writes: [write('seen')],
    effect: true,
  })
  const made = plan(...parts(reader))
  assert.deepEqual(
    made.passes.map((item) => item.pass.id),
    ['a0', 'a1', 'copy', 'look'],
  )
  assert.deepEqual(made.notes, [])
  // Two passes that fill mip 1 of `b` are in conflict like any other two writers.
  fault(
    () => plan(...parts(reader, image('b1', { writes: [write('b', { mip: 1 })] }))),
    'ambiguousOrder',
  )
})

test('Sizes, mips and layers of copies and readbacks are checked before anything runs', () => {
  const layered = color('many', { size: extent.fixed(4, 4, 3), shape: '2d-array' })
  const make = (...parts: FeaturePart[]) => plan(color('a', square(4)), fill('a'), layered, ...parts)
  const copy = (options: Partial<Parameters<typeof pass.copy>[1]>) =>
    pass.copy('copy', { from: 'a', to: 'many', effect: true, ...options })
  fault(() => make(copy({})), 'targetSize')
  fault(() => make(copy({ writes: [write('many', { layer: 3 })] })), 'layer')
  fault(
    () =>
      plan(
        color('a', square(4)),
        fill('a'),
        color('b', square(4, { mips: 3 })),
        pass.copy('copy', { from: 'a', to: 'b', effect: true }),
      ),
    'copy',
  )
  const back = (options = {}) =>
    plan(
      layered,
      fill('many'),
      pass.readback('back', { from: 'many', to: 'data', reads: [read('many', options)] }),
    )
  assert.match(fault(() => back(), 'layer').message!, /which layer of many/)
  fault(() => back({ layer: 3 }), 'layer')
  assert.equal(back({ layer: 1 }).passes.at(-1)!.reads[0].read.layer, 1)
  // Shaders name layers themselves, so the field would do nothing for them.
  fault(
    () =>
      plan(
        layered,
        seen,
        fill('many'),
        image('look', { reads: [read('many', { layer: 1 })], writes: [write('seen')], effect: true }),
      ),
    'usage',
  )
})

test('A readback delivers the layer that it names', async () => {
  const { view, all } = setup()
  const main = await view({
    document: documentOf(
      color('many', { size: extent.fixed(4, 4, 3), shape: '2d-array', mips: 2 }),
      fill('many'),
      fill('many', { mip: 1 }),
      pass.readback('back', { from: 'many', to: 'data', reads: [read('many', { mip: 1, layer: 2 })] }),
    ),
  })
  run(main)
  const [{ from }] = all('read')
  assert.ok(typeof from !== 'string')
  assert.deepEqual([from.mip, from.layer], [1, 2])
})

// ---------------------------------------------------------------- clears

const dispatch = (id: string, writes: Parameters<typeof pass.compute>[1]['writes']) =>
  pass.compute(id, { program: '', writes, workgroups: [1, 1, 1], effect: true })
const clears = (steps: readonly Step[]) =>
  steps.flatMap((step) => (step.kind === 'clear' ? [[step.resource, step.value]] : []))

test('A compute pass finds the content that `clear` names, in every frame', () => {
  const target = color('a', square(8))
  const once = [target, dispatch('scatter', [write('a', { clear: [7, 7, 7, 7] })])]
  for (const count of [1, 3]) assert.deepEqual(clears(frames(count, once)), [['a', [7, 7, 7, 7]]])
  assert.equal(plan(...once).passes[0].writes[0].load, 'clear')
  const counter = [words('n'), dispatch('count', [write('n', { clear: 7 })])]
  assert.deepEqual(clears(frames(2, counter)), [['n', [7, 7, 7, 7]]])
  const free = [target, dispatch('scatter', [write('a')])]
  assert.deepEqual(clears(frames(2, free)), [])
  assert.equal(plan(...free).passes[0].writes[0].load, 'discard')
  // Persistent content is cleared too when a pass replaces it.
  const lasting = color('a', square(8, { lifetime: lifetime.persistent() }))
  const reset = [lasting, dispatch('scatter', [write('a', { clear: [1, 1, 1, 1] })])]
  assert.deepEqual(clears(frames(3, reset)), [['a', [1, 1, 1, 1]]])
})

test('A clear that could never act, or that a target cannot hold, is an error', () => {
  const lasting = color('a', square(8, { lifetime: lifetime.persistent() }))
  const clear = [1, 1, 1, 1]
  const path = ['features', 0, 'implementations', 0, 'passes', 0, 'writes', 0, 'clear']
  const modify = fault(
    () => plan(lasting, dispatch('p', [write('a', { mode: 'modify', clear })])),
    'clear',
  )
  assert.deepEqual(modify.path, path)
  fault(() => plan(lasting, image('p', { writes: [write('a', { clear })], effect: true })), 'clear')
  for (const value of [clear, 1.5, -1, 2 ** 32])
    fault(() => plan(words('n'), dispatch('p', [write('n', { clear: value })])), 'clear')
  // Only a draw can clear to a colour, and this format cannot be drawn to.
  const { rgba16float, ...formats } = webgpu.formats
  const poor = { ...webgpu, formats: { ...formats, rgba16float: { ...rgba16float!, render: false } } }
  const document = documentOf(color('a', square(8)), dispatch('p', [write('a', { clear })]))
  fault(() => compilePlan(document, poor), 'clear')
})

// ---------------------------------------------------------------- one resolution of slots

test('A material that carries the module which fills a slot changes no other program', () => {
  const lamp = module('acme.lamp', {
    description: 'Light',
    fills: 'ambient',
    code: 'fn ambient() -> f32 { return 5.0; }',
  })
  const parts = [
    color('out'),
    slot('ambient', { description: 'Light', signature: 'fn ambient() -> f32', fallback: 'return 0.0;' }),
    lamp,
    pass.image('p', {
      writes: [write('out', { as: 'o' })],
      effect: true,
      program: {
        uses: ['ambient'],
        code: 'fn kernel(id: vec3u) -> Out { return Out(vec4f(ambient())); }',
      },
    }),
  ]
  const surface = module('red.surface', { description: 'Red', code: '', fills: 'material.surface' })
  const red = material('red', { sets: ['opaque'], modules: [surface, lamp] })
  const made = compilePlan(define('d', documentOf(...parts), red), webgpu)
  const linked = linkProgram(made.passes[0], 0, made, 'wgsl')
  assert.match(linked.wgsl!.source.code, /5\.0/)
  assert.deepEqual(linked.modules, ['acme.lamp'])
  assert.match(explainPlan(made, 'ambient')[0].because.join(), /acme\.lamp fills it/)
  // A module with the same id but another meaning is a mistake for both sides alike.
  const other = material('red', { sets: ['opaque'], modules: [surface, { ...lamp, code: '' }] })
  const drawing = pass.raster('d', {
    program: { code: '', uses: ['ambient'] },
    writes: [write('out', { as: 'o', stage: undefined })],
    materials: 'opaque',
    indices: 'i',
    draw: { kind: 'indirect', args: 'i', count: 1 },
  })
  fault(
    () => compilePlan(define('d', documentOf(...parts.slice(0, 3), words('i'), drawing), other), webgpu),
    'duplicateModule',
  )
})

// ---------------------------------------------------------------- missing providers

test('An external resource that nothing can fill is a missing producer', () => {
  const reads = (scope?: 'world' | 'shared') =>
    plan(color('asset', square(4, { lifetime: lifetime.external(scope) })), seen, look('asset'))
  assert.match(fault(() => reads(), 'missingProducer').message!, /host pass/)
  for (const scope of ['world', 'shared'] as const)
    assert.match(reads(scope).notes.join(), /look reads asset, which no pass of this document fills/)
  const optional = plan(
    color('asset', square(4, { lifetime: lifetime.external() })),
    seen,
    image('look', {
      reads: [read('asset', { optional: true })],
      writes: [write('seen')],
      effect: true,
    }),
  )
  assert.equal(optional.passes[0].reads[0].from, null)
})

// ---------------------------------------------------------------- documents as data

test('A recorded parameter has to respect its own bounds', () => {
  const edited = (value: unknown) => {
    const data = JSON.parse(serializeDocument(define('d', simpleToneMap({ white: 4 }))))
    data.features[0].parameters.white.value = value
    return () => parseDocument(data)
  }
  edited(99)()
  for (const wrong of ['banana', 0, 1001])
    assert.deepEqual(fault(edited(wrong), 'schema').path, [
      'features',
      0,
      'parameters',
      'white',
      'value',
    ])
})

const plain = (id: string, ...parts: FeaturePart[]) =>
  feature(id, { category: 'test', description: id }, ...parts)

test('Documents that share features combine, and different ones with one id do not', () => {
  const base = plain('base', color('a'))
  const [first, second] = [define('first', base, plain('b')), define('second', base, plain('c'))]
  const both = define('both', first, second)
  assert.deepEqual(
    both.features.map((item) => item.id),
    ['base', 'b', 'c'],
  )
  // Data has no identity, so a copy from a file is as good as the original.
  assert.equal(define('again', first, parseDocument(serializeDocument(first))).features.length, 2)
  // Combining is closed: the result can be combined again.
  assert.equal(define('more', both, second, base).features.length, 3)
  const changed = define('changed', plain('base', color('a', {}, 'rgba8unorm')))
  assert.match(fault(() => define('both', first, changed), 'duplicate').message!, /different base/)
})

test('Whoever combines two features can say which one comes first', () => {
  const paint = (id: string) => plain(id, draw(`${id}.apply`, { writes: [write('scene')] }))
  const base = plain('base', color('scene'), show('scene'))
  const make = (...more: Parameters<typeof define>[1][]) =>
    compilePlan(define('d', base, paint('haze'), paint('fog'), ...more), webgpu)
  const passes = (...more: Parameters<typeof define>[1][]) =>
    make(...more).passes.map((item) => item.pass.id)
  assert.match(fault(() => make(), 'ambiguousOrder').message!, /order\('haze\.apply', 'fog\.apply'\)/)
  const ahead = order('haze.apply', 'fog.apply')
  // The later writer replaces everything, unless it blends, so only one of them is left.
  assert.deepEqual(passes(ahead), ['fog.apply', 'show'])
  assert.deepEqual(passes(order('fog.apply', 'haze.apply')), ['haze.apply', 'show'])
  const nested = define('outer', define('inner', base, paint('haze'), paint('fog'), ahead), ahead)
  assert.deepEqual(nested.orders, [ahead])
  assert.deepEqual(parseDocument(serializeDocument(nested)).orders, [ahead])
  const issue = fault(() => make(order('haze.aply', 'fog.apply')), 'unknownPass')
  assert.deepEqual([issue.path, issue.context!.similar], [['orders', 0, 'passes', 0], ['haze.apply']])
  fault(() => make(ahead, order('fog.apply', 'haze.apply')), 'ambiguousOrder')
  // Without the feature there is nothing left to put in order.
  assert.equal(define('less', nested, remove('fog')).orders, undefined)
})

test('An order reaches across a pass that is not needed', () => {
  const effect = (id: string) => pass.host(id, { operation: id, effect: true })
  const parts = [effect('c'), effect('a'), color('t'), image('b', { writes: [write('t')] })]
  const made = compilePlan(define('d', documentOf(...parts), order('a', 'b', 'c')), webgpu)
  assert.deepEqual(
    made.passes.map((item) => item.pass.id),
    ['a', 'c'],
  )
  const ring = [order('a', 'c'), order('c', 'a')]
  const issue = fault(() => compilePlan(define('d', documentOf(...parts), ...ring), webgpu), 'cycle')
  assert.match(issue.message!, /-\[order\]->/)
})

test('A group may hold parts of different kinds', () => {
  const rock = material('rock', {
    sets: ['opaque'],
    modules: [module('rock.surface', { description: 'Rock', code: '', fills: 'material.surface' })],
  })
  // The annotations are the test: `tsc` has to know what is in a group.
  const bundle: readonly (Feature | Material | Document | Remove)[] = compose(
    plain('a'),
    rock,
    compose(define('inner', plain('b')), remove('b')),
  )
  assert.equal(define('d', compose(plain('a'), rock)).materials.length, 1)
  assert.equal(define('d', plain('b'), compose(override(plain('b')), remove('b'))).features.length, 0)
  const inner = compose(color('t'), module('m', { description: '', code: '' }), order('x', 'y'))
  // @ts-expect-error An order belongs to a document and not to a feature.
  assert.throws(() => plain('f', ...inner))
  assert.equal(bundle.length, 4)
})

test('Removing an id that several parts share asks which one is meant', () => {
  const base = plain('f', color('same'), image('same', { writes: [write('same')] }))
  const issue = fault(() => extend(base, remove('same')), 'ambiguousPart')
  assert.deepEqual(issue.context!.kinds, ['resource', 'pass'])
  const [made] = extend(base, remove('same', 'pass')).implementations
  assert.deepEqual([made.passes, made.resources?.length], [undefined, 1])
  const [inside] = extend(base, within('default', remove('same', 'resource'))).implementations
  assert.deepEqual([inside.passes?.length, inside.resources], [1, undefined])
  const wrong = fault(() => extend(base, remove('same', 'slot')), 'unknownPart')
  assert.deepEqual(wrong.context!.kinds, ['resource', 'pass'])
  fault(() => define('d', plain('a'), remove('a', 'material')), 'unknownPart')
})

test('Promises that nothing keeps are not part of the contract', () => {
  const data = (change: (copy: Record<string, any>) => void) => {
    const copy = JSON.parse(
      serializeDocument(
        documentOf(
          color('a'),
          image('p', { writes: [write('a')], uniforms: { q: f32(1) } }),
          lever('l', {
            description: '',
            controls: { kind: 'uniform', pass: 'p', name: 'q' },
            levels: [1],
          }),
        ),
      ),
    )
    change(copy.features[0].implementations[0])
    return () => parseDocument(copy)
  }
  data(() => {})()
  fault(
    data((item) => (item.resources[0].lifetime = { kind: 'streamed', scope: 'view' })),
    'schema',
  )
  fault(
    data((item) => (item.levers[0].importance = 1)),
    'schema',
  )
})

// ---------------------------------------------------------------- explanations and debug views

test('Everything with an id can be explained', () => {
  const made = plan(
    color('a'),
    cycle('slow', { update: update.frequency(5) }),
    image('p', { cycle: 'slow', writes: [write('a')], uniforms: { q: f32(input('acme.level')) } }),
    lever('knob', {
      description: 'Quality',
      controls: { kind: 'uniform', pass: 'p', name: 'q' },
      levels: [1, 2],
    }),
    lever('idle', { description: 'Unused', controls: { kind: 'rate', cycle: 'rare' }, levels: [1, 2] }),
    cycle('rare', { update: update.frequency(1) }),
    debugView('look', { description: 'The texture', resource: 'a', show: 'value.rgb' }),
    show('a'),
  )
  const about = (id: string) => {
    const [found] = explainPlan(made, id)
    return `${found.kind}: ${found.because.join('. ')}`
  }
  assert.match(about('knob'), /^lever: Quality.* uniform q of p.* from 1 to 2 and starts at 2/)
  assert.match(about('idle'), /has no effect/)
  assert.match(about('slow'), /^cycle: .*5 times per second\. p belong/)
  assert.match(about('rare'), /None of its passes run/)
  assert.match(about('look'), /^view: The texture\. It shows a/)
  assert.match(about('acme.level'), /^input: .*uniform q of the pass p of test\.feature/)
  assert.deepEqual(fault(() => explainPlan(made, 'knobb'), 'unknownPart').context!.similar, ['knob'])
  const rock = material('rock', {
    sets: ['opaque'],
    modules: [module('rock.surface', { description: 'Rock', code: '', fills: 'material.surface' })],
  })
  const [found] = explainPlan(compilePlan(define('d', rock), webgpu), 'rock')
  assert.match(found.because.join(), /rock\.surface.*opaque.*no pass/)
})

test('A debug view is checked with the document and not when somebody opens it', () => {
  const make = (options: Partial<Parameters<typeof debugView>[1]>) =>
    plan(
      color('a', { stages: ['s'] }),
      words('n'),
      debugView('v', { description: '', resource: 'a', show: 'value.rgb', ...options }),
    )
  const at = ['features', 0, 'implementations', 0, 'views', 0]
  make({ stage: 's', mip: 0, layer: 0 })
  assert.deepEqual(fault(() => make({ stage: 'z' }), 'unknownStage').path, [...at, 'stage'])
  assert.deepEqual(fault(() => make({ mip: 7 }), 'mip').path, [...at, 'mip'])
  assert.deepEqual(fault(() => make({ layer: 9 }), 'layer').path, [...at, 'layer'])
  assert.deepEqual(fault(() => make({ uses: ['nobody'] }), 'unknownModule').path, [...at, 'uses', 0])
  assert.deepEqual(fault(() => make({ resource: 'n' }), 'usage').path, [...at, 'resource'])
  assert.match(make({ resource: 'gone' }).notes.join(), /v is left out/)
})

test('A mistake in the expression of a debug view points at the view', async () => {
  const { view } = setup()
  const main = await view({
    document: define(
      'd',
      documentOf(
        color('a'),
        fill('a'),
        debugView('v', { description: '', resource: 'a', show: 'nothing(value)' }),
        show('a'),
      ),
      // The image that is shown takes part in an order, but a debug view shows another one.
      order('fill.a.0', 'show'),
    ),
  })
  await assert.rejects(main.show('v'), (error: any) => {
    assert.deepEqual(error.data.path, ['features', 0, 'implementations', 0, 'views', 0, 'show'])
    assert.deepEqual([error.data.context.line, error.data.context.column], [1, 1])
    assert.match(error.data.message, /^v:1:1 /)
    return true
  })
})

// ---------------------------------------------------------------- sizes, history and buffers

test('What several views share cannot follow the size of one of them', () => {
  const make = (size: Parameters<typeof texture>[1]['size'], scope: 'view' | 'world' | 'shared') =>
    plan(
      color('small', { size: extent.render(1, 2) }),
      color('a', { size, lifetime: lifetime.persistent(scope) }),
      image('p', { writes: [write('a')], effect: true }),
    )
  for (const scope of ['world', 'shared'] as const) {
    for (const size of [extent.render(), extent.output(1, 2), extent.of('small')])
      assert.deepEqual(fault(() => make(size, scope), 'sharedSize').path.slice(-2), [1, 'size'])
    make(extent.fixed(8, 8), scope)
  }
  make(extent.render(), 'view')
})

test('Everything that follows an external texture follows its actual size', async () => {
  const parts = [
    color('asset', { size: extent.fixed(64, 64), lifetime: lifetime.external() }),
    color('half', { size: extent.of('asset', 1, 2), lifetime: lifetime.frame() }),
    pass.raster('up', {
      writes: [write('asset', { as: 'o' })],
      draw: { kind: 'fullscreen' },
      program: '@fragment fn fragment(in: Screen) -> Out { return Out(vec4f(1.0)); }',
    }),
    pass.image('down', {
      reads: [read('asset', { as: 'a' })],
      writes: [write('half', { as: 'o' })],
      effect: true,
      program: 'fn kernel(id: vec3u) -> Out { return Out(textureLoad(a, vec2i(id.xy), 0)); }',
    }),
  ]
  let edge = 6
  const { view, work } = setup({
    modules: [{ id: 'host', sizes: { asset: () => ({ width: edge, height: 5, depth: 1 }) } }],
  })
  const main = await view({ document: documentOf(...parts) })
  run(main)
  const size = (id: string) => main.inspect().resources.find((item) => item.id === id)!.size
  assert.deepEqual(
    [size('asset'), size('half')],
    [
      [6, 5, 1],
      [3, 3, 1],
    ],
  )
  const [up] = work('up')
  assert.ok(up.kind === 'raster')
  assert.deepEqual(up.viewport, { x: 0, y: 0, width: 6, height: 5 })
  edge = 10
  run(main, 1, 1)
  assert.deepEqual(
    [size('asset'), size('half')],
    [
      [10, 5, 1],
      [5, 3, 1],
    ],
  )
  edge = 0
  assert.throws(() => run(main, 1, 2), codeOf('render.externalSize'))
})

test('A switched off pass leaves its clear value, also in a texture with a history', () => {
  const parts = [
    color('ao', { lifetime: lifetime.history(1) }),
    seen,
    image('occlusion', { when: input('on'), writes: [write('ao', { clear: [1, 1, 1, 1] })] }),
    image('look', {
      reads: [read('ao', { as: 'now' }), read('ao', { as: 'old', previous: 1 })],
      writes: [write('seen')],
      effect: true,
    }),
  ]
  let state = createSchedule(plan(...parts))
  const found = [1, 1, 0, 0, 1, 1].map((on, frame) => {
    const made = scheduleFrame(state, { time: frame, delta: 1, frame, sizes, inputs: { on } })
    state = made.state
    const step = made.steps.find((item) => item.kind === 'pass' && item.pass === 'look')
    assert.ok(step?.kind === 'pass')
    const [now, old] = step.reads
    assert.notEqual(now!.copy, old!.copy)
    return [clears(made.steps).length, old!.valid]
  })
  // The frames without a result have a value to show and nothing to remember.
  assert.deepEqual(found, [
    [0, false],
    [0, true],
    [1, true],
    [1, false],
    [0, false],
    [0, true],
  ])
})

test('A buffer that no shader touches still says what it is made for', () => {
  const made = compilePlan(
    documentOf(
      words('a'),
      words('c'),
      pass.host('load', { operation: 'load', writes: [write('a')] }),
      pass.copy('copy', { from: 'a', to: 'c' }),
      pass.readback('back', { from: 'c', to: 'data' }),
    ),
    webgl,
  )
  for (const { resource } of made.resources)
    assert.deepEqual(resource.kind === 'buffer' && resource.usage, ['storage'])
})

test('A uniform that a pass and its module both declare takes up room once', () => {
  const many = 'array<vec4f,300>'
  const value = Array<number>(1200).fill(0)
  const shared = module('m', { description: '', code: '', uniforms: { big: { type: many, value } } })
  const made = plan(
    seen,
    shared,
    image('p', {
      uses: ['m'],
      uniforms: { big: { type: many, value } },
      writes: [write('seen')],
      effect: true,
    }),
  )
  const limited = (uniformBytes: number) => ({ ...webgpu, limits: { ...webgpu.limits, uniformBytes } })
  assert.deepEqual(compilePlan(made.document, limited(4800)).notes, [])
  const issue = fault(() => compilePlan(made.document, limited(4000)), 'limit')
  assert.deepEqual([issue.context!.limit, issue.context!.used], ['uniformBytes', 4800])
})

// ---------------------------------------------------------------- inputs and backends

test('A world cannot give an input that a host module owns', async () => {
  const { view } = setup()
  const clash = world('w', { environment: { 'sun.direction': [1, 0, 0] } })
  const rejected = (error: any) => {
    assert.equal(error.data.code, 'render.inputConflict')
    assert.deepEqual(error.data.path, ['world', 'environment', 'sun.direction'])
    return true
  }
  await assert.rejects(view({ world: clash }), rejected)
  const main = await view()
  await assert.rejects(main.update({ world: clash }), rejected)
  run(main)
  // Weather has defaults, which are there to be replaced.
  await main.update({ world: world('w', { environment: { 'weather.rain': 1 } }) })
})

test('A missing input is found before the old picture is gone, and says who needs it', async () => {
  const { view, all } = setup()
  const asks = (id: string) =>
    documentOf(
      color('out'),
      module('acme.wave', {
        description: '',
        code: 'fn wave() -> f32 { return u.height; }',
        uniforms: { height: f32(input(id)) },
      }),
      pass.image('p', {
        writes: [write('out', { as: 'o' })],
        program: {
          uses: ['acme.wave'],
          code: 'fn kernel(id: vec3u) -> Out { return Out(vec4f(wave())); }',
        },
      }),
      show('out'),
    )
  const sea = world('sea', { environment: { 'acme.height': 2 } })
  const main = await view({ document: asks('acme.height'), world: sea })
  run(main)
  await assert.rejects(main.update({ document: asks('acme.nobody') }), (error: any) => {
    const { code, path, context } = error.data
    assert.equal(code, 'render.missingInput')
    assert.deepEqual(path, [
      'features',
      0,
      'implementations',
      0,
      'modules',
      0,
      'uniforms',
      'height',
      'value',
    ])
    assert.deepEqual(context, {
      input: 'acme.nobody',
      feature: 'test.feature',
      pass: 'p',
      module: 'acme.wave',
      uniform: 'height',
    })
    return true
  })
  // A world without the value is refused as well, whether it is another one or the same.
  for (const id of ['sea', 'land'])
    await assert.rejects(main.update({ world: world(id) }), codeOf('render.missingInput'))
  run(main, 1, 1)
  assert.equal(all('present').length, 2)
  assert.equal(main.inspect().world, 'sea')
})

test('Another package can name everything that a backend is made of', () => {
  // The annotations are the test, together with the entry in package.json.
  const device: Device = entry.createRecordingDevice()
  const encoder: Encoder = device.begin(1)
  encoder.submit()
  const program: Pick<LinkedProgram, 'key'> = { key: 'k' }
  assert.ok(new entry.DeviceFault('x', [], program.key) instanceof Error)
  assert.equal(typeof entry.checkPipeline, 'function')
  assert.ok(render && buffer)
})

test('A raster pass draws into the viewport that it names, and clears everything', async () => {
  const drawInto = (viewport: NonNullable<RasterPass['viewport']>) =>
    documentOf(
      color('a', square(16)),
      pass.raster('spot', {
        viewport,
        writes: [write('a', { as: 'o', clear: [1, 0, 0, 1] })],
        program: 'fn fragment(in: Screen) -> Out { return Out(vec4f(in.uv, 0.0, 1.0)); }'.replace(
          'fn',
          '@fragment fn',
        ),
        effect: true,
      }),
    )
  const { view, work } = setup({
    modules: [{ id: 'spot', inputs: { 'spot.rect': ({ frame }) => [frame, 8, 4, 8] } }],
  })
  const main = await view({ document: drawInto(input('spot.rect')) })
  run(main, 2)
  const rect = { x: 1, y: 8, width: 4, height: 8 }
  const drawn = work('spot').at(-1)!
  assert.ok(drawn.kind === 'raster')
  assert.deepEqual([drawn.viewport, drawn.scissor, drawn.colors[0].load], [rect, rect, 'clear'])
  await main.update({ document: drawInto([8, 0, 12, 4]) })
  assert.throws(() => run(main, 1, 2), codeOf('render.viewport'))
})

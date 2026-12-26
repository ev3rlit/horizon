import assert from 'node:assert/strict'
import test from 'node:test'
import {
  compilePlan,
  compilePlanResult,
  cycle,
  define,
  extent,
  f32,
  feature,
  implementation,
  input,
  lever,
  lifetime,
  material,
  module,
  sampler,
  serializeDocument,
  slot,
  update,
  type Buffer,
  type Capabilities,
  type Document,
  type FeaturePart,
  type Id,
  type Plan,
} from '../src/index'
import {
  color,
  documentOf,
  draw,
  fault,
  image,
  pass,
  read,
  show,
  webgl,
  webgpu,
  withSupport,
  words,
  write,
} from './graph-fixtures'

const plan = (parts: FeaturePart[], capabilities: Capabilities = webgpu) =>
  compilePlan(documentOf(...parts), capabilities)
const failing = (code: string, parts: FeaturePart[], capabilities: Capabilities = webgpu) =>
  fault(() => plan(parts, capabilities), code)
const order = (made: Plan) => made.passes.map((item) => item.pass.id)
const planned = (made: Plan, id: Id) => made.passes.find((item) => item.pass.id === id)!
const resource = (made: Plan, id: Id) => made.resources.find((item) => item.resource.id === id)!
const depth = (id = 'scene.depth', stages?: string[]) =>
  color(id, stages ? { stages } : {}, 'depth32float')

test('Reads and writes decide the order, not the order of declaration', () => {
  const made = plan([
    show('c'),
    image('three', { reads: [read('b')], writes: [write('c')] }),
    image('two', { reads: [read('a')], writes: [write('b')] }),
    image('one', { writes: [write('a')] }),
    color('a'),
    color('b'),
    color('c'),
  ])
  assert.deepEqual(order(made), ['one', 'two', 'three', 'show'])
  assert.deepEqual(planned(made, 'three').after, ['two'])
  assert.deepEqual(planned(made, 'three').reads[0].from, { resource: 'b', version: 1 })
})

test('Stages order the passes that change one texture and name the version each reader sees', () => {
  const made = plan([
    color('scene', { stages: ['light', 'sky', 'fog'] }),
    color('early'),
    show('scene'),
    draw('fog', { writes: [write('scene', { stage: 'fog', mode: 'modify', blend: 'over' })] }),
    image('copy', { reads: [read('scene', { stage: 'light' })], writes: [write('early')] }),
    draw('sky', {
      reads: [read('early')],
      writes: [write('scene', { stage: 'sky', mode: 'modify' })],
    }),
    image('light', { writes: [write('scene', { stage: 'light' })] }),
  ])
  assert.deepEqual(order(made), ['light', 'copy', 'sky', 'fog', 'show'])
  assert.equal(planned(made, 'copy').reads[0].from!.version, 1)
  assert.equal(planned(made, 'show').reads[0].from!.version, 3)
  assert.deepEqual(
    order(made).flatMap((id) =>
      planned(made, id).writes.map((item) => [id, item.to.version, item.load]),
    ),
    [
      ['light', 1, 'discard'],
      ['copy', 1, 'discard'],
      ['sky', 2, 'load'],
      ['fog', 3, 'load'],
    ],
  )
})

test('A reader of an earlier stage runs before the next writer changes the storage', () => {
  const made = plan([
    color('scene', { stages: ['a', 'b'] }),
    color('snapshot'),
    color('out'),
    show('out'),
    image('first', { writes: [write('scene', { stage: 'a' })] }),
    draw('second', { writes: [write('scene', { stage: 'b', mode: 'modify' })] }),
    image('take', { reads: [read('scene', { stage: 'a' })], writes: [write('snapshot')] }),
    image('join', { reads: [read('scene'), read('snapshot')], writes: [write('out')] }),
  ])
  assert.deepEqual(order(made), ['first', 'take', 'second', 'join', 'show'])
  assert(planned(made, 'second').after.includes('take'))
})

test('Two writers without an order are an error that names both and suggests a free stage', () => {
  const issue = failing('ambiguousOrder', [
    color('scene', { stages: ['light', 'sky', 'fog'] }),
    draw('sky.draw', { writes: [write('scene', { stage: 'sky' })] }),
    draw('sun.draw', { writes: [write('scene', { stage: 'sky' })] }),
    image('light', { writes: [write('scene', { stage: 'light' })] }),
    show('scene'),
  ])
  assert.deepEqual(issue.context.passes, ['sky.draw', 'sun.draw'])
  assert.deepEqual(issue.context.freeStages, ['fog'])
  assert.match(issue.message!, /sky\.draw.*sun\.draw.*free stage: fog/s)
  assert.deepEqual(issue.path, ['features', 0, 'implementations', 0, 'passes', 1, 'writes', 0])
  failing('ambiguousOrder', [
    words('list'),
    pass.host('x', { operation: 'x', writes: [write('list')] }),
    pass.host('y', { operation: 'y', writes: [write('list')] }),
  ])
})

test('Writers of one stage may follow an order that another resource gives', () => {
  const parts = (link: boolean): FeaturePart[] => [
    color('scene'),
    color('mask'),
    show('scene'),
    image('over', {
      reads: [read('scene'), ...(link ? [read('mask')] : [])],
      writes: [write('scene', { mode: 'modify' })],
    }),
    image('base', { writes: [write('scene'), write('mask')] }),
  ]
  const made = plan(parts(true))
  assert.deepEqual(order(made), ['base', 'over', 'show'])
  // Without a stage, a pass that changes a texture reads what was there before.
  assert.equal(planned(made, 'over').reads[0].from!.version, 1)
  assert.equal(resource(made, 'scene').copies, 2)
  failing('ambiguousOrder', parts(false))
})

test('Commuting writers share a stage, and only the first of them clears', () => {
  const layer = (id: string) =>
    draw(id, {
      writes: [write('scene', { commutes: true })],
      depth: { resource: 'depth' },
    })
  const made = plan([color('scene'), depth('depth'), show('scene'), layer('b'), layer('a')])
  assert.deepEqual(
    made.passes.slice(0, 2).map((item) => [item.pass.id, item.writes[0].load, item.depth!.load]),
    [
      ['b', 'clear', 'clear'],
      ['a', 'load', 'load'],
    ],
  )
  failing('mixedModes', [
    color('scene'),
    draw('a', { writes: [write('scene', { commutes: true })] }),
    draw('b', { writes: [write('scene', { commutes: true, mode: 'modify' })] }),
  ])
  failing('commutes', [color('scene'), image('a', { writes: [write('scene', { commutes: true })] })])
})

test('Passes that wait for each other are reported with the whole ring', () => {
  const issue = failing('cycle', [
    color('a'),
    color('b'),
    color('c'),
    image('one', { reads: [read('c')], writes: [write('a')] }),
    image('two', { reads: [read('a')], writes: [write('b')] }),
    image('three', { reads: [read('b')], writes: [write('c')] }),
    show('c'),
  ])
  const ring = issue.context.cycle as string[]
  assert.deepEqual([...ring].sort(), ['one', 'three', 'two'])
  assert.equal((issue.context.through as unknown[]).length, 3)
  assert.match(issue.message!, /one -\[a\]-> two -\[b\]-> three -\[c\]-> one/)
})

test('A branch that nothing uses is still checked before it is removed', () => {
  const dead = (...parts: FeaturePart[]) => [
    color('out'),
    image('main', { writes: [write('out')] }),
    show('out'),
    ...parts,
  ]
  const made = plan(dead(color('x'), image('unused', { writes: [write('x')] })))
  assert.deepEqual(made.culled, [{ pass: 'unused', feature: 'test.feature', reason: 'unused' }])
  assert.equal(resource(made, 'x'), undefined)
  failing('unknownResource', dead(image('unused', { writes: [write('nowhere')] })))
  failing(
    'missingProducer',
    dead(color('x'), color('y'), image('u', { reads: [read('x')], writes: [write('y')] })),
  )
  failing(
    'cycle',
    dead(
      color('x'),
      color('y'),
      image('u', { reads: [read('x')], writes: [write('y')] }),
      image('v', { reads: [read('y')], writes: [write('x')] }),
    ),
  )
})

test('Effects, readbacks, shared content and history that is read keep their passes', () => {
  const made = plan([
    color('out'),
    color('memory', { lifetime: lifetime.history() }),
    color('forgotten', { lifetime: lifetime.history() }),
    color('probes', { lifetime: lifetime.persistent('world'), size: extent.fixed(8, 8) }),
    color('mine', { lifetime: lifetime.persistent('view') }),
    color('unread', { lifetime: lifetime.persistent('view') }),
    color('stats'),
    pass.host('log', { operation: 'log', effect: true }),
    image('probe', { writes: [write('probes')] }),
    image('remember', {
      reads: [read('memory', { previous: 1 })],
      writes: [write('out'), write('memory')],
    }),
    image('forget', { reads: [read('forgotten', { previous: 1 })], writes: [write('forgotten')] }),
    draw('grow', { writes: [write('mine', { mode: 'modify' })] }),
    image('uses', { reads: [read('mine')], writes: [write('stats')] }),
    draw('useless', { writes: [write('unread')] }),
    pass.readback('measure', { from: 'stats', to: 'statistics' }),
    show('out'),
  ])
  assert.deepEqual(made.culled.map((item) => item.pass).sort(), ['forget', 'useless'])
  assert.equal(resource(made, 'memory').copies, 2)
  assert.deepEqual(planned(made, 'remember').reads[0].from, { resource: 'memory', version: -1 })
  assert.equal(planned(made, 'grow').writes[0].load, 'load')
})

test('Earlier writers disappear when a later one replaces everything they made', () => {
  const made = plan([
    color('scene', { stages: ['a', 'b'] }),
    show('scene'),
    image('hidden', { writes: [write('scene', { stage: 'a' })] }),
    image('final', { writes: [write('scene', { stage: 'b' })] }),
  ])
  assert.deepEqual(order(made), ['final', 'show'])
})

test('An implementation is chosen by capability and the others say why they were rejected', () => {
  const particles = feature(
    'particles',
    { category: 'test', description: '' },
    color('out'),
    show('out'),
    implementation(
      'subgroups',
      { needs: ['subgroups', 'compute'] },
      image('a', { writes: [write('out')] }),
    ),
    implementation(
      'compute',
      {},
      pass.compute('a', {
        program: '',
        writes: [write('out')],
        workgroups: { cover: 'out', size: [8, 8, 1] },
      }),
    ),
    implementation('draw', {}, draw('a', { writes: [write('out')] })),
  )
  const document = define('d', particles)
  assert.deepEqual(compilePlan(document, webgpu).selected, [
    {
      feature: 'particles',
      implementation: 'compute',
      rejected: [{ implementation: 'subgroups', missing: ['subgroups'] }],
    },
  ])
  assert.equal(compilePlan(document, webgl).selected[0].implementation, 'draw')
  const onlyCompute = define('d', {
    ...particles,
    implementations: particles.implementations.slice(0, 2),
  })
  const issue = fault(() => compilePlan(onlyCompute, webgl), 'unsupported')
  assert.deepEqual(issue.context.rejected, [
    { implementation: 'subgroups', missing: ['compute', 'subgroups'] },
    { implementation: 'compute', missing: ['compute'] },
  ])
})

test('A pass whose own needs are not met is left out, and its optional readers notice', () => {
  const parts = (optional?: true): FeaturePart[] => [
    color('ao'),
    color('out'),
    pass.compute('occlusion', {
      program: '',
      needs: ['compute'],
      writes: [write('ao')],
      workgroups: [1, 1, 1],
    }),
    image('light', { reads: [read('ao', { optional })], writes: [write('out')] }),
    show('out'),
  ]
  const made = plan(parts(true), webgl)
  assert.deepEqual(made.culled, [{ pass: 'occlusion', feature: 'test.feature', reason: 'capability' }])
  assert.equal(planned(made, 'light').reads[0].from, null)
  assert.match(made.notes.join(), /occlusion.*compute/)
  const issue = failing('missingProducer', parts(), webgl)
  assert.deepEqual(issue.context.unsupported, ['occlusion'])
})

test('An image pass is drawn, unless it fills many layers of a format that can be stored', () => {
  const parts = [
    color('a'),
    color('b', {}, 'rg16float'),
    color('c'),
    image('stored', { writes: [write('a')] }),
    image('drawn', { reads: [read('a')], writes: [write('b')] }),
    draw('base', { reads: [read('b')], writes: [write('c')] }),
    image('blended', { reads: [read('b')], writes: [write('c', { mode: 'modify', blend: 'add' })] }),
  ]
  const stages = [...parts.slice(0, 2), color('c', { stages: ['x', 'y'] }), ...parts.slice(3, 5)]
  const made = plan([
    ...stages,
    draw('base', { reads: [read('b')], writes: [write('c', { stage: 'x' })] }),
    image('blended', {
      reads: [read('b')],
      writes: [write('c', { stage: 'y', mode: 'modify', blend: 'add' })],
    }),
    show('c'),
  ])
  assert.deepEqual(
    made.passes.map((item) => item.method),
    ['fragment', 'fragment', 'raster', 'fragment', 'present'],
  )
  const layered = (shape: '2d-array' | '3d', layer?: number) =>
    plan([
      color('a', { shape, size: extent.fixed(8, 8, 6) }),
      image('p', { effect: true, writes: [write('a', { ...(layer !== undefined && { layer }) })] }),
    ])
  assert.deepEqual(
    [layered('3d'), layered('2d-array'), layered('2d-array', 2)].map((item) => item.passes[0].method),
    ['compute', 'compute', 'fragment'],
  )
  assert.equal(
    plan([color('a'), image('p', { writes: [write('a')] }), show('a')], webgl).passes[0].method,
    'fragment',
  )
  const issue = failing('attachments', [
    ...['a', 'b', 'c', 'd', 'e'].map((id) => color(id)),
    image('many', { writes: ['a', 'b', 'c', 'd', 'e'].map((id) => write(id)) }),
  ])
  assert.match(issue.message!, /40 bytes per pixel and webgpu allows 32/)
})

test('Modules bring their reads, and slots decide which module that is', () => {
  const library = [
    color('shadow'),
    color('out'),
    slot('sun.visibility', {
      description: 'Share of the sun',
      signature: 'fn sun_visibility(p: vec3f) -> f32',
      fallback: 'return 1.0;',
    }),
    draw('shadow.draw', { writes: [write('shadow')] }),
    image('light', { uses: ['sun.visibility'], writes: [write('out')] }),
    show('out'),
  ]
  const shadow = module('shadow.lookup', {
    description: '',
    code: '',
    fills: 'sun.visibility',
    reads: [read('shadow')],
  })
  const without = plan(library)
  assert.deepEqual(
    without.culled.map((item) => item.pass),
    ['shadow.draw'],
  )
  const made = plan([...library, shadow])
  assert.deepEqual(order(made), ['shadow.draw', 'light', 'show'])
  assert.deepEqual(planned(made, 'light').reads, [
    { read: { resource: 'shadow', as: 'shadow' }, from: { resource: 'shadow', version: 1 } },
  ])
  assert.notEqual(planned(made, 'light').programs[0].key, planned(without, 'light').programs[0].key)
  failing('slotConflict', [
    ...library,
    shadow,
    module('other', { description: '', code: '', fills: 'sun.visibility' }),
  ])
  const issue = failing('unknownModule', [
    ...library,
    image('x', { uses: ['sun.visiblity'], writes: [write('out')] }),
  ])
  assert.deepEqual(issue.context.similar, ['sun.visibility'])
  // A module that this device cannot run leaves the slot to its fallback.
  const needy = plan([...library, { ...shadow, needs: ['subgroups'] }])
  assert.deepEqual(
    needy.culled.map((item) => item.pass),
    ['shadow.draw'],
  )
  assert.deepEqual(needy.modules, [])
})

test('A set of materials gives a pass one program per material with its own reads', () => {
  const surface = (id: string, reads?: ReturnType<typeof read>[]) =>
    material(id, {
      sets: ['opaque'],
      modules: [
        module(`${id}.surface`, { description: '', code: '', fills: 'material.surface', reads }),
      ],
    })
  const base = feature(
    'geometry',
    { category: 'test', description: '' },
    slot('material.surface', {
      description: '',
      signature: 'fn material_surface() -> f32',
      fallback: 'return 0.0;',
    }),
    color('out'),
    color('atlas', { lifetime: lifetime.external('world'), size: extent.fixed(64, 64) }),
    words('records', { lifetime: lifetime.external('world') }),
    draw('opaque.draw', {
      uses: ['material.surface'],
      materials: 'opaque',
      writes: [write('out')],
      draw: { kind: 'indirect', args: 'records', count: 1 },
    }),
    show('out'),
  )
  const made = compilePlan(define('d', base, surface('rock'), surface('moss', [read('atlas')])), webgpu)
  const item = planned(made, 'opaque.draw')
  assert.deepEqual(
    item.programs.map((program) => program.material),
    ['rock', 'moss'],
  )
  assert.notEqual(item.programs[0].key, item.programs[1].key)
  assert.deepEqual(
    item.reads.map(({ read: access }) => access.resource),
    ['atlas'],
  )
  assert.deepEqual(item.sources, [{ resource: 'records', version: 0 }])
  const plain = compilePlan(define('d', base), webgpu)
  assert.deepEqual(
    planned(plain, 'opaque.draw').programs.map((program) => program.material),
    [null],
  )
  const lonely = material('lonely', {
    sets: ['nowhere'],
    modules: [module('lonely.surface', { description: '', code: '', fills: 'material.surface' })],
  })
  const apart = compilePlan(define('d', base, lonely), webgpu)
  assert.match(apart.notes.join(), /lonely joins the set nowhere/)
  // Its records belong to another set, so this pass must not draw them with the fallback.
  assert.deepEqual(planned(apart, 'opaque.draw').programs, [])
  fault(() => compilePlan(define('d', base, { ...lonely, surface: 'nothing' }), webgpu), 'material')
})

test('Storage is shared only by equal descriptions that never live at the same time', () => {
  const step = (from: string, to: string) =>
    image(`${from}.${to}`, { reads: [read(from)], writes: [write(to)] })
  const made = plan([
    ...['a', 'b', 'c', 'd'].map((id) => color(id)),
    color('half', { size: extent.render(1, 2) }),
    color('out', { lifetime: lifetime.frame() }),
    image('start', { writes: [write('a')] }),
    step('a', 'b'),
    step('b', 'c'),
    step('c', 'half'),
    step('half', 'd'),
    step('d', 'out'),
    show('out'),
  ])
  const slots = Object.fromEntries(made.resources.map((item) => [item.resource.id, item.slot]))
  assert(slots.a)
  assert.equal(slots.a, slots.c)
  assert.notEqual(slots.a, slots.b)
  assert.equal(slots.d, slots.a)
  assert.notEqual(slots.half, slots.a)
  assert.equal(slots.out, null)
})

test('Draws with the same attachments follow each other when nothing prevents it', () => {
  const layer = (id: string, target: string) => draw(id, { writes: [write(target, { commutes: true })] })
  const made = plan([
    color('a'),
    color('b'),
    color('out'),
    layer('a1', 'a'),
    layer('b1', 'b'),
    layer('a2', 'a'),
    layer('b2', 'b'),
    image('join', { reads: [read('a'), read('b')], writes: [write('out')] }),
    show('out'),
  ])
  assert.deepEqual(order(made), ['a1', 'a2', 'b1', 'b2', 'join', 'show'])
})

test('A mip chain is a chain of passes on one texture', () => {
  const down = (mip: number) =>
    image(`down${mip}`, {
      reads: [read('pyramid', { as: 'finer', mip: mip - 1 })],
      writes: [write('pyramid', { mip })],
    })
  const made = plan([
    color('pyramid', { mips: 4 }),
    color('out'),
    image('use', { reads: [read('pyramid')], writes: [write('out')] }),
    down(3),
    down(2),
    down(1),
    image('down0', { writes: [write('pyramid')] }),
    show('out'),
  ])
  assert.deepEqual(order(made), ['down0', 'down1', 'down2', 'down3', 'use', 'show'])
  assert.equal(planned(made, 'use').reads[0].from!.version, 4)
  assert.equal(resource(made, 'pyramid').copies, 1)
  failing('mip', [color('pyramid', { mips: 2 }), down(2)])
  const gap = plan([
    color('pyramid', { mips: 3 }),
    color('out'),
    image('base', { writes: [write('pyramid')] }),
    image('use', { reads: [read('pyramid')], writes: [write('out')] }),
    show('out'),
  ])
  assert.match(gap.notes.join(), /use reads pyramid, but nothing writes its mip 1, mip 2/)
  // With several mips there is no whole second copy to read the old content from.
  failing('readsTarget', [
    color('pyramid', { mips: 2, stages: ['made', 'changed'] }),
    image('base', { writes: [write('pyramid', { stage: 'made' })] }),
    image('next', { writes: [write('pyramid', { stage: 'made', mip: 1 })] }),
    image('bad', {
      reads: [read('pyramid')],
      writes: [write('pyramid', { stage: 'changed', mode: 'modify' })],
    }),
  ])
})

test('Layers of an array have writers of their own', () => {
  const cascade = (layer: number) =>
    draw(`cascade${layer}`, { depth: { resource: 'shadow', layer, clear: 0 } })
  const made = plan([
    color('shadow', { shape: '2d-array', size: extent.fixed(512, 512, 2) }, 'depth32float'),
    color('out'),
    cascade(0),
    cascade(1),
    image('light', { reads: [read('shadow', { compare: true })], writes: [write('out')] }),
    show('out'),
  ])
  assert.deepEqual(
    made.passes.slice(0, 2).map((item) => item.depth!.load),
    ['clear', 'clear'],
  )
  assert.deepEqual(planned(made, 'light').after, ['cascade0', 'cascade1'])
  assert.deepEqual(made.notes, [])
  const array = color('shadow', { shape: '2d-array', size: extent.fixed(512, 512, 2) }, 'depth32float')
  failing('layer', [array, cascade(2)])
  failing('layer', [array, draw('any', { depth: { resource: 'shadow' } })])
})

test('Passes that clear depth together need not all name the value', () => {
  const made = plan([
    depth('d'),
    color('out'),
    draw('a', { depth: { resource: 'd' } }),
    draw('b', { depth: { resource: 'd', clear: 0.5 } }),
    image('use', { reads: [read('d')], writes: [write('out')] }),
    show('out'),
  ])
  assert.deepEqual(
    made.passes.slice(0, 2).map((item) => [item.depth!.load, item.depth!.clear]),
    [
      ['clear', 0.5],
      ['load', 0.5],
    ],
  )
  failing('depthClear', [
    depth('d'),
    draw('a', { depth: { resource: 'd', clear: 1 } }),
    draw('b', { depth: { resource: 'd', clear: 0.5 } }),
  ])
})

test('A pass may test depth that it also reads, but not read what it draws onto', () => {
  const base = [
    depth('d'),
    color('scene', { stages: ['a', 'b'] }),
    draw('pre', { depth: { resource: 'd' } }),
  ]
  const water = (options: Parameters<typeof draw>[1]) => [
    ...base,
    draw('solid', { writes: [write('scene', { stage: 'a' })] }),
    draw('water', {
      ...options,
      writes: [write('scene', { stage: 'b', mode: 'modify', blend: 'over' })],
    }),
    show('scene'),
  ]
  const made = plan(water({ reads: [read('d')], depth: { resource: 'd', write: false } }))
  assert.deepEqual(planned(made, 'water').depth, {
    from: { resource: 'd', version: 1 },
    to: null,
    load: 'load',
    clear: 0,
  })
  failing('readsTarget', water({ reads: [read('scene')] }))
  failing('readsOwnWrite', water({ reads: [read('scene', { stage: 'b' })] }))
})

test('Accesses that make no sense are rejected with the place of the mistake', () => {
  const cases: [string, FeaturePart[]][] = [
    ['unknownStage', [color('a'), image('p', { writes: [write('a', { stage: 'x' })] })]],
    ['missingStage', [color('a', { stages: ['x'] }), image('p', { writes: [write('a')] })]],
    [
      'unknownStage',
      [
        color('a'),
        color('b'),
        image('p', { writes: [write('a')] }),
        image('q', { reads: [read('a', { stage: 'x' })], writes: [write('b')] }),
      ],
    ],
    ['usage', [words('w'), image('p', { writes: [write('w')] })]],
    ['usage', [depth('d'), draw('p', { writes: [write('d')] })]],
    ['usage', [color('c'), draw('p', { depth: { resource: 'c' } })]],
    [
      'usage',
      [
        color('c'),
        color('o'),
        image('w', { writes: [write('c')] }),
        image('p', { reads: [read('c', { compare: true })], writes: [write('o')] }),
      ],
    ],
    [
      'usage',
      [
        words('w'),
        color('o'),
        pass.host('h', { operation: 'h', writes: [write('w')] }),
        image('p', { reads: [read('w', { mip: 1 })], writes: [write('o')] }),
      ],
    ],
    ['blend', [color('c', {}, 'r32uint'), draw('p', { writes: [write('c', { blend: 'add' })] })]],
    ['usage', [color('c'), pass.host('p', { operation: 'x', writes: [write('c', { blend: 'add' })] })]],
    ['modifyWithoutRead', [color('c'), image('p', { writes: [write('c', { mode: 'modify' })] })]],
    ['writesTwice', [color('c'), image('p', { writes: [write('c'), write('c', { as: 'again' })] })]],
    [
      'duplicateName',
      [
        color('c'),
        color('d'),
        image('p', { writes: [write('c', { as: 'o' }), write('d', { as: 'o' })] }),
      ],
    ],
    ['noOutput', [pass.host('p', { operation: 'x' })]],
    [
      'history',
      [
        color('c'),
        color('d'),
        image('w', { writes: [write('c')] }),
        image('p', { reads: [read('c', { previous: 1 })], writes: [write('d')] }),
      ],
    ],
    [
      'history',
      [
        color('c', { lifetime: lifetime.history(1) }),
        image('p', { reads: [read('c', { previous: 2 })], writes: [write('c')] }),
      ],
    ],
    ['unknownCycle', [color('c'), image('p', { cycle: 'none', writes: [write('c')] })]],
    ['shape', [color('c', { size: extent.fixed(4, 4, 4) })]],
    ['sizeCycle', [color('a', { size: extent.of('b') }), color('b', { size: extent.of('a') })]],
    ['unknownResource', [color('a', { size: extent.of('nothing') })]],
    ['format', [color('a', {}, 'rgb10a2unorm')]],
    [
      'textureSize',
      [color('a', { size: extent.fixed(10000, 4) }), image('p', { writes: [write('a')] })],
    ],
    [
      'duplicate',
      [
        color('a'),
        image('p', { writes: [write('a')] }),
        show('a'),
        pass.present('again', { from: 'a' }),
      ],
    ],
    [
      'usage',
      [
        color('a'),
        image('p', { writes: [write('a')] }),
        pass.present('s', { from: 'a', writes: [write('a')] }),
      ],
    ],
    [
      'usage',
      [words('w'), pass.host('h', { operation: 'h', writes: [write('w')], samplers: { x: {} } })],
    ],
    [
      'usage',
      [
        color('a'),
        color('b'),
        image('p', { writes: [write('a')] }),
        pass.copy('c', {
          ...{ from: 'a', to: 'b', reads: [read('a')], writes: [write('b')] },
          uniforms: { x: f32(1) },
        }),
      ],
    ],
    ['indices', [color('a'), draw('p', { writes: [write('a')], draw: { kind: 'indexed', count: 3 } })]],
    [
      'unknownField',
      [
        color('a'),
        words('v'),
        draw('p', {
          writes: [write('a')],
          vertices: [{ buffer: 'v', attributes: [{ location: 0, field: 'x' }] }],
        }),
      ],
    ],
    [
      'storageFormat',
      [
        color('a', {}, 'r8unorm'),
        pass.compute('p', { program: '', writes: [write('a')], workgroups: [1, 1, 1] }),
      ],
    ],
    [
      'layer',
      [
        color('a', { shape: '2d-array', size: extent.fixed(4, 4, 2) }),
        color('b', { shape: '2d-array', size: extent.fixed(4, 4, 2) }),
        image('p', { writes: [write('a', { layer: 0 }), write('b', { layer: 1 })] }),
      ],
    ],
  ]
  for (const [code, parts] of cases) {
    const issue = failing(code, parts)
    assert(issue.path.length > 0, code)
    assert(issue.message!.length > 20, code)
  }
})

test('Targets of one pass must have one size at every resolution', () => {
  const issue = failing('targetSize', [
    color('a'),
    color('b', { size: extent.output() }),
    draw('p', { writes: [write('a'), write('b')] }),
  ])
  assert.deepEqual(issue.context.resources, ['a', 'b'])
  failing('targetSize', [
    color('a'),
    color('b', { size: extent.render(1, 2) }),
    image('w', { writes: [write('a')] }),
    pass.copy('c', { from: 'a', to: 'b' }),
  ])
  // Mip 1 of a texture rounds down, and half of its size rounds up.
  failing('targetSize', [
    color('a', { mips: 2 }),
    color('b', { size: extent.render(1, 2) }),
    draw('p', { writes: [write('a', { mip: 1 }), write('b')] }),
  ])
})

test('A copy moves equal content and can name a stage of both sides', () => {
  const made = plan([
    color('scene', { stages: ['a', 'b'] }),
    color('before'),
    image('first', { writes: [write('scene', { stage: 'a' })] }),
    pass.copy('keep', { from: 'scene', to: 'before', reads: [read('scene', { stage: 'a' })] }),
    draw('water', { reads: [read('before')], writes: [write('scene', { stage: 'b', mode: 'modify' })] }),
    show('scene'),
  ])
  assert.deepEqual(order(made), ['first', 'keep', 'water', 'show'])
  failing('copy', [
    color('a'),
    color('b', {}, 'rgba8unorm'),
    image('w', { writes: [write('a')] }),
    pass.copy('c', { from: 'a', to: 'b' }),
  ])
  failing('copy', [
    color('a'),
    words('b'),
    image('w', { writes: [write('a')] }),
    pass.copy('c', { from: 'a', to: 'b' }),
  ])
})

test('Bindings are counted against the limits, with a note when only modules exceed them', () => {
  const many = Array.from({ length: 17 }, (_, i) => `t${i}`)
  const made = many.map((id) => image(`make.${id}`, { writes: [write(id)] }))
  const textures = [...many.map((id) => color(id)), color('out'), show('out')]
  const issue = failing('limit', [
    ...textures,
    ...made,
    image('sum', { reads: many.map((id) => read(id)), writes: [write('out')] }),
  ])
  assert.deepEqual(
    [issue.context.limit, issue.context.used, issue.context.allowed],
    ['sampledTextures', 17, 16],
  )
  const lookup = module('lookup', { description: '', code: '', reads: many.map((id) => read(id)) })
  const noted = plan([
    ...textures,
    ...made,
    lookup,
    image('sum', { uses: ['lookup'], writes: [write('out')] }),
  ])
  assert.match(noted.notes.join(), /sum and its modules declare 17 sampledTextures/)
  // Without storage buffers a buffer occupies a texture unit.
  const buffers = Array.from({ length: 9 }, (_, i) => `b${i}`)
  const parts = [
    ...textures.slice(0, 8),
    ...made.slice(0, 8),
    color('out'),
    show('out'),
    ...buffers.map((id) => words(id)),
    ...buffers.map((id) => pass.host(`fill.${id}`, { operation: 'fill', writes: [write(id)] })),
    image('sum', {
      reads: [...many.slice(0, 8), ...buffers].map((id) => read(id)),
      writes: [write('out')],
    }),
  ]
  assert.equal(failing('limit', parts).context.limit, 'storageBuffers')
  assert.equal(failing('limit', parts, webgl).context.used, 17)
  assert.equal(sampler().filter, undefined)
})

test('Indirect draws without device support need records from the host', () => {
  const parts = (maker: FeaturePart): FeaturePart[] => [
    words('records'),
    color('out'),
    maker,
    draw('p', { writes: [write('out')], draw: { kind: 'indirect', args: 'records', count: 1 } }),
    show('out'),
  ]
  const host = pass.host('fill', { operation: 'fill', writes: [write('records')] })
  const gpu = pass.compute('fill', { program: '', writes: [write('records')], workgroups: [1, 1, 1] })
  const made = plan(parts(host), webgl)
  assert.deepEqual((resource(made, 'records').resource as Buffer).usage, ['indirect'])
  assert.equal(plan(parts(gpu)).passes.length, 3)
  const partial = { ...withSupport(webgpu), supports: ['compute', 'storageWrite'] as const }
  failing('indirect', parts(gpu), partial)
})

test('Copies cover history, blending and work in progress', () => {
  const sky = (lifetimeOf: Parameters<typeof color>[1], options: object, blend?: true) => {
    const made = plan([
      color('sky', { size: extent.fixed(64, 64), ...lifetimeOf }),
      color('out'),
      cycle('slow', { update: update.frequency(8), ...options }),
      image('sky.make', { cycle: 'slow', writes: [write('sky')] }),
      image('use', { reads: [read('sky', { blend })], writes: [write('out')] }),
      show('out'),
    ])
    return [resource(made, 'sky').copies, resource(made, 'sky').slot]
  }
  assert.deepEqual(sky({}, {}), [1, null])
  assert.deepEqual(sky({}, { parts: 8 }), [2, null])
  assert.deepEqual(sky({}, { interpolate: true }, true), [2, null])
  assert.deepEqual(sky({}, { interpolate: true }), [1, null])
  assert.deepEqual(sky({}, { parts: 8, interpolate: true }, true), [3, null])
  assert.deepEqual(sky({ lifetime: lifetime.history(2) }, { parts: 8, interpolate: true }, true), [
    4,
    null,
  ])
  assert.deepEqual(sky({ lifetime: lifetime.persistent() }, {}), [1, null])
})

test('Cycles reject what would show unfinished work', () => {
  const slow = cycle('slow', { update: update.onChange('x'), parts: 4 })
  failing('mixedCycles', [
    color('a', { stages: ['x', 'y'] }),
    slow,
    image('one', { cycle: 'slow', writes: [write('a', { stage: 'x' })] }),
    draw('two', { writes: [write('a', { stage: 'y', mode: 'modify' })] }),
  ])
  failing('cycleTarget', [
    color('a', { lifetime: lifetime.external() }),
    slow,
    image('one', { cycle: 'slow', writes: [write('a')] }),
  ])
  // An outside pass between two passes of a split cycle would see one half of it.
  failing('cycle', [
    color('a'),
    color('b'),
    color('c'),
    slow,
    image('one', { cycle: 'slow', writes: [write('a')] }),
    image('between', { reads: [read('a')], writes: [write('b')] }),
    image('two', { cycle: 'slow', reads: [read('b')], writes: [write('c')] }),
    show('c'),
  ])
  const layers = plan([
    color(
      'map',
      { lifetime: lifetime.persistent(), shape: '2d-array', size: extent.fixed(64, 64, 2) },
      'depth32float',
    ),
    color('out'),
    cycle('far', { update: update.frequency(10) }),
    draw('near.draw', { depth: { resource: 'map', layer: 0, clear: 0 } }),
    draw('far.draw', { cycle: 'far', depth: { resource: 'map', layer: 1, clear: 0 } }),
    image('light', { reads: [read('map')], writes: [write('out')] }),
    show('out'),
  ])
  assert.equal(resource(layers, 'map').copies, 1)
  const note = plan([
    color('live'),
    color('slowly'),
    slow,
    image('fast', { writes: [write('live')] }),
    image('part', { cycle: 'slow', reads: [read('live')], writes: [write('slowly')] }),
    show('slowly'),
  ]).notes
  assert.match(note.join(), /slow reads live, which fast makes again/)
})

test('Levers have to control something that can change while running', () => {
  const base = [
    color('a'),
    color('b'),
    image('p', { writes: [write('a'), write('b')], uniforms: { steps: f32(1) } }),
    show('a'),
  ]
  const make = (controls: Parameters<typeof lever>[1]['controls'], levels = [0.5, 1]) =>
    lever('knob', { description: '', controls, levels })
  assert.equal(plan([...base, make({ kind: 'uniform', pass: 'p', name: 'steps' })]).levers.length, 1)
  assert.equal(plan([...base, make({ kind: 'scale', resources: ['a', 'b'] })]).levers.length, 1)
  failing('lever', [...base, make({ kind: 'scale', resources: ['a'] })])
  failing('lever', [...base, make({ kind: 'uniform', pass: 'p', name: 'stepz' })])
  failing('lever', [...base, make({ kind: 'uniform', pass: 'q', name: 'steps' })])
  failing('lever', [...base, make({ kind: 'rate', cycle: 'none' })])
  failing('lever', [...base, make({ kind: 'scale', resources: ['a', 'b'] }, [1, 2])])
})

test('Features may repeat a declaration but not contradict it', () => {
  const part = (id: string, ...parts: FeaturePart[]) =>
    feature(id, { category: 'test', description: '' }, parts)
  const one = part(
    'one',
    color('scene', { description: 'mine' }),
    image('a', { writes: [write('scene')] }),
    show('scene'),
  )
  assert.equal(compilePlan(define('d', one, part('two', color('scene'))), webgpu).resources.length, 1)
  const issue = fault(
    () => compilePlan(define('d', one, part('two', color('scene', {}, 'rgba8unorm'))), webgpu),
    'duplicate',
  )
  assert.deepEqual(issue.context.features, ['one', 'two'])
  fault(
    () =>
      compilePlan(
        define('d', one, part('two', color('x'), image('a', { writes: [write('x')] }))),
        webgpu,
      ),
    'duplicate',
  )
})

test('Equal documents and capabilities return the plan that exists already', () => {
  const document = () => documentOf(color('a'), image('p', { writes: [write('a')] }), show('a'))
  const first = compilePlan(document(), webgpu)
  assert.equal(compilePlan(document(), webgpu), first)
  assert.equal(compilePlan(document(), { ...webgpu }), first)
  assert.notEqual(compilePlan(document(), webgl), first)
  assert.notEqual(compilePlan(document(), webgl).hash, first.hash)
  assert.deepEqual(JSON.parse(JSON.stringify(first)), first)
  assert(Object.isFrozen(first.passes[0].writes))
  const text = serializeDocument(document())
  assert.equal(compilePlan(JSON.parse(text) as Document, webgpu), first)
})

test('The Result form carries the fault as data', () => {
  const result = compilePlanResult(documentOf(show('nothing')), webgpu)
  assert(!result.ok)
  assert.equal(result.error.code, 'render.unknownResource')
  assert.deepEqual(result.error.context.pass, 'show')
  assert(compilePlanResult(documentOf(), webgpu).ok)
  assert.equal(compilePlanResult(documentOf(), { backend: 'x' } as Capabilities).ok, false)
})

test('A count from the host is planned without knowing its value', () => {
  const made = plan([
    words('list', { count: input('list.length'), lifetime: lifetime.external('world') }),
    color('out'),
    draw('p', {
      reads: [read('list')],
      writes: [write('out')],
      draw: { kind: 'vertices', count: 3, instances: input('list.length') },
    }),
    show('out'),
  ])
  assert.deepEqual(made.passes[0].reads[0].from, { resource: 'list', version: 0 })
})

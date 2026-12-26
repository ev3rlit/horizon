import assert from 'node:assert/strict'
import test from 'node:test'
import {
  compilePlan,
  cycle,
  define,
  diffPlans,
  explainPlan,
  explainPlanResult,
  extend,
  extent,
  feature,
  implementation,
  input,
  inspectPlan,
  lever,
  lifetime,
  module,
  override,
  slot,
  update,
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
  words,
  write,
} from './graph-fixtures'

const fog = feature(
  'volume.fog',
  { category: 'volume', description: 'Fog' },
  color('fog', { size: extent.render(1, 2), meaning: 'Radiance and transmittance' }),
  implementation(
    'compute',
    {},
    pass.compute('fog.make', {
      program: '',
      writes: [write('fog')],
      workgroups: { cover: 'fog', size: [8, 8, 1] },
    }),
  ),
  implementation('draw', {}, image('fog.make', { writes: [write('fog')] })),
)
const base = feature(
  'base',
  { category: 'test', description: 'The rest' },
  color('scene', { stages: ['solid', 'fog'] }),
  color('memory', { lifetime: lifetime.history(1), size: extent.fixed(16, 16), mips: 3 }, 'r8unorm'),
  color('unused', { size: extent.fixed(4, 4) }),
  words('points', { count: input('points.count'), lifetime: lifetime.external('world') }),
  slot('wind', { description: 'Wind', signature: 'fn wind() -> f32', fallback: 'return 0.0;' }),
  cycle('slow', { update: update.frequency(5), parts: 4 }),
  image('remember', {
    cycle: 'slow',
    reads: [read('memory', { as: 'before', previous: 1 })],
    writes: [write('memory')],
  }),
  draw('solid', {
    uses: ['wind'],
    reads: [read('points'), read('memory')],
    writes: [write('scene', { stage: 'solid' })],
  }),
  draw('apply', {
    reads: [read('fog')],
    writes: [write('scene', { stage: 'fog', mode: 'modify', blend: 'premultiplied' })],
  }),
  image('waste', { writes: [write('unused')] }),
  show('scene'),
  lever('slow.rate', {
    description: '',
    controls: { kind: 'rate', cycle: 'slow' },
    levels: [1, 5],
  }),
)
const plan = compilePlan(define('d', base, fog), webgpu)

test('A report describes the graph, the passes and every resource', () => {
  const report = inspectPlan(plan)
  assert.deepEqual(
    report.passes.map((item) => [item.id, item.method, item.after]),
    [
      ['remember', 'fragment', []],
      ['solid', 'raster', ['remember']],
      ['fog.make', 'compute', []],
      ['apply', 'raster', ['solid', 'fog.make']],
      ['show', 'present', ['solid', 'apply']],
    ],
  )
  assert.deepEqual(report.graph.edges[0], { from: 'remember', to: 'solid', resources: ['memory'] })
  const resource = (id: string) => report.resources.find((item) => item.id === id)!
  assert.deepEqual(resource('fog'), {
    id: 'fog',
    type: 'texture2d',
    feature: 'volume.fog',
    format: 'rgba16float',
    width: 960,
    height: 540,
    depth: 1,
    mips: 1,
    lifetime: 'transient',
    meaning: 'Radiance and transmittance',
    copies: 1,
    estimatedBytes: 960 * 540 * 8,
    producer: 'fog.make',
    producers: ['fog.make'],
    consumers: ['apply'],
    sharedWith: [],
  })
  // Three mips, times the visible result, the one before it and the one in the making.
  assert.equal(resource('memory').estimatedBytes, (256 + 64 + 16) * 3)
  assert.deepEqual([resource('points').count, resource('points').estimatedBytes], [null, null])
  assert.deepEqual(report.memory.unknown, ['points'])
  assert.equal(
    report.memory.estimatedBytes,
    report.resources.reduce((sum, item) => sum + (item.estimatedBytes ?? 0), 0),
  )
  assert.deepEqual(report.culled, [{ pass: 'waste', feature: 'base', reason: 'unused' }])
  assert.deepEqual(
    report.cycles.map((item) => [item.id, item.split, item.passes]),
    [['slow', 4, ['remember']]],
  )
  assert.equal(report.levers.length, 1)
  assert.equal(report.capabilities.selected[1].implementation, 'compute')
})

test('A report follows the size of the view and the inputs of the host', () => {
  const report = inspectPlan(plan, {
    sizes: { render: [100, 50], output: [200, 100] },
    inputs: { 'points.count': 10 },
  })
  assert.equal(report.resources.find((item) => item.id === 'scene')!.estimatedBytes, 100 * 50 * 8)
  assert.equal(report.resources.find((item) => item.id === 'points')!.estimatedBytes, 40)
  assert.deepEqual(report.memory.unknown, [])
})

test('Shared storage counts once', () => {
  const chain = compilePlan(
    documentOf(
      ...['a', 'b', 'c'].map((id) => color(id, { size: extent.fixed(8, 8) })),
      color('out', { size: extent.fixed(8, 8), lifetime: lifetime.frame() }),
      image('p1', { writes: [write('a')] }),
      image('p2', { reads: [read('a')], writes: [write('b')] }),
      image('p3', { reads: [read('b')], writes: [write('c')] }),
      image('p4', { reads: [read('c')], writes: [write('out')] }),
      show('out'),
    ),
    webgpu,
  )
  const { memory, resources } = inspectPlan(chain)
  assert.deepEqual(resources.find((item) => item.id === 'a')!.sharedWith, ['c'])
  assert.deepEqual([memory.estimatedBytes, memory.withoutSharing], [3 * 512, 4 * 512])
})

test('Reports are plain data and the same every time', () => {
  const report = inspectPlan(plan)
  assert.deepEqual(JSON.parse(JSON.stringify(report)), report)
  const again = compilePlan(JSON.parse(JSON.stringify(define('d', base, fog))), webgpu)
  assert.equal(JSON.stringify(inspectPlan(again)), JSON.stringify(report))
})

test('Explanations follow a pass to what is shown', () => {
  const because = (id: string, of = plan) => explainPlan(of, id)[0].because
  assert.deepEqual(because('fog.make').slice(0, 2), ['apply uses fog', 'show uses scene'])
  assert.match(because('waste')[0], /nothing that is shown, read back or kept depends/)
  assert.match(because('fog')[1], /fog\.make make it/)
  assert.match(because('unused')[0], /no pass that runs uses it/)
  assert.match(because('memory').join(), /3 copies/)
  assert.deepEqual(because('wind'), [
    'Wind',
    'Nothing fills it, so its fallback is used',
    'solid can call it',
  ])
  const elsewhere = compilePlan(define('d', base, fog), webgl)
  assert.match(because('volume.fog', elsewhere).join(), /compute was rejected: the device lacks compute/)
  const issue = fault(() => explainPlan(plan, 'fog.mak'), 'unknownPart')
  assert.deepEqual((issue.context.similar as string[])[0], 'fog.make')
  const result = explainPlanResult(plan, 'nothing')
  assert(!result.ok && result.error.code === 'render.unknownPart')
})

test('A pass left out for its capabilities says which one is missing', () => {
  const made = compilePlan(
    documentOf(
      color('a'),
      color('out'),
      pass.compute('needy', {
        program: '',
        needs: ['subgroups'],
        writes: [write('a')],
        workgroups: [1, 1, 1],
      }),
      image('use', { reads: [read('a', { optional: true })], writes: [write('out')] }),
      show('out'),
    ),
    webgpu,
  )
  assert.match(explainPlan(made, 'needy')[0].because[0], /webgpu lacks subgroups/)
})

test('A slot that is filled names its module', () => {
  const gusts = module('gusts', { description: 'Gusts', code: '', fills: 'wind' })
  const made = compilePlan(define('d', extend(base, gusts), fog), webgpu)
  assert.match(explainPlan(made, 'wind')[0].because.join(), /gusts fills it/)
  assert.deepEqual(explainPlan(made, 'gusts')[0].because, [
    'Gusts',
    'It fills the slot wind',
    'solid can call it',
  ])
  assert.deepEqual(diffPlans(plan, made).modules.added, ['gusts'])
  assert.deepEqual(diffPlans(plan, made).passes.changed, [{ id: 'solid', fields: ['programs'] }])
})

test('Two plans are compared by what they run and not by how it is numbered', () => {
  assert.deepEqual(diffPlans(plan, plan), {
    equal: true,
    passes: { added: [], removed: [], changed: [] },
    resources: { added: [], removed: [], changed: [] },
    modules: { added: [], removed: [], changed: [] },
    selected: [],
    reordered: false,
  })
  const device = diffPlans(plan, compilePlan(define('d', base, fog), webgl))
  assert.deepEqual(device.selected, [{ feature: 'volume.fog', before: 'compute', after: 'draw' }])
  assert.deepEqual(
    device.passes.changed.map((item) => item.id),
    ['fog.make'],
  )
  const smaller = compilePlan(
    define('d', base, extend(fog, override(color('fog', { size: extent.render(1, 4) })))),
    webgpu,
  )
  assert.deepEqual(diffPlans(plan, smaller).resources.changed, [
    { id: 'fog', fields: ['meaning', 'size'] },
  ])
  assert.equal(diffPlans(plan, smaller).equal, false)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { capabilitiesSchema, valueTypeSchema } from '../src/ir/schema'
import {
  cycle,
  debugView,
  extent,
  f32,
  hashDocument,
  input,
  lever,
  lifetime,
  material,
  module,
  parseDocument,
  parseDocumentResult,
  parseFeature,
  render,
  renderingJsonSchema,
  serializeDocument,
  slot,
  uniformArray,
  update,
  wgsl,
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
  webgpu,
  words,
  write,
} from './graph-fixtures'

const everything = () =>
  render.define(
    'everything',
    render.feature(
      'demo.sky',
      { category: 'sky', description: 'Uses every kind of part', parameters: {} },
      color('sky.color', { size: extent.fixed(128, 64), lifetime: lifetime.history(2), mips: 'full' }),
      color('scene.color', { stages: ['sky', 'late'] }),
      words('sky.records', { usage: ['indirect'], count: input('sky.count') }),
      slot('sky.radiance', {
        description: 'Radiance from a direction',
        signature: 'fn sky_radiance(d: vec3f) -> vec3f',
        fallback: 'return vec3f(0.0);',
      }),
      module('sky.lookup', {
        description: 'Reads the sky',
        code: 'fn sky_radiance(d: vec3f) -> vec3f { return d; }',
        fills: 'sky.radiance',
        reads: [read('sky.color', { previous: 1 })],
      }),
      cycle('sky.update', { update: update.frequency(8), parts: 4, interpolate: true }),
      pass.host('sky.fill', { operation: 'sky.fill', writes: [write('sky.records')] }),
      image('sky.render', {
        cycle: 'sky.update',
        writes: [write('sky.color')],
        uniforms: {
          height: f32(8, 'km'),
          sun: { type: 'vec3f', value: input('sun.direction') },
          probes: uniformArray('vec4f', 2, [0, 0, 0, 0, 1, 1, 1, 1]),
        },
        samplers: { linear: { filter: 'linear' } },
      }),
      draw('sky.draw', {
        uses: ['sky.radiance'],
        writes: [write('scene.color', { stage: 'sky', clear: [0, 0, 0, 1] })],
        draw: { kind: 'indirect', args: 'sky.records', count: 1 },
      }),
      show('scene.color'),
      debugView('sky.view', { description: 'The sky', resource: 'sky.color', show: 'value.rgb' }),
      lever('sky.height', {
        description: 'Cheaper sky',
        controls: { kind: 'uniform', pass: 'sky.render', name: 'height' },
        levels: [4, 8],
      }),
    ),
    material('rock', {
      sets: ['opaque'],
      modules: [module('rock.surface', { description: 'Rock', code: '', fills: 'material.surface' })],
    }),
  )

test('A document survives JSON without a change of meaning, text or hash', () => {
  const document = everything()
  const back = parseDocument(serializeDocument(document))
  assert.deepEqual(back, JSON.parse(JSON.stringify(document)))
  assert.equal(serializeDocument(back), serializeDocument(document))
  assert.equal(hashDocument(back), hashDocument(document))
  assert.match(hashDocument(document), /^[0-9a-z]{22}$/)
})

test('The hash follows the meaning and not the provenance or the order of keys', () => {
  const document = everything()
  const { edits, ...bare } = document
  assert(edits?.length)
  assert.equal(hashDocument(bare), hashDocument(document))
  const reversed = JSON.parse(serializeDocument(document), (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).reverse())
      : value,
  )
  assert.equal(hashDocument(reversed), hashDocument(document))
  assert.notEqual(hashDocument(documentOf(color('a'))), hashDocument(documentOf(color('b'))))
})

test('Parsing names the path of an unknown field, a wrong type and a wrong member of a union', () => {
  const broken = JSON.parse(serializeDocument(everything()))
  const at = broken.features[0].implementations[0]
  at.passes[1].speed = 3
  const extra = fault(() => parseDocument(broken), 'schema')
  assert.deepEqual(extra.path, ['features', 0, 'implementations', 0, 'passes', 1])
  assert.match(extra.message!, /speed/)
  delete at.passes[1].speed
  at.resources[0].format = 'rgb8'
  assert.deepEqual(fault(() => parseDocument(broken), 'schema').path.slice(-2), [0, 'format'])
  at.resources[0].format = 'rgba8unorm'
  at.passes[1].uniforms.height.value = 'tall'
  assert.deepEqual(fault(() => parseDocument(broken), 'schema').path.slice(-3), [
    'uniforms',
    'height',
    'value',
  ])
})

test('The Result form returns the same fault that the other form throws', () => {
  const result = parseDocumentResult({ kind: 'rendering' })
  assert(!result.ok)
  assert.equal(result.error.code, 'render.schema')
  assert.equal(fault(() => parseDocument('{'), 'json').phase, 'validation')
  assert(parseDocumentResult(everything()).ok)
})

test('Constructors return frozen data without undefined fields', () => {
  const document = everything()
  const visit = (value: unknown) => {
    if (typeof value !== 'object' || value === null) return
    assert(Object.isFrozen(value))
    for (const item of Object.values(value)) {
      assert.notEqual(item, undefined)
      visit(item)
    }
  }
  visit(document)
  assert.deepEqual(read('scene.depth'), { resource: 'scene.depth', as: 'sceneDepth' })
})

test('Shader text loses its indentation and keeps that of what is inserted', () => {
  const inner = wgsl`
    let a = 1;
    let b = 2;
  `
  assert.equal(
    wgsl`
      fn f() -> f32 {
        ${inner.trimEnd()}
        return ${0.5};
      }
    `,
    'fn f() -> f32 {\n  let a = 1;\n  let b = 2;\n  return 0.5;\n}\n',
  )
  assert.equal(fault(() => wgsl`${NaN}`, 'wgsl').context.value, 'NaN')
})

test('WGSL continuations use the current line, including indentation introduced by a fragment', () => {
  const fragment = 'a\n  b'
  assert.equal(wgsl`\tfoo ${fragment}${2}${'c\nd'}\nend`, '\tfoo a\n\t  b2c\n\t  d\nend')
  assert.equal(wgsl`${'a\nb'}\n  ${'c\n\nd'}`, 'a\nb\n  c\n\n  d')
})

test('The schema accepts exactly the array types a uniform can have', () => {
  for (const type of ['array<vec4f,4>', 'array<mat4x4f,1>', 'mat3x3f'])
    assert(valueTypeSchema.safeParse(type).success, type)
  for (const type of ['array<vec4f,0>', 'array<vec4f,1.5>', 'array<f32,4>', 'vec5f'])
    assert(!valueTypeSchema.safeParse(type).success, type)
  assert(capabilitiesSchema.safeParse(webgpu).success)
})

test('The JSON Schema describes documents, features and materials', () => {
  const schema = renderingJsonSchema() as { properties: Record<string, unknown>; required: string[] }
  assert.deepEqual(schema.required, ['kind', 'version', 'id', 'features', 'materials'])
  assert('implementations' in (renderingJsonSchema('feature') as typeof schema).properties)
  assert('surface' in (renderingJsonSchema('material') as typeof schema).properties)
  assert.doesNotThrow(() => JSON.stringify(schema))
})

test('A feature can be exchanged without a document', () => {
  const [feature] = everything().features
  assert.deepEqual(parseFeature(JSON.stringify(feature)), JSON.parse(JSON.stringify(feature)))
  fault(() => parseFeature({ ...feature, version: 0 }), 'schema')
})

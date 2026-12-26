import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { z } from 'zod'
import { stringify } from 'yaml'
import { defineCall, library } from '../src/engine'
import {
  checkBindings,
  checkRenderConnection,
  checkRenderValue,
  compileSource,
  createSourceEditor,
  define,
  expandSource,
  feature,
  implementation,
  input,
  vec2f,
  parseSource,
  sourceFeature,
  type RenderPorts,
} from '../src/index'
import { bloom } from '../src/features'
import { color, image, show, webgl, webgpu, write } from './graph-fixtures'

const tiny = () =>
  feature(
    'scene',
    { category: 'test', description: 'Surface' },
    color('out'),
    image('make', { writes: [write('out')] }),
    show('out'),
  )
const calls = library({
  'post.bloom@1': sourceFeature(bloom),
  'scene@1': defineCall(z.strictObject({}), tiny),
  'custom@1': defineCall(z.strictObject({}), tiny),
})
const source = (...compose: unknown[]) => ({
  kind: 'rendering.source',
  version: 1,
  id: 'yard',
  program: { version: 1, compose },
  bindings: [],
})
const bloomCall = (intensity: number, levels: number) => calls.use('post.bloom@1', { intensity, levels })

test('A freshly imported library replays independent TS, JSON and YAML edits on both device plans', () => {
  const cwd = fileURLToPath(new URL('../../../', import.meta.url))
  const saved = source({ use: 'example.yardBase@1', options: {} }, bloomCall(0.02, 7))
  const variants = [
    [0.02, 7],
    [0.8, 7],
    [0.02, 5],
    [0.8, 5],
  ].map(([intensity, levels]) => source(saved.program.compose[0], bloomCall(intensity, levels)))
  const fixture = {
    json: JSON.stringify(variants),
    yaml: stringify(variants, { aliasDuplicateObjects: false }),
  }
  const script = `
    import assert from 'node:assert/strict'
    import {readFileSync} from 'node:fs'
    import {z} from 'zod'
    import {library,defineFeature} from './packages/engine/src/composition/index.ts'
    import {declarationReader} from './packages/engine/src/authoring.ts'
    import {render,sourceFeature,compileSource} from './packages/rendering/src/index.ts'
    import {bloom} from './packages/rendering/src/features/index.ts'
    import {createRecordingDevice} from './packages/rendering/src/device/recording.ts'
    import {document} from './examples/rendering/physical/document.ts'
    const base=render.define('yardBase',document,render.remove('bloom'))
    const lib=library({
      'example.yardBase@1':defineFeature(z.strictObject({}),()=>base),
      'post.bloom@1':sourceFeature(bloom)
    })
    const {json,yaml}=JSON.parse(readFileSync(0,'utf8'))
    const read=declarationReader(x=>x)
    for(const data of [read.json(json),read.yaml(yaml)]) {
      for(const input of data) {
        const {intensity,levels}=input.program.compose[1].options
        const direct=render.define('yard',base,bloom({intensity,levels}))
        for(const compute of [false,true]) {
          const caps=createRecordingDevice({compute}).capabilities
          const result=compileSource(input,lib,caps)
          assert.ok(result.ok, JSON.stringify(result.error))
          const {plan,document}=result.value
          assert.deepEqual(document,direct)
          assert.equal(plan,render.compile(direct,caps))
          const apply=plan.passes.find(s=>s.pass.id==='bloom.apply').pass
          assert.equal(apply.uniforms.bloom_intensity.value,intensity)
          assert.deepEqual(plan.levers.find(x=>x.id==='bloom.intensity').levels,[0,intensity])
          assert.equal(plan.resources.find(x=>x.resource.id==='bloom.down').resource.mips, levels)
          assert.equal(plan.passes.filter(x=>/^bloom\\.down\\d+$/.test(x.pass.id)).length,levels)
        }
      }
    }
    process.stdout.write("OK")
  `
  const answer = execFileSync(
    process.execPath,
    ['--import', 'tsx', '--input-type=module', '-e', script],
    {
      input: JSON.stringify(fixture),
      cwd,
      encoding: 'utf8',
      env: { ...process.env, TSX_TSCONFIG_PATH: 'examples/rendering/tsconfig.json' },
    },
  )
  assert.equal(answer, 'OK')
})

test('Source options keep bounds, unknown keys, versions and expanded data out of dispatch', () => {
  const input = source(bloomCall(0.8, 5))
  for (const wrong of [
    { ...input, version: 2 },
    { ...input, document: define('yard', bloom()) },
    source({ use: 'missing@1', options: {} }),
    source(bloomCall(2, 5)),
    source(bloomCall(0.5, 3.5)),
    source({ use: 'post.bloom@1', options: { bad: true } }),
  ]) {
    const checked = expandSource(wrong, calls)
    assert.equal(checked.ok, false)
    assert.ok(checked.error.path.length)
  }
  const result = expandSource(input, calls)
  assert.ok(result.ok)
  assert.deepEqual(result.value.origins, [
    { id: 'bloom', use: 'post.bloom@1', path: ['program', 'compose', 0, 'options'] },
  ])
  assert.throws(() => parseSource(define('yard', bloom())))
  assert.equal(calls.search('intensity')[0].use, 'post.bloom@1')
})

test('Equal expanded plans retain request-local origins and the newest successful edit', async () => {
  const a = compileSource(source(calls.use('scene@1', {})), calls, webgpu)
  const b = compileSource(source(calls.use('custom@1', {})), calls, webgpu)
  assert.ok(a.ok && b.ok)
  assert.equal(a.value.plan, b.value.plan)
  assert.notEqual(a.value.origins[0].use, b.value.origins[0].use)
  const pending = Array.from({ length: 3 }, () => Promise.withResolvers<number>())
  const released: number[] = []
  let n = 0
  const editor = createSourceEditor(
    () => pending[n++].promise,
    (item) => released.push(item),
  )
  const first = editor.update(a.value)
  const second = editor.update(b.value)
  pending[1].resolve(2)
  assert.ok((await second).ok)
  pending[0].resolve(1)
  assert.equal((await first).ok, false)
  const third = editor.update(a.value)
  pending[2].reject(Error('prepare'))
  assert.equal((await third).ok, false)
  assert.equal(editor.read()?.compiled, b.value)
  editor.dispose()
  editor.dispose()
  assert.deepEqual(released, [1, 2])
})

const temperature = (direction: 'input' | 'output', unit: 'K' | 'degC') => ({
  id: direction === 'output' ? 'weather.heat' : 'scene.heat',
  quantity: 'air.temperature',
  components: ['temperature'],
  port: {
    direction,
    range: unit === 'K' ? { unit, min: 250, max: 310 } : { unit, min: -40, max: 50 },
    space: 'scalar',
    clock: {
      kind: 'cadence' as const,
      id: 'weather',
      trigger: { kind: 'frequency' as const, count: 4, window: 1 },
    },
  },
  domain: { space: { id: 'valley', unit: 'm' }, axes: ['x', 'z'] },
})
test('A registered binding is checked on cache hits and diagnoses both ends', () => {
  const hot = temperature('output', 'K'),
    target = temperature('input', 'degC'),
    sourcePort = temperature('output', 'degC')
  const data = {
    ...source(calls.use('scene@1', {})),
    bindings: [{ source: hot.id, target: target.id, kind: 'input', sample: 'hold' }],
  }
  const ports: RenderPorts = { outputs: { [hot.id]: sourcePort }, inputs: { [target.id]: target } }
  assert.ok(compileSource(data, calls, webgpu, ports).ok)
  const bad = compileSource(data, calls, webgpu, { ...ports, outputs: { [hot.id]: hot } })
  assert.equal(bad.ok, false)
  assert.equal(bad.error.code, 'unit.mismatch')
  assert.deepEqual(bad.error.path, ['bindings', 0, 'target'])
  assert.equal(bad.error.context.source, hot.id)
  assert.equal(bad.error.context.target, target.id)
  assert.ok(bad.error.cause)
  assert.equal(
    compileSource({ ...data, bindings: [...data.bindings, ...data.bindings] }, calls, webgpu, ports).ok,
    false,
  )
  assert.equal(compileSource(data, calls, webgpu).ok, false)
  for (const wrong of [
    { ...target, quantity: 'surface.temperature' },
    { ...target, components: ['x', 'y'] },
    { ...target, domain: { ...target.domain, axes: ['z', 'x'] } },
    { ...target, port: { ...target.port, space: 'other' } },
    { ...target, port: { ...target.port, clock: { ...target.port.clock, id: 'other' } } },
    { ...target, port: { ...target.port, range: { unit: 'degC', min: 0, max: 30 } } },
  ])
    assert.equal(checkRenderConnection(sourcePort, wrong).ok, false)
  for (const out of [NaN, Infinity, 51, [2, 3]])
    assert.equal(checkRenderValue(sourcePort, out).ok, false)
  assert.ok(checkRenderValue(sourcePort, 6.85).ok)
})

test('A malformed registered port points to the correct endpoint and contract field', () => {
  const output = temperature('output', 'degC')
  const input = temperature('input', 'degC')
  const binding = { source: output.id, target: input.id, kind: 'input', sample: 'hold' } as const
  for (const side of ['source', 'target'] as const) {
    const result = checkBindings([binding], {
      outputs: { [output.id]: side === 'source' ? { ...output, components: [] } : output },
      inputs: { [input.id]: side === 'target' ? { ...input, components: [] } : input },
    })
    assert.equal(result.ok, false)
    assert.equal(result.error.code, 'schema.invalid')
    assert.deepEqual(result.error.path, ['bindings', 0, side])
    assert.deepEqual(result.error.cause?.path, [side, 'components'])
  }
})

test('An incomplete host registry returns a rejection for the missing endpoint', () => {
  const output = temperature('output', 'degC')
  const input = temperature('input', 'degC')
  const binding = { source: output.id, target: input.id, kind: 'input', sample: 'hold' } as const
  for (const [side, ports] of [
    ['source', { inputs: { [input.id]: input } }],
    ['target', { outputs: { [output.id]: output } }],
  ] as const) {
    // @ts-expect-error A host written in JavaScript can omit a port table.
    const result = checkBindings([binding], ports)
    assert.equal(result.ok, false)
    assert.equal(result.error.code, 'render.missingInput')
    assert.deepEqual(result.error.path, ['bindings', 0, side])
  }
})

test('Structured channel semantics are order-independent and apply to rejected alternatives', () => {
  const resource = (quantity: string, meaning = 'rgb') =>
    color('layer', { meaning, channels: [{ quantity, space: 'world', encoding: 'linear' }] })
  const desc = { category: 'test', description: '' }
  const a = feature('first', desc, resource('temperature'))
  const b = feature('second', desc, resource('wind'))
  const c = feature('third', desc, resource('temperature', 'other'))
  const build = (...features: (typeof a)[]) => {
    const lib = library({ 'layer@1': defineCall(z.strictObject({}), () => features) })
    return expandSource(source(lib.use('layer@1', {})), lib)
  }
  assert.ok(build(a, c).ok)
  for (const result of [build(a, b), build(b, a)]) {
    assert.equal(result.ok, false)
    assert.equal(result.error.code, 'render.resourceContract')
    assert.ok(result.error.context.previous)
  }
  const lib = library({
    'paths@1': defineCall(z.strictObject({}), () =>
      feature(
        'paths',
        desc,
        implementation('fast', { needs: ['compute'] }, resource('temperature')),
        implementation('slow', {}, color('unrelated')),
      ),
    ),
  })
  for (const caps of [webgl, webgpu]) {
    const result = compileSource(source(lib.use('paths@1', {})), lib, caps)
    assert.equal(result.ok, false)
    assert.equal(result.error.code, 'render.implementationContract')
  }
})

test('The selected uniform retains its shape on a plan cache hit', () => {
  const lib = library({
    'scene@1': defineCall(z.strictObject({}), () =>
      feature(
        'scene',
        { description: '', category: 'test' },
        color('out'),
        image('make', { writes: [write('out')], uniforms: { heat: vec2f(input('scene.heat')) } }),
        show('out'),
      ),
    ),
  })
  const unbound = source(lib.use('scene@1', {}))
  const ports = {
    inputs: { 'scene.heat': temperature('input', 'degC') },
    outputs: { 'weather.heat': temperature('output', 'degC') },
  }
  assert.ok(compileSource(unbound, lib, webgpu).ok)
  assert.equal(compileSource(unbound, lib, webgpu, { ...ports, required: ['scene.heat'] }).ok, false)
  const bad = compileSource(
    {
      ...unbound,
      bindings: [{ kind: 'input', source: 'weather.heat', target: 'scene.heat', sample: 'hold' }],
    },
    lib,
    webgpu,
    ports,
  )
  assert.equal(bad.ok, false)
  assert.equal(bad.error.code, 'render.width')
  assert.deepEqual(bad.error.path, ['bindings', 0, 'target'])
  assert.deepEqual(bad.error.context.origin, ['program', 'compose', 0, 'options'])
})

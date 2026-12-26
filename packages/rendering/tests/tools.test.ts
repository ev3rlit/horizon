import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { stringify } from 'yaml'
import { serializeDocument } from '../src/index'
import { runOperation } from '../tools/render'
import { basic } from './host-kit'

const tool = fileURLToPath(new URL('../tools/render.ts', import.meta.url))
const scene = fileURLToPath(new URL('./gpu/foundation.scene.ts', import.meta.url))
const offline = { scene, backend: 'offline', frames: 2 }
const codeAt = async (name: 'inspect' | 'explain' | 'capture', input: unknown) => {
  const result = await runOperation(name, input)
  assert.ok(!result.ok)
  return [result.error.code, result.error.path]
}

test('Every topic can be asked for and is part of the whole answer', async () => {
  const whole = await runOperation('inspect', offline)
  assert.ok(whole.ok)
  const topics = ['graph', 'passes', 'resources', 'capabilities', 'timings', 'memory']
  assert.deepEqual(Object.keys(whole.value as object), topics)
  const graph = await runOperation('inspect', { ...offline, topic: 'graph' })
  assert.deepEqual(graph.ok && graph.value, (whole.value as { graph: unknown }).graph)
})

test('Mistakes come back as faults with a path', async () => {
  assert.deepEqual(await codeAt('inspect', {}), ['render.toolInput', ['scene']])
  assert.deepEqual(await codeAt('inspect', { ...offline, topic: 'x' }), ['render.toolInput', ['topic']])
  assert.deepEqual(await codeAt('inspect', { ...offline, scene: '/none.ts' }), [
    'render.sceneFile',
    ['scene'],
  ])
  assert.deepEqual(await codeAt('inspect', { ...offline, scene: tool }), ['render.sceneFile', ['scene']])
  assert.deepEqual(await codeAt('capture', { ...offline, id: 'frame' }), [
    'render.noPixels',
    ['backend'],
  ])
  assert.equal((await codeAt('explain', { ...offline, id: 'nobody' }))[0], 'render.unknownPart')
})

test('A mistake in the declarations of a scene keeps its code and its path', async () => {
  const folder = mkdtempSync(join(import.meta.dirname, 'tmp-'))
  try {
    const file = join(folder, 'broken.scene.ts')
    writeFileSync(
      file,
      "import { render } from '../../src/index'\nexport default { document: render.define('broken', render.remove('nobody')) }\n",
    )
    assert.deepEqual(await codeAt('inspect', { ...offline, scene: file }), [
      'render.unknownPart',
      ['broken', 'nobody'],
    ])
  } finally {
    rmSync(folder, { recursive: true })
  }
})

test('The example feature takes the place of another one', async () => {
  const example = fileURLToPath(new URL('./gpu/example.scene.ts', import.meta.url))
  const result = await runOperation('inspect', { ...offline, scene: example, topic: 'graph' })
  assert.ok(result.ok, JSON.stringify(result))
  const { edges } = result.value as { edges: { from: string; to: string }[] }
  const from = (id: string) => edges.filter((edge) => edge.from === id).map((edge) => edge.to)
  assert.deepEqual(from('groundFog.march'), ['groundFog.apply'])
  assert.ok(from('groundFog.apply').includes('resolve.bilinear'))
  assert.ok(!edges.some((edge) => /haze/.test(edge.from)))
})

test('A document in a JSON file is planned without a world', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'rendering-'))
  try {
    const file = join(folder, 'document.json')
    writeFileSync(file, serializeDocument(basic))
    const result = await runOperation('explain', { ...offline, scene: file, id: 'scene.color' })
    assert.ok(result.ok, JSON.stringify(result))
  } finally {
    rmSync(folder, { recursive: true })
  }
})

function authored(folder: string) {
  const library = join(folder, 'calls.ts')
  const scene = join(folder, 'sky.yaml')
  const source = {
    kind: 'rendering.source',
    version: 1,
    id: 'sky',
    program: { version: 1, compose: [{ use: 'custom.sky@1', options: {} }] },
  }
  writeFileSync(
    library,
    `
    import {z} from 'zod'
    import {defineCall,library} from '../../src/engine'
    import {feature, texture, extent, cycle, update, pass, write} from '../../src/index'
    import {output} from '../host-kit'
    export default library({
      'custom.sky@1':defineCall(z.strictObject({}),()=>[
        feature('sky',{category:'sky',description:'One constant sky.'},
          cycle('sky.light',{update:update.once()}),
          texture('sky.color',{format:'rgba16float',size:extent.fixed(16,16)}),
          pass.image('sky.fill',{cycle:'sky.light',writes:[write('sky.color',{as:'color'})],
            program:'fn kernel(id: vec3u) -> Out { return Out(vec4f(1.0)); }'})),
        output('sky.color')
      ])
    })
  `,
  )
  writeFileSync(scene, stringify(source))
  return { source, settings: { ...offline, library, scene } }
}

test('The offline tools expand a fresh authored file on each request and preserve call sites', async () => {
  const folder = mkdtempSync(join(import.meta.dirname, 'tmp-'))
  try {
    const { source, settings } = authored(folder)
    const graph = await runOperation('inspect', { ...settings, topic: 'graph' })
    assert.ok(graph.ok, JSON.stringify(graph))
    const origin = { id: 'sky', use: 'custom.sky@1', path: ['program', 'compose', 0, 'options'] }
    const graphSource = (graph.value as { source: { kind: string; origins: unknown[] } }).source
    assert.equal(graphSource.kind, 'rendering.source')
    assert.deepEqual(graphSource.origins[0], origin)
    const result = await runOperation('explain', { ...settings, id: 'sky.fill' })
    assert.ok(result.ok, JSON.stringify(result))
    const [explained] = result.value as {
      kind: string
      source: unknown
      execution: { reason: string; update: string }
    }[]
    assert.equal(explained.kind, 'pass')
    assert.deepEqual(explained.source, { kind: 'rendering.source', origins: [origin] })
    assert.deepEqual([explained.execution.reason, explained.execution.update], ['fresh', 'once'])
    const file = join(folder, 'sky.json')
    writeFileSync(file, JSON.stringify(source))
    const json = { ...settings, scene: file, topic: 'graph' }
    assert.deepEqual(await runOperation('inspect', json), graph)
    assert.deepEqual(await codeAt('inspect', { ...json, library: undefined }), [
      'render.library',
      ['library'],
    ])
    assert.deepEqual(await codeAt('inspect', { ...json, library: tool }), [
      'render.library',
      ['library'],
    ])
    writeFileSync(
      file,
      JSON.stringify({
        ...source,
        bindings: [{ source: 'game.wind', target: 'sky.wind', sample: 'hold', kind: 'input' }],
      }),
    )
    assert.deepEqual(await codeAt('inspect', json), ['render.missingInput', ['bindings', 0, 'source']])
    source.program.compose[0].options = { wrong: 1 }
    writeFileSync(file, JSON.stringify(source))
    const [, path] = await codeAt('inspect', json)
    assert.deepEqual(path.slice(0, 4), ['program', 'compose', 0, 'options'])
  } finally {
    rmSync(folder, { recursive: true })
  }
})

function withPorts(folder: string, name: string, value: number | null, unit = 'normalized') {
  const module = join(folder, `${name}.ts`)
  const scene = join(folder, 'meter.json')
  const source = {
    kind: 'rendering.source',
    version: 1,
    id: 'sky',
    program: { version: 1, compose: [{ use: 'custom.sky@1', options: {} }] },
    bindings: [{ source: 'meter', target: 'camera.exposure', kind: 'input', sample: 'hold' }],
  }
  writeFileSync(scene, JSON.stringify(source))
  writeFileSync(
    module,
    `
    export {default} from './calls'
    const port=(id,direction,unit)=>({
      id, quantity:'exposure', components:['amount'],
      port:{direction, space:'scalar',range:{unit,min:0,max:1},
        clock:{kind:'cadence',id:'meter',trigger:{kind:'frequency',count:4,window:1}}}
    })
    export const ports={
      outputs:{meter:port('meter','output','${unit}')},
      inputs:{'camera.exposure':port('camera.exposure','input','normalized')},
      required:['camera.exposure']
    }
    ${value === null ? '' : `export const modules=[{id:'meter',inputs:{'camera.exposure':()=>${value}}}]`}
  `,
  )
  return { source, settings: { ...offline, scene, library: module } }
}

test('Offline sources check trusted port metadata and require explicit providers for bound inputs', async () => {
  const folder = mkdtempSync(join(import.meta.dirname, 'tmp-'))
  try {
    authored(folder)
    const { source, settings } = withPorts(folder, 'working', 0.5)
    const graph = await runOperation('inspect', { ...settings, topic: 'graph' })
    assert.ok(graph.ok, JSON.stringify(graph))
    const explained = await runOperation('explain', { ...settings, id: 'camera.exposure' })
    assert.ok(explained.ok, JSON.stringify(explained))
    const [item] = explained.value as { binding: unknown; source: { origins: { id: string }[] } }[]
    assert.deepEqual(item.binding, { ...source.bindings[0], path: ['bindings', 0] })
    assert.equal(item.source.origins[0].id, 'output')
    writeFileSync(settings.scene, JSON.stringify({ ...source, bindings: [] }))
    assert.deepEqual(await codeAt('inspect', settings), ['render.missingInput', ['bindings']])
    assert.deepEqual(await codeAt('inspect', withPorts(folder, 'missing', null).settings), [
      'render.missingInput',
      ['bindings', 0, 'source'],
    ])
    assert.deepEqual(await codeAt('inspect', withPorts(folder, 'wrongUnit', 0.5, 'm').settings), [
      'unit.mismatch',
      ['bindings', 0, 'target'],
    ])
    assert.deepEqual(
      await codeAt('inspect', withPorts(folder, 'unknownUnit', 0.5, 'unknown').settings),
      ['render.library', ['library', 'ports', 'outputs', 'meter', 'port', 'range', 'unit']],
    )
    assert.deepEqual(await codeAt('inspect', withPorts(folder, 'outOfRange', 2).settings), [
      'render.range',
      ['bindings', 0, 'source'],
    ])
  } finally {
    rmSync(folder, { recursive: true })
  }
})

test('The MCP server lists its tools and answers like the command line', async () => {
  const server = spawn(process.execPath, ['--import', 'tsx', tool, 'mcp'], {
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const lines = createInterface({ input: server.stdout })[Symbol.asyncIterator]()
  let id = 0
  const ask = async (method: string, params: object = {}) => {
    server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params })}\n`)
    const answer = JSON.parse((await lines.next()).value as string)
    assert.equal(answer.id, id)
    return answer
  }
  try {
    assert.equal((await ask('tools/list')).error.code, -32600)
    const info = await ask('initialize', { protocolVersion: '2025-11-25', capabilities: {} })
    assert.equal(info.result.serverInfo.name, '@everlight/rendering')
    server.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
    const { tools } = (await ask('tools/list')).result
    assert.deepEqual(
      tools.map((item: { name: string }) => item.name),
      ['everlight.render_inspect', 'everlight.render_explain', 'everlight.render_capture'],
    )
    assert.deepEqual(tools[0].inputSchema.required, ['scene'])
    const call = (name: string, input: object) => ask('tools/call', { name, arguments: input })
    const { result } = await call('everlight.render_inspect', { ...offline, topic: 'graph' })
    assert.equal(result.isError, false)
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent)
    assert.deepEqual(
      result.structuredContent,
      JSON.parse(JSON.stringify(await runOperation('inspect', { ...offline, topic: 'graph' }))),
    )
    assert.equal((await call('everlight.render_inspect', {})).result.isError, true)
    assert.equal((await call('inspect', {})).error.code, -32602)
    const folder = mkdtempSync(join(import.meta.dirname, 'tmp-'))
    try {
      const { settings } = authored(folder)
      const { result } = await call('everlight.render_explain', { ...settings, id: 'sky.light' })
      assert.equal(result.isError, false, JSON.stringify(result))
      const line = execFileSync(
        process.execPath,
        [
          '--import',
          'tsx',
          tool,
          'explain',
          'sky.light',
          '--scene',
          settings.scene,
          '--library',
          settings.library,
          '--backend',
          'offline',
          '--frames',
          '2',
        ],
        { encoding: 'utf8' },
      )
      assert.deepEqual(result.structuredContent, JSON.parse(line))
      const bound = withPorts(folder, 'bound', 0.4).settings
      const response = await call('everlight.render_explain', { ...bound, id: 'camera.exposure' })
      assert.equal(response.result.isError, false, JSON.stringify(response.result))
      const cli = execFileSync(
        process.execPath,
        [
          '--import',
          'tsx',
          tool,
          'explain',
          'camera.exposure',
          '--scene',
          bound.scene,
          '--library',
          bound.library,
          '--backend',
          'offline',
          '--frames',
          '2',
        ],
        { encoding: 'utf8' },
      )
      assert.deepEqual(response.result.structuredContent, JSON.parse(cli))
      const missing = withPorts(folder, 'missing', null).settings
      const failed = await call('everlight.render_inspect', missing)
      assert.equal(failed.result.isError, true)
      assert.deepEqual(failed.result.structuredContent, await runOperation('inspect', missing))
    } finally {
      rmSync(folder, { recursive: true })
    }
  } finally {
    server.stdin.end()
    server.kill()
  }
})

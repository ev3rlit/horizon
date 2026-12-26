import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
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
  } finally {
    server.stdin.end()
    server.kill()
  }
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { parse } from 'yaml'
import { createProtocolConnection } from 'vscode-languageserver/node'
import { TextDocument } from 'vscode-languageserver-textdocument'
import { languageTools } from '../../../src/engine/language/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/cli.js'
import { localEnvironment } from '../src/node.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'

const tools = languageTools()
const raw = readFileSync(root + 'packages/cli/examples/shop.domain.yaml', 'utf8')
const yaml = '\uFEFF# 🛒 상점 quantity\r\n' + raw.replaceAll('\n', '\r\n')
const json = JSON.stringify(parse(raw)).replace('"quantity":1', '"quanti\\u0074y":1')
const command = (offset: number) => ['resolve', 'source', '--offset', String(offset)]
const docs = [
  { text: yaml, name: 'shop.domain.yaml', format: 'yaml', offset: yaml.lastIndexOf('quantity') + 2 },
  { text: json, name: 'shop.domain.json', format: 'json', offset: json.indexOf('quanti\\u') + 8 },
] as const

test('the service, process and public definition ranges select an event field through BOM, CRLF, an emoji and a JSON escape', async (t) => {
  const { call, dir, flags } = await project(t)
  const registry = createRegistry()
  for (const file of docs) {
    const { format, text, offset, name } = file
    const found = unwrap(tools.definitions(file, offset))
    assert.equal(found.length, 1)
    assert.equal(parse(text.slice(found[0].start, found[0].end)), 'quantity')
    assert.deepEqual(found[0].path, ['game', 'entities', 0, 'rules', 0, 'trigger', 'fields', 0, 'id'])
    await writeFile(join(dir, name), text)
    const args = [...command(offset), '-f', name, '--read-only', '--request-id', 'jump']
    const result = call(args)
    assert.deepEqual(result.value, found)
    const sdk = await execute(
      parseArgv([...args, ...flags], registry, 'jump').command,
      localEnvironment(dir, { permissions: ['read', 'filesystem'] }),
      registry,
    )
    assert.deepEqual(sdk, result)
    const pipe = processRun(
      [...command(offset), '--stdin', '--input-format', format, '--pass-through'],
      text,
    )
    assert.equal(pipe.status, 0, pipe.stderr)
    assert.deepEqual(JSON.parse(pipe.stdout), found)
    assert.equal(await readFile(join(dir, name), 'utf8'), text)
  }
})

test('an actual stdio language server and CLI navigate to the same range on both declaration formats', async () => {
  const signals = readFileSync(root + 'packages/cli/examples/gravity.signals.yaml', 'utf8')
  const signalPort = {
    text: signals,
    name: 'gravity.signals.yaml',
    format: 'yaml',
    offset: signals.lastIndexOf('component: gravity') + 'component: g'.length,
  }
  await compareDefinitions([...docs, signalPort])
})

test('the selection used for plugin completions also drives CLI and language-server definitions', async () => {
  const source = readFileSync(root + 'packages/cli/examples/archery.scenario.yaml', 'utf8')
  const yaml = '\uFEFF# 🏹 사수\r\n' + source.replaceAll('\n', '\r\n')
  const json = JSON.stringify(parse(source)).replace('"actor":"Ranger"', '"actor":"Rang\\u0065r"')
  await compareDefinitions(
    [
      {
        text: yaml,
        format: 'yaml',
        name: 'archery.scenario.yaml',
        offset: yaml.indexOf('actor: Ranger') + 'actor: R'.length,
      },
      { text: json, format: 'json', name: 'archery.scenario.json', offset: json.indexOf('Rang\\u') + 3 },
    ],
    'packages/cli/examples/archery.plugins.yaml',
  )
})

test('the language server and CLI find both captures behind a recovery formula in authored order', async () => {
  const source = readFileSync(root + 'packages/cli/examples/bakery.game.yaml', 'utf8')
  const yaml = '\uFEFF# 🥖 발효종\r\n' + source.replaceAll('\n', '\r\n')
  const json = JSON.stringify(parse(source)).replaceAll('"available"', '"avail\\u0061ble"')
  const branch = ['entities', 0, 'rules', 0, 'effects', 0, 'handlers', 0]
  await compareDefinitions([
    {
      text: yaml,
      name: 'bakery.game.yaml',
      format: 'yaml',
      offset: yaml.lastIndexOf('available') + 1,
      path: [...branch, 'effects', 0, 'value', 'right', 'left', 'id'],
      count: 2,
    },
    {
      text: json,
      name: 'bakery.game.json',
      format: 'json',
      offset: json.lastIndexOf('bakery.short') + 1,
      path: [...branch, 'code'],
      count: 2,
    },
  ])
})

async function compareDefinitions(
  documents: {
    text: string
    name: string
    format: string
    offset: number
    path?: (string | number)[]
    count?: number
  }[],
  plugins?: string,
) {
  const server = spawn(process.execPath, ['--import', 'tsx', 'scripts/language-server.ts'], {
    cwd: root,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  const closed = once(server, 'close')
  const timer = setTimeout(() => server.kill(), 25000)
  let errors = ''
  server.stderr.setEncoding('utf8')
  server.stderr.on('data', (chunk) => {
    errors += chunk
  })
  const connection = createProtocolConnection(server.stdout, server.stdin)
  server.once('close', () => connection.dispose())
  connection.listen()
  try {
    await connection.sendRequest('initialize', {
      processId: null,
      rootUri: null,
      ...(plugins && {
        initializationOptions: { plugins: parse(readFileSync(root + plugins, 'utf8')) },
      }),
      capabilities: { general: { positionEncodings: ['utf-16'] } },
    })
    await connection.sendNotification('initialized', {})
    for (const { name, format, text, offset, path, count = 1 } of documents) {
      const uri = 'untitled:' + name
      const document = TextDocument.create(uri, format, 1, text)
      await connection.sendNotification('textDocument/didOpen', {
        textDocument: { uri, languageId: format, version: 1, text },
      })
      const request = { textDocument: { uri }, position: document.positionAt(offset) }
      const selected = await connection.sendRequest('textDocument/definition', request)
      const cursor = path ? ['resolve', 'source', '--path', JSON.stringify(path)] : command(offset)
      const args = [...cursor, '--stdin', '--input-format', format]
      const result = cli(plugins ? [...args, '--plugins', plugins] : args, 0, text).value
      assert.equal(result.length, count)
      if (plugins) {
        assert.deepEqual(result[0].path, ['compose', 0, 'options', 'id'])
        assert.equal(parse(text.slice(result[0].start, result[0].end)), 'Ranger')
        assert.deepEqual(cli(args, 0, text).value, [])
      }
      if (name === 'gravity.signals.yaml')
        assert.deepEqual(result[0].path, ['game', 'entities', 2, 'components', 0, 'id'])
      assert.deepEqual(
        selected,
        result.map(({ start, end }: { start: number; end: number }) => ({
          uri,
          range: { start: document.positionAt(start), end: document.positionAt(end) },
        })),
      )
      await connection.sendNotification('textDocument/didClose', { textDocument: { uri } })
      assert.equal(await connection.sendRequest('textDocument/definition', request), null)
    }
    await connection.sendRequest('shutdown')
    await connection.sendNotification('exit')
    assert.deepEqual(await closed, [0, null])
    assert.equal(errors, '')
  } finally {
    if (server.exitCode === null && server.signalCode === null) server.kill()
    await closed
    clearTimeout(timer)
  }
}

test('one source reference resolves all matching declarations, and a field completion can be applied locally before resolving', () => {
  const game = parse(raw)
  game.game.entities.push({ ...game.game.entities[0], id: 'SecondShop' })
  delete game.commands[0].entity
  const all = JSON.stringify(game)
  const links = cli([...command(all.lastIndexOf('orderSigned') + 2), '--stdin'], 0, all).value
  assert.deepEqual(
    links.map((d: { path: unknown[] }) => d.path),
    [0, 1].map((index) => ['game', 'entities', index, 'rules', 0, 'trigger', 'name']),
  )
  const fragment = yaml.replace('field: quantity', 'field: qua')
  const at = fragment.indexOf('field: qua') + 'field: qua'.length
  const suggestions = cli(['complete', 'source', '--stdin', '--offset', String(at)], 0, fragment).value
  const replacement = suggestions.find((x: { label: string }) => x.label === 'quantity')
  assert.equal(replacement.detail, 'integer ≥ 1 ≤ 12')
  const repaired =
    fragment.slice(0, replacement.start) + replacement.text + fragment.slice(replacement.end)
  const [location] = cli([...command(at - 1), '--stdin'], 0, repaired).value
  assert.deepEqual(location.path, ['game', 'entities', 0, 'rules', 0, 'trigger', 'fields', 0, 'id'])
  assert.equal(repaired.slice(location.start, location.end), 'quantity')
  assert.equal(cli(['diagnose', 'source', '--stdin'], 0, repaired).value.valid, true)
})

test('comments, non-symbols and absent definitions return no jumps, invalid offsets and cut JSON remain distinct failures', () => {
  for (const at of [
    yaml.indexOf('quantity') + 2,
    yaml.indexOf('max: 12') + 5,
    yaml.indexOf('version:'),
  ]) {
    assert.ok(at >= 0)
    assert.deepEqual(cli([...command(at), '--stdin'], 0, yaml).value, [])
  }
  assert.equal(cli([...command(json.length + 1), '--stdin'], 1, json).error.code, 'language.offset')
  const result = cli([...command(4), '--stdin'], 1, '{"kind":')
  assert.equal(result.error.code, 'input.syntax')
  assert.equal(result.error.cause.code, 'declaration.invalid')
  assert.equal(result.locations[0].file, '-')
  assert.equal(result.locations[0].match, 'syntax')
  assert.equal(
    cli([...command(1), '--stdin', '--session', 'active'], 1, json).error.code,
    'context.session',
  )
})

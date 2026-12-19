import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { z } from 'zod'
import { parse } from 'yaml'
import { declarationReader, declarationWriter } from '../../../src/engine/authoring.js'
import { EngineFault } from '../../../src/engine/result.js'
import { counter } from '../../../tests/network-counter.js'
import { createRegistry, operation } from '../src/index.js'
import { runCli } from '../src/cli.js'
import { encode } from '../src/documents.js'
import { root, processRun } from './process.js'

const reader = declarationReader((x) => x)
function portable(value: unknown, format: 'json' | 'yaml') {
  const result = declarationWriter(format)(value)
  assert.ok(result.ok)
  return result.value
}
async function invoke(value: unknown, flags: string[]) {
  const registry = createRegistry({
    kind: 'bundle',
    summary: 'A portable declaration',
    operations: [
      operation({
        verb: 'get',
        summary: 'Export a declaration',
        args: z.strictObject({ passThrough: z.boolean() }),
        result: z.unknown(),
        effect: 'read',
        permissions: ['read'],
        run: () => value,
      }),
    ],
  })
  return runCli(['get', 'bundle', '--pass-through', ...flags], registry, 'encode', () => ({
    project: '.',
    permissions: ['read'],
    read: async () => '',
  }))
}
test('declarations use the public writer for documents, shared subtrees and quoted YAML values', async () => {
  const price = { kind: 'cost', value: -0 }
  const raw = {
    label: '\uFEFFnorth',
    title: 'one\r\ntwo',
    reused: [price, price],
    region: 'true',
    nested: { '01': '1e3' },
  }
  const yaml = await invoke(raw, ['--format', 'yaml'])
  assert.equal(yaml.code, 0)
  assert.equal(yaml.stderr, '')
  assert.equal(yaml.stdout, portable(raw, 'yaml'))
  assert.deepEqual(reader.yaml(yaml.stdout), raw)
  for (const format of ['json', 'yaml'] as const) {
    const network = counter()
    const file = encode('counter.' + format, network)
    assert.equal(file, portable(network, format))
    assert.deepEqual(reader[format](file), network)
  }
  const json = await invoke(raw, ['--json'])
  assert.equal(json.stdout.trimEnd().split('\n').length, 1)
  assert.deepEqual(reader.json(json.stdout), raw)
})

test('non-data outputs fail as one machine-readable error without touching getter or toJSON hooks', async () => {
  let calls = 0
  const accessor = Object.defineProperty({}, 'hidden', {
    enumerable: true,
    get() {
      calls++
      return 9
    },
  })
  const hook = {
    toJSON() {
      calls++
      return 'substitution'
    },
  }
  const loop: Record<string, unknown> = {}
  loop.self = loop
  for (const [value, code, path] of [
    [accessor, 'declaration.value', ['hidden']],
    [hook, 'declaration.value', ['toJSON']],
    [{ n: NaN }, 'declaration.value', ['n']],
    [{ x: undefined }, 'declaration.value', ['x']],
    [loop, 'declaration.cycle', ['self']],
    [{ text: '가'.repeat(1_400_000) }, 'declaration.limit', []],
  ] as const) {
    for (const flags of [['--json'], ['--format', 'yaml'], []]) {
      const result = await invoke(value, flags)
      assert.equal(result.code, 1)
      if (flags.length === 0) {
        assert.equal(result.stdout, '')
        assert.ok(result.stderr.includes(code))
      } else {
        assert.equal(result.stderr, '')
        const report = parse(result.stdout)
        assert.equal(report.ok, false)
        assert.equal(report.requestId, 'encode')
        assert.equal(report.error.code, code)
        assert.deepEqual(report.error.path, path)
      }
    }
    assert.throws(
      () => encode('invalid.json', value),
      (error) => error instanceof EngineFault && error.data.code === code,
    )
  }
  assert.equal(calls, 0)
})

test('CLI machine output can be consumed by the public reader and a later command with no alias expansion', async () => {
  const file = 'works/expedition.compose.yaml'
  const emitted = processRun(['compile', 'game', '-f', file, '--pass-through', '--format', 'yaml'])
  assert.equal(emitted.status, 0, emitted.stderr)
  const document = reader.yaml(emitted.stdout)
  assert.equal(emitted.stdout, portable(document, 'yaml'))
  const replay = processRun(
    [
      'inspect',
      'entity',
      'Scout',
      '--stdin',
      '--input-format',
      'yaml',
      '--replay',
      'works/expedition.replay.json',
      '--at',
      '5.5s',
      '--json',
    ],
    emitted.stdout,
  )
  assert.equal(replay.status, 0)
  assert.equal(JSON.parse(replay.stdout).value.status.values.speed, 3.2)
  const request = JSON.parse(
    await readFile(root + 'docs/features/verb-first-cli/inspect-scout.command.json', 'utf8'),
  )
  const command = processRun([
    'inspect',
    'entity',
    'Scout',
    '-f',
    file,
    '--replay',
    'works/expedition.replay.json',
    '--at',
    '5.5s',
    '--format',
    'yaml',
    '--request-id',
    request.requestId,
    '--emit-command',
  ])
  assert.equal(command.stdout, portable(request, 'yaml'))
})

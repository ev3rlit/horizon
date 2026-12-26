import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runCli } from '../src/cli.js'
import { createRegistry } from '../src/index.js'
import type { Environment } from '../src/protocol.js'

const index = {
  schemaVersion: 2,
  typescript: '7.0.2',
  packages: [{ name: 'garden' }],
  modules: [
    {
      path: 'garden/soil',
      package: 'garden',
      source: 'src/soil.ts',
      summary: 'Look after beds.',
      values: ['water'],
      types: [],
    },
  ],
  functions: ['dig', 'water'].map((name) => ({
    id: 'garden/soil#' + name,
    name,
    module: 'garden/soil',
    kind: 'function',
    signatures: [
      {
        text: `${name}(amount: Amount): number`,
        parameters: [{ name: 'amount', type: 'Amount' }],
        returns: 'number',
      },
    ],
    summary: `How to ${name} a bed.`,
    aliases: [],
    types: ['src/soil.ts#Amount'],
    examples: [{ code: `${name}(3)`, file: 'tests/soil.test.ts', line: 4 }],
    source: { file: 'src/soil.ts', line: 2 },
  })),
  types: [
    {
      id: 'src/soil.ts#Amount',
      name: 'Amount',
      kind: 'type',
      paths: ['garden/soil#Amount'],
      text: 'type Amount = number',
      members: [
        {
          name: 'pour',
          signatures: [{ text: 'pour(into: Bed): void', parameters: [], returns: 'void' }],
          types: [],
          examples: [],
          source: { file: 'src/soil.ts', line: 1 },
        },
      ],
      types: [],
      source: { file: 'src/soil.ts', line: 1 },
    },
  ],
  constants: [],
  guides: [
    {
      id: 'care/water',
      topic: 'Care',
      title: 'Watering',
      file: 'docs/guides/care/water.ko.md',
      sections: [{ title: 'Watering', level: 1, line: 1, text: 'Every *day*.\n\n  water(3)', uses: [] }],
    },
  ],
  diagnostics: [],
  hash: 'sha256:0',
}
const run = async (argv: string[], apiIndex?: Environment['apiIndex']) => {
  const host: Environment = {
    project: '.',
    permissions: ['read'],
    read: () => assert.fail('A lookup must not read project files'),
    ...(apiIndex && { apiIndex }),
  }
  const result = await runCli([...argv, '--json'], createRegistry(), 'test', () => host)
  return { code: result.code, response: JSON.parse(result.stdout || result.stderr) }
}
const built = async () => JSON.stringify(index)

test('Functions are listed, searched and described with read permission alone', async () => {
  const modules = await run(['get', 'function'], built)
  assert.deepEqual(modules.response.value, [
    { module: 'garden/soil', summary: 'Look after beds.', functions: 2 },
  ])
  const names = await run(['get', 'functions', '--module', 'soil'], built)
  assert.deepEqual(names.response.value, {
    module: 'garden/soil',
    summary: 'Look after beds.',
    kinds: [{ functions: { dig: 'How to dig a bed.', water: 'How to water a bed.' } }],
  })
  const found = await run(['find', 'function', 'water', '--limit', '1'], built)
  assert.deepEqual(found.response.value, {
    total: 1,
    offset: 0,
    items: [
      {
        id: 'garden/soil#water',
        signature: 'water(amount: Amount): number',
        summary: 'How to water a bed.',
      },
    ],
  })
  const described = await run(['describe', 'function', 'water, dig,rake'], built)
  assert.equal(described.code, 0)
  assert.deepEqual(described.response.value.missing, ['rake'])
  assert.deepEqual(
    described.response.value.functions.map((item: { id: string }) => item.id),
    ['garden/soil#water', 'garden/soil#dig'],
  )
  assert.deepEqual(described.response.value.types, [{ text: 'type Amount = number' }])
})

test('An empty search succeeds but an unknown name or module fails with choices', async () => {
  const empty = await run(['find', 'function', 'nothing'], built)
  assert.deepEqual([empty.code, empty.response.value.total], [0, 0])
  const unknown = await run(['describe', 'function', 'watering'], built)
  assert.equal(unknown.code, 1)
  assert.equal(unknown.response.error.code, 'function.missing')
  assert.deepEqual(unknown.response.error.context.similar, ['garden/soil#water'])
  assert.match(unknown.response.error.message, /garden\/soil#water/)
  const module = await run(['get', 'function', '--module', 'sky'], built)
  assert.equal(module.response.error.code, 'api.module')
  assert.deepEqual(module.response.error.context.available, ['garden/soil'])
  const nothing = await run(['find', 'function'], built)
  assert.equal(nothing.response.error.code, 'argument.required')
})

test('A missing, damaged or newer index is an error, never an empty engine', async () => {
  for (const apiIndex of [
    undefined,
    async () => undefined,
    async () => '{',
    async () => JSON.stringify({ ...index, schemaVersion: index.schemaVersion + 1 }),
  ]) {
    const { code, response } = await run(['get', 'function'], apiIndex)
    assert.deepEqual([code, response.error.code], [1, 'api.index'])
    assert.match(response.error.message, /build:core/)
  }
})

test('Methods, types and guides answer through their own resources', async () => {
  const listed = await run(['get', 'api', '--module', 'soil'], built)
  assert.deepEqual(listed.response.value.objects, { Amount: { methods: 'pour' } })
  const found = await run(['find', 'api', 'pour', '--kind', 'method'], built)
  assert.deepEqual(found.response.value.items, [
    { id: 'garden/soil#Amount.pour', kind: 'method', signature: 'pour(into: Bed): void' },
  ])
  const described = await run(['describe', 'api', 'Amount.pour,dig,rake'], built)
  assert.equal(described.response.value.items.length, 2)
  assert.deepEqual(described.response.value.missing, ['rake'])
  const within = await run(['describe', 'api', 'Amount.pour,rake', '--module', 'soil'], built)
  assert.deepEqual(
    within.response.value.items.map(({ id }: { id: string }) => id),
    ['garden/soil#Amount.pour'],
  )
  assert.deepEqual(within.response.value.missing, ['rake'])
  const elsewhere = await run(['describe', 'api', 'dig', '--module', 'sky'], built)
  assert.equal(elsewhere.response.error.code, 'api.module')
  const missing = await run(['describe', 'api', 'pou'], built)
  assert.deepEqual(missing.response.error.context.similar, ['garden/soil#Amount.pour'])
  const nothing = await run(['find', 'api', '--kind', 'method'], built)
  assert.equal(nothing.response.error.code, 'argument.required')
  const guides = await run(['get', 'guide'], built)
  assert.deepEqual(guides.response.value, [{ topic: 'Care', guides: { 'care/water': 'Watering' } }])
  const guide = await run(['describe', 'guide', 'water'], built)
  assert.match(guide.response.value.guides[0].text, /^# Watering/)
  const gone = await run(['describe', 'guide', 'gone'], built)
  assert.deepEqual(gone.response.error.context.available, ['care/water'])
})

test('Text output keeps the lines of a guide', async () => {
  const host: Environment = {
    project: '.',
    permissions: ['read'],
    read: () => assert.fail('A lookup must not read project files'),
    apiIndex: built,
  }
  const { stdout } = await runCli(['describe', 'guide', 'water'], createRegistry(), 'test', () => host)
  assert.match(stdout, /text: \|-\n +# Watering\n\n +Every \*day\*\.\n\n +water\(3\)\n/)
})

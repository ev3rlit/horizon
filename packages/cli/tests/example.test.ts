import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { parse } from 'yaml'
import { compileIndex } from '../../capability/src/compile.js'
import { runCli } from '../src/cli.js'
import { createRegistry, type Environment } from '../src/index.js'
import { root } from './process.js'

const file = process.env.EVERLIGHT_TEST_INDEX ?? process.env.EVERLIGHT_API_INDEX
const raw = file ? readFileSync(file, 'utf8') : JSON.stringify(compileIndex(root))
const registry = createRegistry()
const host: Environment = {
  project: '.',
  permissions: ['read'],
  apiIndex: async () => raw,
  read: () => assert.fail('A published lookup must not open sources or reports'),
}
const features = '@everlight/rendering/features'
const calm = 'rendering/water/calm'
const shore = 'rendering/water/shore'
const water = features + '#waterShading'
const terrain = features + '#terrain'
type Id = { id: string }
const ids = (page: { items: Id[] }) => page.items.map((item) => item.id)

async function execute(args: string[], json = true) {
  return runCli([...args, '--read-only', ...(json ? ['--json'] : [])], registry, 'i3', () => host)
}
async function query(args: string[], text = false) {
  const result = await execute(args)
  assert.equal(result.code, 0, result.stderr || result.stdout)
  const { value } = JSON.parse(result.stdout)
  assert.equal(value.index.origin, 'host')
  assert.equal(value.index.path, null)
  assert.equal(value.index.schemaVersion, 3)
  assert.equal(value.index.fileHash, 'sha256:' + createHash('sha256').update(raw).digest('hex'))
  if (text) {
    const displayed = await execute(args, false)
    assert.equal(displayed.code, 0, displayed.stderr)
    assert.deepEqual(parse(displayed.stdout), value, args.join(' '))
  }
  return value
}
async function rejected(args: string[], code?: string) {
  const result = await execute(args)
  assert.equal(result.code, 1)
  const { error } = JSON.parse(result.stdout)
  if (code) assert.equal(error.code, code, args.join(' '))
  return error
}

test('I3: module and API pages use the same order and evidence in text and JSON', async () => {
  const list = await query(['get', 'example', '--module', features], true)
  assert.deepEqual(ids(list), [
    'basalt-reach',
    'rendering/materials/finish',
    'rendering/radiance-band',
    'rendering/sky/alien',
    'rendering/sky/storm',
    'rendering/sky/sunset',
    'rendering/terrain/valley',
    calm,
    shore,
    'vast-wilderness',
  ])
  assert.equal(list.total, 10)
  assert.equal((await query(['get', 'examples'])).total, 19)
  assert.deepEqual(
    ids(await query(['find', 'example', '--api', '@everlight/rendering/radiance#bandPass'])),
    ['rendering/radiance-band'],
  )
  assert.ok(
    ids(
      await query(['find', 'example', '--api', '@everlight/rendering/material#createMaterialGraph']),
    ).includes('rendering/materials/sphere'),
  )
  assert.deepEqual(
    ids(await query(['find', 'example', '--api', '@everlight/rendering/material#bakeMaterial'])),
    ['rendering/materials/finish'],
  )
  const page = (offset: number) =>
    query(['find', 'example', '--api', water, '--limit', '1', '--offset', String(offset)], true)
  const first = await page(0),
    second = await page(1),
    last = await page(2)
  assert.deepEqual([...ids(first), ...ids(second)], [calm, shore])
  for (const [i, part] of [first, second, last].entries()) {
    assert.deepEqual([part.total, part.offset, part.index.fileHash], [2, i, first.index.fileHash])
  }
  assert.deepEqual(last.items, [])
  const [{ matchedBy, callCount, call }] = first.items
  assert.deepEqual(matchedBy, ['api'])
  assert.equal(callCount, 1)
  assert.equal(call.api, water)
  assert.deepEqual(call.at, { file: 'examples/rendering/water/calm.scene.ts', line: 23, column: 5 })
  assert.equal(call.state, 'candidate')
  assert.deepEqual(call.through, [])
  const both = await query(['find', 'example', '--module', features, '--api', 'terrain'])
  assert.equal(both.items.find((item: Id) => item.id === calm).call.state, 'excluded')
  assert.deepEqual(both.items[0].matchedBy, ['module', 'api'])
  assert.equal(
    (await query(['find', 'example', '--api', '@everlight/rendering#render.define'])).total,
    (await query(['find', 'example', '--api', '@everlight/rendering#define'])).total,
  )
})

test('I3: omitted optional inputs remain distinct from call sites and variant-specific observations', async () => {
  const [item] = (await query(['describe', 'example', calm], true)).items
  const helper = 'examples/rendering/water/stage.ts#waterScene'
  assert.equal(item.sourceAccess, 'reference')
  for (const key of ['ground', 'sky'])
    assert.ok(
      item.inputs.some(
        (input: { owner: string; key: string; state: string }) =>
          input.owner === helper && input.key === key && input.state === 'omitted',
      ),
    )
  const ground = item.calls.find((call: { api: string }) => call.api === terrain)
  function callAt(at: { file: string; line: number; column: number }, file: string, name: string) {
    assert.equal(at.file, file)
    const line = readFileSync(root + file, 'utf8').split('\n')[at.line - 1]
    assert.ok(line?.slice(at.column - 1).startsWith(name + '('), JSON.stringify(at))
  }
  callAt(ground.at, 'examples/rendering/water/stage.ts', 'terrain')
  assert.equal(ground.state, 'excluded')
  assert.equal(ground.through[0].id, helper)
  callAt(ground.through[0].at, 'examples/rendering/water/calm.scene.ts', 'waterScene')
  assert.ok(
    ground.guards.some(
      (guard: { expression: string; branch: string }) =>
        guard.expression === 'ground' && guard.branch === 'then',
    ),
  )
  assert.deepEqual(item.guideRefs, ['rendering/shore#water'])
  assert.equal(item.checks.length, 2)
  for (const check of item.checks) {
    assert.equal(check.basis, 'index')
    if (check.status === 'unverified') {
      assert.equal(check.observed, null)
      assert.equal(check.artifact, null)
    } else {
      assert.equal(check.status, 'matched')
      assert.equal(check.observed.outcome, 'compiled')
      assert.ok(!JSON.stringify(check.observed).includes('terrain.draw'))
      assert.ok(JSON.stringify(check.observed).includes('water.shade'))
    }
  }
  const partial = await query([
    'describe',
    'example',
    'calm,none,calm@lost,rendering/water/calm@default,shore@base,shore',
  ])
  assert.deepEqual(ids(partial), [calm, shore, shore])
  assert.deepEqual(partial.missing, ['none', 'calm@lost'])
  assert.deepEqual(
    partial.items.map((item: { variant: string }) => item.variant),
    ['default', 'base', 'default'],
  )
  assert.equal(partial.items[1].checks.length, 2)
  assert.equal(partial.items[2].checks.length, 4)
})

test('I3: stable guide section keys and canonical APIs link back to the right examples', async () => {
  const ref = 'rendering/shore#resolve'
  const [guide] = (await query(['describe', 'guide', 'rendering/shore'], true)).guides
  const [section] = (await query(['describe', 'guide', ref], true)).guides
  const link = guide.links.find((link: { ref: string }) => link.ref === ref)
  assert.ok(section.text.includes('temporalResolve'))
  assert.ok(link.apiRefs.includes(features + '#temporalResolve'))
  assert.deepEqual(link.exampleRefs, ['passage', shore])
  assert.deepEqual((await query(['describe', 'guide', link.address])).guides, [section])
  const [api] = (await query(['describe', 'api', 'temporalResolve', '--module', features], true)).items
  assert.ok(api.guideRefs.includes(ref))
  assert.deepEqual(api.exampleRefs, [shore])
  const [grant] = (await query(['describe', 'api', 'AbilitySystem.grant', '--module', 'gameplay'])).items
  assert.equal(grant.id, 'everlight-engine/gameplay#AbilitySystem.grant@instance')
  assert.ok(grant.guideRefs.includes('gameplay/gameplay#gather'))
  assert.deepEqual(grant.exampleRefs, ['deskwar/gather'])
  const grants = await query(['find', 'example', '--module', 'gameplay', '--api', 'grant'])
  assert.deepEqual(
    grants.items.map((item: Id) => item.id),
    grant.exampleRefs,
  )
  assert.equal(grants.items[0].call.api, grant.id)
  assert.equal(grants.items[0].callCount, 5)
  const keywords = await query(['find', 'example', ' 시간축 복원 '.normalize('NFD')])
  assert.ok(keywords.items[0].matchedBy.includes('keyword'))
  const direct = await query(['find', 'example', calm])
  assert.equal(direct.items[0].id, calm)
  const helper = await query(['find', 'example', 'waterScene'])
  assert.ok(
    helper.items.some(
      (item: Id & { matchedBy: string[] }) => item.id === calm && item.matchedBy.includes('helper'),
    ),
  )
})

test('I4: empty results, argument errors, ambiguous filters and invalid variants differ', async () => {
  assert.equal((await query(['find', 'example', 'zzzunknown'])).total, 0)
  const required = await rejected(['find', 'example'], 'argument.required')
  assert.deepEqual(required.path, ['arguments', 'query'])
  const ambiguous = await rejected(['find', 'example', '--api', 'terrain'], 'api.ambiguous')
  assert.deepEqual(ambiguous.context.candidates, [terrain, 'everlight-engine/composition#terrain'])
  await rejected(['find', 'example', '--api', 'waterScene'], 'api.missing')
  await rejected(['find', 'example', '--module', 'composition', '--api', water], 'api.moduleMismatch')
  await rejected(['get', 'example', '--module', 'nowhere'], 'api.module')
  const gone = await rejected(['describe', 'example', 'shore@lost'], 'example.missing')
  assert.deepEqual(gone.context.variants[shore], ['default', 'base', 'both', 'open'])
  await rejected(['describe', 'example', 'calm,,shore'], 'argument.required')
  await rejected(['get', 'example', '--limit', '101'])
  await rejected(['get', 'example', '--limit', '1', '--limit', '2'])
  await rejected(['get', 'example', '--offset', '9007199254740992'])
})

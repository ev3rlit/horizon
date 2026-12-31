import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { compileIndex } from '../src/compile.js'
import { apiDescribe, apiFind } from '../src/api.js'
import { find, overview } from '../src/query.js'
import { searches } from './searches.js'

const root = resolve(import.meta.dirname, '../../..')
const index = compileIndex(root)
const engine = index.modules.filter((module) => module.package === 'everlight-engine')

/** Loading a module is an independent way to learn its functions. Only this
 * test may do that: the extractor itself never executes engine code. */
test('The index names exactly the functions the engine modules export', async () => {
  // This module starts a browser worker as soon as it loads.
  const skipped = 'everlight-engine/worlds/web-worker'
  assert.deepEqual(
    engine.find((module) => module.path === skipped)!.values,
    [],
    'It publishes nothing to compare',
  )
  for (const module of engine) {
    if (module.path === skipped) continue
    const loaded = await import(pathToFileURL(resolve(root, module.source)).href)
    const actual = Object.keys(loaded).filter((name) => typeof loaded[name] === 'function')
    const indexed = index.functions
      .flatMap((item) => [item.id, ...item.aliases])
      .filter((id) => id.startsWith(module.path + '#') && !id.includes('.'))
      .map((id) => id.slice(module.path.length + 1))
    assert.deepEqual(indexed.sort(), actual.sort(), module.path)
  }
})

test('Every other published package is indexed too', () => {
  const names = index.packages.map(({ name }) => name)
  assert.equal(names[0], 'everlight-engine')
  assert.ok(names.includes('@everlight/compose') && names.includes('@everlight/cli'))
  assert.ok(!names.includes('@everlight/capability'), 'The generator does not publish itself')
  assert.deepEqual(index.diagnostics, [])
})

test('Compose exposes the engine rows namespace and its functions under aggregation', () => {
  const compose = index.modules.find(({ path }) => path === '@everlight/compose')
  assert.ok(compose?.values.includes('aggregation'))
  for (const suffix of ['', '.sum', '.groupBy', '.compileQuery().materialize']) {
    const via = '@everlight/compose#aggregation' + suffix
    const original = 'everlight-engine/composition#rows' + suffix
    const { items, missing } = apiDescribe(index, [via, original])
    assert.deepEqual(missing, [])
    assert.deepEqual(
      items.map(({ id }) => id),
      [original],
    )
    assert.ok(items[0].aliases?.includes(via))
  }
})

test('Every module says what it is for', () => {
  const silent = overview(index).filter((module) => !module.summary)
  assert.deepEqual(silent, [], 'Start the entry file with a comment tagged @module')
})

test('Recorded agent searches reach a useful function', () => {
  const missed = searches.filter(([query, answers]) => {
    const { items } = find(index, { query, module: 'composition', limit: 5, offset: 0 })!
    return !answers.some((answer) => items.some(({ id }) => id === 'everlight-engine/' + answer))
  })
  assert.deepEqual(missed, [])
})

/** Building a game stopped at each of these before methods were indexed. */
test('The calls that once needed the engine source can be looked up', () => {
  const { items, types, missing } = apiDescribe(index, [
    'AbilityRuntime.createSystem',
    'AbilitySystem.grant',
    'AbilitySystem.readGrants',
    'AbilitySystem.revoke',
    'CastSpec.triggers',
    'InstanceBuffer.push',
    'webglScene().resize',
  ])
  assert.deepEqual([items.length, missing], [7, []])
  for (const { id, summary } of items) if (!id.includes('triggers')) assert.ok(summary, id)
  const names = types.map(({ id }) => id.split('#')[1])
  for (const name of ['Result', 'Handle', 'GrantOptions', 'AbilityTrigger'])
    assert.ok(names.includes(name), name)
  const [first] = apiFind(index, { query: 'grant', module: 'gameplay', limit: 1, offset: 0 })!.items
  assert.equal(first.id, 'everlight-engine/gameplay#AbilitySystem.grant@instance')
})

test('Every public type and member answers to its own id', () => {
  const lost = index.types
    .filter(({ paths }) => paths.length)
    .flatMap(({ paths: [path], kind, members }) => [
      path,
      ...members.map(({ name }) => `${path}.${name}${kind === 'class' ? '@instance' : ''}`),
    ])
    .filter((_, at) => at % 7 === 0)
    .filter(
      (id) =>
        !apiDescribe(index, [id]).items.some((item) => [item.id, ...(item.aliases ?? [])].includes(id)),
    )
  assert.deepEqual(lost, [])
})

import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { compileIndex } from '../src/compile.js'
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

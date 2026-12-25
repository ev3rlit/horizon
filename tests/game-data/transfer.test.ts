import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { openCatalogs, byKey, follow } from '../../packages/engine/src/game-data'

function load(t: TestContext, config: string) {
  const dir = mkdtempSync(join(tmpdir(), 'everlight-sdk-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const binary = resolve(
    'artifacts/game-data',
    process.platform === 'win32' ? 'everlight-data.exe' : 'everlight-data',
  )
  const output = join(dir, 'from go.json')
  const report = execFileSync(
    binary,
    ['bundle', '--config', config, '--output', output, '--format', 'json'],
    { encoding: 'utf8' },
  )
  assert.equal(JSON.parse(report).IsValid, true)
  return openCatalogs(JSON.parse(readFileSync(output, 'utf8')))
}

test('A real Go-to-TS transfer retains precise prices, enum names, defaults and both directions of a cycle', (t) => {
  for (const syntax of ['yaml', 'json']) {
    const db = load(t, 'tools/game-data/examples/' + syntax + '/game-data.yaml')
    const items = db.collection('items')
    const egg = items.get('egg')
    const gold = items.get('golden_egg')
    assert.equal(gold.price, '9007199254740993')
    assert.equal(gold.enabled, true)
    assert.equal(gold.rarity, 'Rare')
    assert.equal(egg.enabled, false)
    assert.equal(db.one(follow(byKey('items', 'egg'), 'Children', 'Parent')), egg)
    assert.equal(db.related(gold, 'Parent')[0], egg)
    assert.equal(items.find('rarity', 'Rare')[0], gold)
    assert.ok(Object.isFrozen(gold.names))
  }
})

test('Concrete, abstract, interface and nested references share row identity across an SDK boundary', (t) => {
  const db = load(t, 'tools/game-data/examples/modeling/game-data.yaml')
  const hammer = db.collection('tools').get('hammer')
  const wood = db.collection('supplies').get('wood')
  const bundle = hammer.bundle as { costs: object[]; alternatives: Record<string, object> }
  assert.equal(db.collection('namedEntries').get('hammer'), hammer)
  assert.equal(db.collection('entries').get('hammer'), hammer)
  assert.equal(db.related(bundle.costs[0], 'Payment')[0], wood)
  assert.deepEqual(db.related(bundle.alternatives.wood, 'Payment'), [])
  assert.deepEqual(db.query(follow(byKey('selections', 1), 'Options')), [hammer, wood])
  assert.equal(db.related(hammer, 'Selections')[0], db.collection('selections').get(1))
  assert.equal(db.collection('entries').find('label', 'Basic').length, 3)
})

test('An existing farm project can be bundled directly from declaration YAML without a .NET host', (t) => {
  const db = load(t, 'tools/game-data/examples/unity/game-data.declaration-yaml.yaml')
  assert.equal(db.collection('chickens').count, 2)
  assert.ok(db.collections.length > 3)
})

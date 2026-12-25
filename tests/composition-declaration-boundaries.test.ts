import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import {
  asIssue,
  attempt,
  causedBy,
  compileGame,
  compileGameResult,
  component,
  cue,
  entity,
  err,
  event,
  game,
  increment,
  issue,
  readIssue,
  rule,
  seconds,
  when,
  type EngineIssue,
  type GameInput,
  type Result,
} from '../packages/engine/src/composition'
import { declarationWriter } from '../packages/engine/src/authoring'
import { checkTree } from '../packages/engine/src/declarations'
import { compileClock, clock, instant } from '../packages/engine/src/chrono'
import { openCatalogs, rows } from '../packages/engine/src/game-data'
import { defineWorld } from '../packages/engine/src/world'
import { readFileSync } from 'node:fs'

const route = () =>
  game(
    entity('Ski', component('distance', 0), rule('run', when(event('move'), increment('distance', 1)))),
  )
function failure(result: Result<unknown>, code: string, path: (string | number)[]) {
  assert.ok(!result.ok)
  assert.equal(result.error.code, code)
  assert.equal(result.error.phase, 'validation')
  assert.deepEqual(result.error.path, path)
  assert.deepEqual(readIssue(JSON.parse(JSON.stringify(result.error))), result.error)
  return result.error
}
test('The compiler and writer reject accessor fields without triggering the getters', () => {
  let count = 0
  const doc = route()
  const row = doc.entities[0].components[0]
  Object.defineProperty(row, 'id', {
    enumerable: true,
    get() {
      count++
      return 'distance'
    },
  })
  const compiled = compileGameResult(doc)
  assert.equal(count, 0)
  for (const result of [compiled, declarationWriter('json')(doc), declarationWriter('yaml')(doc)])
    failure(result, 'declaration.value', ['entities', 0, 'components', 0, 'id'])
  assert.equal(count, 0)
})

test('Validation and export agree on deep, cyclic, sparse, hidden and otherwise lossy data', () => {
  const loop: any[] = []
  loop.push(loop)
  const marked = Object.assign([], { [Symbol('tag')]: true })
  const sparse = new Array(2)
  sparse[1] = 5
  const key = Object.create(null)
  Object.defineProperty(key, '__proto__', { value: 1, enumerable: true })
  const cases: [unknown, string, (string | number)[]][] = [
    [loop, 'declaration.cycle', [0]],
    [Object.defineProperty({}, 'hidden', { value: 1 }), 'declaration.value', ['hidden']],
    [Object.assign([0], { extra: 2 }), 'declaration.value', ['extra']],
    [key, 'declaration.value', ['__proto__']],
    [marked, 'declaration.value', []],
    [sparse, 'declaration.value', [0]],
    [new Array(2), 'declaration.value', [0]],
    [new Date(), 'declaration.value', []],
    [Object.assign(Object.create({ id: 1 }), { k: 1 }), 'declaration.value', []],
    [
      Array.from({ length: 65 }).reduce<unknown>((child) => [child], 'end'),
      'declaration.limit',
      Array(64).fill(0),
    ],
  ]
  for (const [value, code, path] of cases) {
    const source = { ...route(), entities: value }
    for (const result of [compileGameResult(source), declarationWriter('json')(source)])
      failure(result, code, ['entities', ...path])
  }
  assert.throws(() => checkTree(new Array(0xffffffff)), RangeError)
})

test('Acyclic references, frozen null-prototype objects and repeated edges keep their occurrence budgets', () => {
  const node = Object.freeze(Object.assign(Object.create(null), { n: 3 }))
  checkTree([node, node], 5, 2)
  assert.throws(() => checkTree([node, node], 4, 2), RangeError)
  assert.throws(() => checkTree([node, node], 5, 1), RangeError)
  const ir = route()
  const source = Object.freeze(Object.assign(Object.create(null), ir))
  assert.deepEqual(compileGame(source).ir, ir)
  assert.equal(declarationWriter('yaml')(source).ok, true)
})

test('Replay input rejects a getter and a hole before schema access, at an absolute path', () => {
  const plan = compileGame(route())
  let count = 0
  const row = cue(seconds(1), 'move')
  Object.defineProperty(row, 'event', {
    enumerable: true,
    get() {
      count++
      return 'move'
    },
  })
  for (const [inputs, path] of [
    [[row], ['inputs', 0, 'event']],
    [new Array<GameInput>(1), ['inputs', 0]],
  ] as const) {
    const result = plan.tryCreate({ inputs })
    assert.equal(count, 0)
    assert.equal(failure(result, 'declaration.value', [...path]).context.committed, false)
  }
  const invalid = [cue(seconds(1), 'move', Infinity), cue(seconds(2), 'move', NaN)]
  const details = failure(plan.tryPrepare({ inputs: invalid }), 'schema.invalid', ['inputs', 0, 'value'])
  assert.equal((details.context.issues as unknown[]).length, 2)
})

test('Issue validation never calls accessors, mutates host data or loops while joining causes', () => {
  const plain = JSON.parse(JSON.stringify(issue('room.denied')))
  let calls = 0
  const injected = Object.defineProperty({ ...plain }, 'code', {
    enumerable: true,
    get() {
      calls++
      return 'spoofed'
    },
  })
  assert.throws(() => err(injected))
  assert.equal(calls, 0)
  const join = (a: EngineIssue, b: EngineIssue) =>
    runInNewContext('causedBy(a,b)', { causedBy, a, b }, { timeout: 80 })
  const cycle = { ...plain }
  cycle.cause = cycle
  for (const [a, b] of [
    [cycle, plain],
    [plain, cycle],
  ]) {
    const invalid = join(a, b)
    assert.equal(invalid.kind, 'invariant')
    assert.equal(invalid.code, 'engine.invalidCause')
    assert.deepEqual(readIssue(invalid), invalid)
  }
  const joined = causedBy(plain, plain)
  assert.deepEqual(joined.cause, plain)
  assert.equal(Object.isFrozen(plain), false)
  assert.ok(Object.isFrozen(joined.cause?.context))
  plain.context.source = 'edit'
  assert.deepEqual(joined.context, {})
  assert.deepEqual(joined.cause?.context, {})
})

test('Clocks, in-memory worlds, catalog tables and table queries validate before reading a field', () => {
  const sky = clock(instant('2026-12-20T09:00:00Z'))
  const table = () => JSON.parse(readFileSync('works/data/catalog.json', 'utf8'))
  const world = () => JSON.parse(readFileSync('examples/studio/worlds/01-boreal.json', 'utf8'))
  let calls = 0
  const getter = <T extends object>(value: T, key: keyof T) => {
    const copy = { ...value }
    const data = copy[key]
    return Object.defineProperty(copy, key, {
      enumerable: true,
      get() {
        calls++
        return data
      },
    })
  }
  const catalogs = openCatalogs(table())
  const query = rows('works')
  for (const [read, path] of [
    [() => compileClock(getter(sky, 'origin')), ['origin']],
    [() => defineWorld(getter(world(), 'name')), ['name']],
    [() => defineWorld(getter(world(), 'simulation')), ['simulation']],
    [() => openCatalogs(getter(table(), 'collections')), ['collections']],
    [() => openCatalogs(getter(table(), 'rows')), ['rows']],
    [
      () => {
        const input = table()
        input.rows[2] = getter(input.rows[2], 'id')
        return openCatalogs(input)
      },
      ['rows', 2, 'id'],
    ],
    [() => catalogs.query(getter(query, 'select')), ['select']],
  ] as const) {
    const result = attempt<unknown>(read)
    assert.equal(calls, 0)
    failure(result, 'declaration.value', [...path])
  }
})

test('Two large catalog rows use separate budgets and every row keeps the same depth limit', () => {
  const data = {
    format: 'everlight.game-data/1',
    schemaVersion: 1,
    rows: [
      { id: 'north', list: Array(126000).fill('wood') },
      { id: 'south', list: Array(126000).fill('coal') },
    ],
    links: [],
    collections: { stock: { key: ['id'], rows: [0, 1], indexes: [] } },
  }
  const result = openCatalogs(data).query(rows('stock'))
  assert.equal(result.length, 2)
  assert.equal((result[1].list as string[]).length, 126000)
  data.rows[1].list = new Array(250000).fill(1)
  failure(
    attempt(() => openCatalogs(data)),
    'declaration.limit',
    ['rows', 1, 'list'],
  )
})

test('Issue options and the thrown object are not executable, including validator brand accessors', () => {
  let calls = 0
  const trap = {
    enumerable: true,
    get() {
      calls++
      return []
    },
  }
  assert.throws(() => issue('device.gone', Object.defineProperty({}, 'path', trap)))
  const fake = Object.defineProperty({}, '_zod', trap)
  assert.equal(asIssue(fake).code, 'engine.failed')
  assert.equal(calls, 0)
})

test('Causal chains preserve both orders up to 56 entries and return valid data when the combined limit is exceeded', () => {
  const build = (length: number) =>
    Array.from({ length: length - 1 }).reduce<EngineIssue>(
      (current, _, i) => issue('recover.' + i, { cause: current }),
      issue('start'),
    )
  const joined = causedBy(build(31), build(25))
  const codes: string[] = []
  for (let part: EngineIssue | undefined = joined; part; part = part.cause) codes.push(part.code)
  assert.equal(codes.length, 56)
  assert.deepEqual(
    [codes[0], codes[30], codes[31], codes[55]],
    ['recover.29', 'start', 'recover.23', 'start'],
  )
  const deep = causedBy(joined, issue('last'))
  assert.equal(deep.code, 'engine.causeDepth')
  assert.equal(deep.context.depth, 57)
  const context = { labels: Array(126000).fill(0) }
  const large = causedBy(issue('table.read', { context }), issue('table.recover', { context }))
  assert.equal(large.code, 'engine.causeLimit')
  assert.deepEqual(large.context, { code: 'table.read', cause: 'table.recover' })
  assert.deepEqual(readIssue(JSON.parse(JSON.stringify(large))), large)
})

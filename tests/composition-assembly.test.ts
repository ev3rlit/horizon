import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import {
  asIssue,
  batchResult,
  component,
  composeResult,
  compileGameResult,
  defineFeatureResult,
  emit,
  entity,
  entityResult,
  err,
  event,
  flatMap,
  frequency,
  game,
  gameResult,
  increment,
  issue,
  library,
  matching,
  message,
  ok,
  override,
  payload,
  pipe,
  ref,
  relation,
  rule,
  seed,
  system,
  systemResult,
  when,
  worldResult,
  type EngineIssue,
  type Result,
  type Game,
} from '../packages/engine/src/composition'
import { command, domainResult, integerInput } from '../packages/engine/src/domains'
import {
  compileNetworkResult,
  grant,
  networkResult,
  replica,
  replicate,
  serverOnly,
} from '../packages/engine/src/network'

function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function problem(r: Result<unknown>, code: string) {
  if (r.ok) assert.fail('expected ' + code)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  return r.error
}
const stock = ref('Crate', 'stock')
const parts = entityResult('Crate', component('stock', 2))
const update = systemResult(
  'Supply',
  matching('stock'),
  when(event('load'), increment('stock', payload())),
)
const bundle = gameResult(parts, update)

test('Entities, systems, batches, domains and a server compose without extracting intermediate successful values', () => {
  const groups = composeResult(
    parts,
    ok([system('Sale', matching('stock'), when(event('sell'), increment('stock', -1)))]),
  )
  const merged = gameResult(groups, update)
  const run = value(pipe(merged, flatMap(compileGameResult))).create()
  const buffer = value(run.eventBuffer())
  const orders = batchResult(message('load', 3), ok(message('sell')), ok([message('load', 4)]))
  value(buffer.append(value(orders)))
  assert.equal(value(buffer.drain()).items.length, 3)
  assert.equal(run.read(stock), 8)
  const station = domainResult(bundle, command('supply', 'load', 'Crate', 1, integerInput(1, 3)))
  const net = networkResult(station, replicate(stock, serverOnly()), grant('Jo', 'supply'))
  const host = value(pipe(net, flatMap(compileNetworkResult))).server('storage')
  const jo = replica('Jo')
  value(jo.accept(value(host.join('Jo'))))
  const delivery = value(jo.act('supply', 3))
  assert.ok(value(host.receive('Jo', delivery)).result.ok)
  assert.equal(host.read(stock), 5)
  const world = JSON.parse(readFileSync('examples/studio/worlds/01-boreal.json', 'utf8'))
  const combined = value(worldResult('Storage', world, bundle))
  assert.ok(combined.simulation!.game.entities.some((e) => e.id === 'Crate'))
  host.dispose()
  run.dispose()
})

test('Recomposition preserves order, templates and schema ownership. A wrong frequency is data before compilation', () => {
  const original = entity('Crate', component('stock', 2), component('space', 6))
  const modified = value(entityResult('Crate', ok(original), override(component('stock', 5))))
  assert.deepEqual(
    modified.components.map((c) => c.id),
    ['stock', 'space'],
  )
  assert.deepEqual(original.components[0], component('stock', 2))
  const plan = value(gameResult(bundle, override(modified)))
  modified.components.splice(0)
  assert.equal(plan.entities[0].components.length, 2)
  const malformed = entityResult('Shelf', when(frequency(0), emit('restock')))
  const failure = problem(malformed, 'schema.invalid')
  assert.deepEqual(failure.path, ['rules', 0, 'trigger', 'count'])
  assert.equal(failure.phase, 'validation')
  assert.deepEqual(
    problem(gameResult(entity('Shelf', when(frequency(0), emit('restock')))), 'schema.invalid').path,
    ['entities', 0, 'rules', 0, 'trigger', 'count'],
  )
  const badSystem = systemResult('Shelf', [], when(frequency(1), emit('restock')))
  assert.deepEqual(problem(badSystem, 'schema.invalid').path, ['query'])
  assert.deepEqual(
    problem(gameResult(badSystem), 'schema.invalid'),
    problem(badSystem, 'schema.invalid'),
  )
  const missing = gameResult(entity('Shelf', when(event('run'), increment('weight', 1))))
  assert.ok(missing.ok)
  assert.equal(pipe(missing, flatMap(compileGameResult)).ok, false)
})

test('Conflicts identify the part and member. Throwing callers observe the same code with their original message', () => {
  const same = component('stock', 2)
  const base = entity('Base', same)
  const named = rule('daily', when(event('tick'), emit('bell')))
  const direct = entityResult('Depot', same, same)
  const fault = problem(direct, 'composition.duplicate')
  assert.deepEqual(fault.path, ['parts', 1, 'id'])
  assert.deepEqual(fault.context, { entity: 'Depot', group: 'components', id: 'stock' })
  assert.throws(
    () => entity('Depot', same, same),
    (e) => {
      assert.deepEqual(asIssue(e), fault)
      return /중복/.test(String(e))
    },
  )
  const failed: [Result<unknown>, string, (number | string)[], string][] = [
    [
      entityResult('Depot', same, base),
      'composition.duplicate',
      ['parts', 1, 'components', 0, 'id'],
      'components',
    ],
    [entityResult('Depot', named, named), 'composition.duplicate', ['parts', 1, 'id'], 'rules'],
    [entityResult('Depot', override(named)), 'composition.missing', ['parts', 0, 'item', 'id'], 'rules'],
    [
      entityResult('Depot', override(relation('rack', 'Other'))),
      'composition.missing',
      ['parts', 0, 'item', 'id'],
      'relations',
    ],
    [gameResult(override(base)), 'composition.missing', ['parts', 0, 'item', 'id'], 'entities'],
    [
      gameResult(base, base, override(base)),
      'composition.ambiguous',
      ['parts', 2, 'item', 'id'],
      'entities',
    ],
    [gameResult(override(value(update))), 'composition.missing', ['parts', 0, 'item', 'id'], 'systems'],
    [worldResult('Storm', seed(1), seed(2)), 'composition.duplicate', ['parts', 1, 'id'], 'sections'],
  ]
  for (const [result, code, path, group] of failed) {
    const error = problem(result, code)
    assert.deepEqual(error.path, path)
    assert.equal(error.context.group, group)
  }
})

test('The first failure propagates unchanged through fragments, features and all host assemblies', () => {
  const original = issue('cargo.locked', {
    kind: 'rejection',
    phase: 'compile',
    path: ['cargo', 1],
    context: { source: 'weather' },
    cause: issue('sea.closed', { phase: 'validation' }),
  })
  const first = err(original)
  const other = err(issue('other'))
  const cargo = entityResult('Depot', first, other)
  const harbor = gameResult([parts, cargo], other)
  const area = domainResult(harbor)
  const network = networkResult(area, replicate(stock, serverOnly()))
  const local = worldResult('Harbor', harbor)
  for (const result of [
    cargo,
    harbor,
    area,
    network,
    local,
    composeResult(first, other),
    batchResult(first),
  ])
    assert.deepEqual(problem(result, 'cargo.locked'), original)
  let calls = 0
  const features = library({
    harbor: defineFeatureResult(z.strictObject({}), () => {
      calls++
      return harbor
    }),
  })
  const failed = features.expandResult({ version: 1, compose: [{ use: 'harbor', options: {} }] })
  assert.deepEqual(problem(failed, 'feature.expand').cause, original)
  assert.equal(calls, 1)
  const translated: EngineIssue = { ...original, message: 'Closed during storm' }
  assert.deepEqual(
    problem(gameResult(JSON.parse(JSON.stringify(err(translated)))), 'cargo.locked'),
    translated,
  )
  assert.ok(!JSON.stringify(failed).includes('stack'))
})

test('Reject invalid envelopes and non-data arguments before reading accessors', () => {
  let calls = 0
  const hidden = {
    get kind() {
      calls++
      return 'entity'
    },
    id: 'Bad',
    components: [],
    rules: [],
  }
  const fake = {
    get ok() {
      calls++
      return true
    },
    value: entity('Bad'),
  }
  const group = [entity('B')]
  Object.defineProperty(group, 0, {
    get() {
      calls++
      return entity('X')
    },
  })
  const fakeQuery = ['count']
  Object.defineProperty(fakeQuery, 0, {
    get() {
      calls++
      return 'count'
    },
  })
  for (const input of [hidden, fake, group]) {
    const rejected = gameResult(input as never)
    problem(rejected, 'declaration.value')
  }
  problem(systemResult('Store', fakeQuery, when(event('tick'), emit('bell'))), 'declaration.value')
  for (const input of [
    { ok: false, error: 1 },
    { ok: true },
    { ok: 'true', value: entity('X') },
    { ok: true, value: entity('X'), extra: 1 },
  ]) {
    const rejected = gameResult(input as never)
    assert.deepEqual(problem(rejected, 'composition.result').path, ['parts', 0])
  }
  assert.equal(calls, 0)
})

test('Ordinary inputs, result wrappers and different associations lower to one serializable game', () => {
  const a = entity('A'),
    b = entity('B'),
    c = entity('C')
  const raw: Game = game(a, b, c)
  assert.deepEqual(value(gameResult(a, ok(b), [ok(c)])), raw)
  assert.deepEqual(value(gameResult(gameResult(a, b), c)), raw)
  assert.deepEqual(value(gameResult(ok(a), gameResult(b, c))), raw)
  assert.deepEqual(value(gameResult(composeResult(ok([a, b]), c))), raw)
  assert.deepEqual(value(gameResult(composeResult(), ok([a, b, c]), composeResult())), raw)
  if (false) {
    // @ts-expect-error A component belongs to an entity.
    gameResult(ok(component('notAnEntity', 2)))
    // @ts-expect-error A rule cannot be inserted as a network field.
    networkResult(ok(when(event('ping'), emit('pong'))))
  }
})

test('A rejected fragment precedes an invalid later value, even inside a group. Data in nested options stays opaque', () => {
  const denial = err(
    issue('weather.closed', { kind: 'rejection', phase: 'validation', context: { storm: 4 } }),
  )
  let calls = 0
  const late = {
    get kind() {
      calls++
      return 'entity'
    },
  }
  for (const result of [
    gameResult(denial, late as never),
    gameResult([denial, late as never]),
    domainResult(denial, late as never),
  ]) {
    assert.equal(problem(result, 'weather.closed'), denial.error)
  }
  assert.equal(calls, 0)
  const data = { kind: 'plugin', options: { ok: false, error: { secret: 1 } } }
  assert.deepEqual(value(composeResult(data, ok([data]))), [data, data])
  const wrong = { ok: false, error: 'wrong' }
  assert.deepEqual(
    problem(gameResult(ok([entity('X'), entity('Y')]), [wrong as never]), 'composition.result').path,
    ['parts', 1, 0],
  )
})

test('Filtering bindings and host-only parts must not renumber the failing game fragment', () => {
  const missing = override(entity('Absent'))
  const template = JSON.parse(readFileSync('examples/studio/worlds/01-boreal.json', 'utf8'))
  const commands = command('load', 'fill', 'Crate')
  for (const attempt of [
    worldResult('Yard', template, missing),
    domainResult(commands, missing),
    networkResult(replicate(stock, serverOnly()), missing),
  ]) {
    assert.deepEqual(problem(attempt, 'composition.missing').path, ['parts', 1, 'item', 'id'])
  }
})

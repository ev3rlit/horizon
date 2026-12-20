import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { stringify } from 'yaml'
import {
  component,
  entity,
  entityResult,
  emit,
  event,
  game,
  increment,
  relation,
  rule,
  when,
  override,
} from '../../../src/engine/composition/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/cli.js'
import { localEnvironment } from '../src/node.js'
import { cli, processRun } from './process.js'
import { project } from './sessions.js'

const stock = component('stock', 2)
const sell = rule('sell', when(event('sale'), increment('stock', -1)))
const look = rule('inspect', when(event('open'), emit('stock', 1)))
const base = entity('Cart', stock, component('sold', 0), relation('near', 'Home'), sell, look)
const saveBase = JSON.stringify(base)
const describe = ['validate', 'entity', '--stdin']
const asJson = (input: unknown) => JSON.stringify(input, null, 2)
const yaml = (input: unknown) =>
  '\uFEFF# 🪵 트럭\r\n' + stringify(input, { aliasDuplicateObjects: false }).replaceAll('\n', '\r\n')
const span = (raw: string, item: { start: { offset: number }; end: { offset: number } }) =>
  raw.slice(item.start.offset, item.end.offset)

test('unlinked entity templates are composable, validate locally and re-enter a playable game', async (t) => {
  const { dir, call, flags } = await project(t)
  const parts = [
    component('stock', 2),
    relation('near', 'Home'),
    sell,
    entity('Display', component('sold', 0), look),
  ]
  await writeFile(join(dir, 'parts.yaml'), yaml(parts))
  const fresh = call(['create', 'entity', 'Cart']).value
  const args = ['compose', 'entity', 'Cart', '--stdin', '--with', 'parts.yaml']
  const response = call([...args, '--read-only', '--request-id', 'merge'], 0, asJson(fresh))
  const assembled = entity('Cart', fresh, ...parts)
  assert.deepEqual(response.value, assembled)
  assert.deepEqual(assembled, {
    ...base,
    bases: ['Display'],
    templates: { Display: { components: ['sold'] } },
  })
  const registry = createRegistry()
  const direct = await execute(
    parseArgv([...args, ...flags], registry, 'merge').command,
    { ...localEnvironment(dir), stdin: async () => asJson(fresh) },
    registry,
  )
  assert.deepEqual(direct, response)
  const report = call(describe, 0, asJson(assembled)).value
  assert.deepEqual(report, { valid: true, id: 'Cart', components: 2, relations: 1, rules: 2 })
  const pass = processRun([...describe, '--pass-through', ...flags], asJson(assembled))
  assert.equal(pass.status, 0, pass.stderr)
  assert.deepEqual(JSON.parse(pass.stdout), assembled)
  await writeFile(join(dir, 'home.json'), asJson(entity('Home')))
  const joined = call(['compose', 'game', '--stdin', '--with', 'home.json'], 0, pass.stdout)
  assert.deepEqual(joined.value, game(assembled, entity('Home')))
  assert.deepEqual(joined.value.templates, assembled.templates)
  assert.deepEqual(joined.value.entities[0].bases, ['Display'])
  await writeFile(join(dir, 'orders.json'), asJson([{ at: 0, event: 'sale', value: 1 }]))
  const state = call(['simulate', 'game', '--stdin', '--replay', 'orders.json'], 0, asJson(joined.value))
    .value.state
  assert.equal(state.values['Cart.stock'], 1)
  for (const key of ['entity', 'entity-part', 'entity-replacement'])
    assert.ok(call(['get', 'schema', key]).value)
})

test('overrides retain named rule order, change relations and values, and never edit the template', async (t) => {
  const { dir, call } = await project(t)
  const path = join(dir, 'cart.json')
  await writeFile(path, saveBase)
  const replacements = [
    component('stock', 15),
    relation('near', 'Lake'),
    rule('sell', when(event('sale'), increment('stock', -3))),
  ] as const
  const args = ['override', 'entity', 'Kiosk', '-f', 'cart.json', '--with', '-', '--read-only']
  const result = call(args, 0, yaml(replacements)).value
  assert.deepEqual(
    result,
    unwrap(
      entityResult(
        'Kiosk',
        base,
        override(replacements[0]),
        override(replacements[1]),
        override(replacements[2]),
      ),
    ),
  )
  assert.deepEqual(
    result.rules.map((item) => item.id),
    ['sell', 'inspect'],
  )
  assert.deepEqual(
    result.components.map((item) => item.id),
    ['stock', 'sold'],
  )
  const one = call(args, 0, asJson(replacements[0])).value
  assert.equal(one.components[0].initial, 15)
  assert.deepEqual(one.rules, base.rules)
  const identity = call(['compose', 'entity', 'Cart', '-f', 'cart.json', '--with', '-'], 0, '[]').value
  assert.deepEqual(identity, base)
  assert.equal(await readFile(path, 'utf8'), saveBase)
})

test('the engine reports original flat indices while CLI ranges select the actual array or template field', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'base.json'), saveBase)
  const args = ['entity', 'Cart', '-f', 'base.json', '--with', '-']
  const duplicate = entity('Extra', stock)
  const right = [component('cost', 1), duplicate]
  const text = yaml(right)
  const error = call(['compose', ...args], 1, text)
  const first = entityResult('Cart', base, right)
  assert.ok(!first.ok)
  assert.deepEqual(error.error, first.error)
  assert.equal(error.error.code, 'composition.duplicate')
  assert.deepEqual(error.error.path, ['parts', 2, 'components', 0, 'id'])
  assert.deepEqual(error.locations[0].source, [1, 'components', 0, 'id'])
  assert.equal(error.locations[0].file, '-')
  assert.equal(span(text, error.locations[0]), 'stock')
  const broken = asJson([component('sold', 8), component('absent', 1)])
  const missing = call(['override', ...args], 1, broken)
  assert.equal(missing.error.code, 'composition.missing')
  assert.deepEqual(missing.error.path, ['parts', 2, 'item', 'id'])
  assert.deepEqual(missing.locations[0].source, [1, 'id'])
  assert.equal(span(broken, missing.locations[0]), '"absent"')
  const invalid = call(['override', ...args], 1, asJson(when(event('sale'), emit('wrong'))))
  assert.equal(invalid.error.code, 'schema.invalid')
  assert.deepEqual(invalid.error.path, ['id'])
  assert.deepEqual(invalid.locations[0].source, [])
})

test('base and option problems retain ownership and reject before reading the second input', async (t) => {
  const { dir, call } = await project(t)
  const bad = { ...base, rules: [sell, sell] }
  await writeFile(join(dir, 'repeated.yaml'), yaml(bad))
  const invalid = call(['compose', 'entity', 'Cart', '-f', 'repeated.yaml', '--with', 'missing.json'], 1)
  assert.equal(invalid.error.code, 'composition.duplicate')
  assert.equal(invalid.locations[0].file, 'repeated.yaml')
  assert.deepEqual(invalid.locations[0].source, ['rules', 1, 'id'])
  const template = call(describe, 1, yaml(bad))
  assert.deepEqual(template.error, invalid.error)
  const damaged = asJson({ ...base, components: [{ ...stock, initial: 'two' }] })
  const wrong = call(describe, 1, damaged)
  assert.deepEqual(wrong.locations[0].source, ['components', 0, 'initial'])
  assert.equal(span(damaged, wrong.locations[0]), '"two"')
  const id = cli(
    ['create', 'entity', 'Ada', '--with', 'traveller', '--stdin'],
    1,
    'id: Bo\nheat: 21\npace: 2',
  )
  assert.equal(id.error.code, 'entity.identity')
  assert.deepEqual(id.locations[0].source, ['id'])
})

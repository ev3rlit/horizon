import assert from 'node:assert/strict'
import test from 'node:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { array, map } from '../../../src/engine/collections.js'
import { map as mapResult, ok } from '../../../src/engine/result.js'
import {
  component,
  entity,
  game,
  property,
  ref,
  restoreGame,
  struct,
  values,
} from '../../../src/engine/composition/index.js'
import { fragment, invokeFragment } from './fragments.js'
import { opening } from './model-session.js'
import { pin } from './sessions.js'

const modifier = struct(
  property('name', { type: 'string', minLength: 1 }),
  property('amount', { type: 'number' }),
)
const bounded = ['--default', '[]', '--max-length', '2']
const list = ['create', 'array', '--stdin', '--unique-by', 'name', ...bounded]
const table = ['create', 'map', '--key', '{"type":"integer"}', '--unique-values', '--stdin', ...bounded]
const label = { type: 'string' } as const
const options = { default: [], maxLength: 2 }
const mods = array(modifier, { ...options, uniqueBy: 'name' })
const shortcuts = map({ type: 'integer' }, label, { ...options, uniqueValues: true })
const inventory = component(
  'Stock',
  struct(property('modifiers', mods), property('shortcuts', shortcuts)),
)
const sword = entity('Sword', inventory)
const stock = game(sword, entity('Shield', inventory))

test('compose arrays and typed maps through properties, structs and the same entity schema', async () => {
  const arrayType = await fragment(list, { '-': modifier })
  const mapType = await fragment(table, { '-': label })
  assert.deepEqual(arrayType, mods)
  assert.deepEqual(mapType, shortcuts)
  const fields = await Promise.all(
    [
      ['modifiers', arrayType],
      ['shortcuts', mapType],
    ].map(([name, type]) => fragment(['create', 'property', String(name), '--stdin'], { '-': type })),
  )
  const type = await fragment(['create', 'struct', '--stdin'], { '-': fields })
  const stored = await fragment(['create', 'component', 'Stock', '--type', '-'], { '-': type })
  assert.deepEqual(stored, inventory)
  const placed = await fragment(['compose', 'entity', 'Sword', '--stdin', '--with', 'stock.json'], {
    '-': entity('Sword'),
    'stock.json': stored,
  })
  assert.deepEqual(placed, sword)
  const checked = mapResult((v: typeof shortcuts) => v.maxLength)(ok(shortcuts))
  assert.equal(checked.ok, true)
  assert.equal(checked.value, 2)
})

test('the engine orders integer keys, preserves modifier order, and rejects bad keys and duplicates atomically', async (t) => {
  const { run, dir, session, content } = await opening(t)
  const fields = {
    modifiers: await fragment(list, { '-': modifier }),
    shortcuts: await fragment(table, { '-': label }),
  }
  const stockType = await fragment(['create', 'component', 'Stock', '--type', '-'], {
    '-': { type: 'struct', fields },
  })
  const placements = await Promise.all(
    ['Sword', 'Shield'].map((id) =>
      fragment(['compose', 'entity', id, '--stdin', '--with', 'stock.json'], {
        '-': entity(id),
        'stock.json': stockType,
      }),
    ),
  )
  const model = await fragment(['create', 'game', '--stdin'], { '-': placements })
  assert.deepEqual(model, stock)
  await writeFile(join(dir, 'stock.json'), JSON.stringify(model))
  const first = (await run(['create', 'session', 'summit', '-f', 'stock.json'])).value
  const before = await content()
  const expected = restoreGame(JSON.parse(before).checkpoint)
  t.after(() => expected.dispose())
  const put = async (field: string, value: unknown) =>
    (
      await run([
        'create',
        'change',
        '--store',
        'Sword.Stock.' + field,
        '--value',
        JSON.stringify(value),
      ])
    ).value
  const apply = ['apply', 'changes', ...session, '--stdin', ...pin(first.revision)]
  const quick = await put('shortcuts', [
    [9, 'dash'],
    [1, 'jump'],
  ])
  const buffs = [
    { name: 'wind', amount: 5 },
    { name: 'armor', amount: 8 },
  ]
  const bonus = await put('modifiers', buffs)
  for (const bad of [
    await put('shortcuts', [['1', 'jump']]),
    await put('shortcuts', [
      [1, 'dash'],
      [1, 'jump'],
    ]),
    await put('shortcuts', [
      [1, 'jump'],
      [2, 'jump'],
    ]),
    await put('shortcuts', [
      [1, 'a'],
      [2, 'b'],
      [3, 'c'],
    ]),
    await put('modifiers', [buffs[0], buffs[0]]),
  ]) {
    const ops = [...quick, ...bonus, ...bad]
    const result = expected.edit(ops)
    assert.equal(result.ok, false)
    assert.deepEqual((await run(apply, 1, ops)).error, result.error)
    assert.equal(await content(), before)
  }
  const ops = [...quick, ...bonus]
  assert.equal(expected.edit(ops).ok, true)
  await run(apply, 0, ops)
  const saved = restoreGame(JSON.parse(await content()).checkpoint)
  t.after(() => saved.dispose())
  const row = (await run(['inspect', 'entity', 'Sword', ...session])).value.status.values
  assert.deepEqual(row['Stock.shortcuts'], [
    [1, 'jump'],
    [9, 'dash'],
  ])
  assert.deepEqual(row['Stock.modifiers'], buffs)
  for (const name of ['shortcuts', 'modifiers']) {
    const field = ref('Sword', 'Stock', name)
    assert.deepEqual(saved.value(field), expected.value(field))
    assert.deepEqual(saved.value(ref('Shield', 'Stock', name)), [])
  }
})

test('enum map keys and nested arrays remain reusable while illegal key types and source shapes fail early', async () => {
  const key = { type: 'enum' as const, choices: ['mainHand', 'offHand'] }
  const nested = await fragment(
    ['create', 'array', '-f', 'size.json', '--nullable', '--optional', '--immutable'],
    { 'size.json': { type: 'integer' } },
  )
  const flags = { nullable: true, optional: true, immutable: true }
  assert.deepEqual(nested, array({ type: 'integer' }, flags))
  const bySlot = await fragment(['create', 'map', '--stdin', '--key', JSON.stringify(key)], {
    '-': nested,
  })
  assert.deepEqual(bySlot, map(key, array({ type: 'integer' }, flags)))
  const invalid = await invokeFragment(['create', 'map', '--stdin', '--key', '{"type":"number"}'], {
    '-': label,
  })
  assert.equal(invalid.ok, false)
  assert.deepEqual(invalid.error.path.slice(0, 2), ['arguments', 'key'])
  const broken = await invokeFragment(list, {
    '-': { type: 'struct', fields: { amount: { type: '???' } } },
  })
  assert.equal(broken.ok, false)
  assert.equal(broken.locations?.[0].file, '-')
})

test('an array can be assembled before the selected uniqueness field is linked by the game compiler', async () => {
  const type = await fragment(list, { '-': { type: 'string' } })
  const bad = component('Labels', array(label, { ...options, uniqueBy: 'name' }))
  assert.deepEqual(type, bad.schema)
  const invalid = await invokeFragment(['create', 'game', '--stdin'], {
    '-': entity('Sword', bad, values(bad, [])),
  })
  assert.equal(invalid.ok, false)
  assert.equal(invalid.error.path.at(-1), 'uniqueBy')
})

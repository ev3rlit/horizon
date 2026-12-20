import assert from 'node:assert/strict'
import test from 'node:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  atRevision,
  batch,
  changes,
  component,
  connect,
  disconnect,
  entity,
  game,
  message,
  ref,
  relation,
  relationType,
  requireLink,
  store,
} from '../../../src/engine/composition/index.js'
import { fragment, invokeFragment } from './fragments.js'
import { project, pin } from './sessions.js'

const put = (field: string, value: unknown, ...options: string[]) =>
  fragment(['create', 'change', '--store', field, '--value', JSON.stringify(value), ...options])
const compose = (left: unknown, right: unknown) =>
  fragment(['compose', 'changes', '-f', 'left.json', '--with', '-'], { 'left.json': left, '-': right })
const field = (key: string) => ref('Sword', 'Stock', 'detail', key)
const labels = [
  ['rank', 'fine'],
  ['hue', 'blue'],
]
const transfer = [
  requireLink('Ana', 'Contains', 'Sword'),
  disconnect('Ana', 'Contains', 'Sword'),
  connect('Bea', relation('Contains', 'Sword')),
]

test('create and compose changes return flat, reusable, ordered engine transactions', async () => {
  const initial = await put('Sword.Stock.detail.labels', labels, '--at-revision', '1')
  const update = store(field('labels'), labels)
  assert.deepEqual(initial, changes(atRevision(1), update))
  for (const value of [false, null, 'Ana', [], { name: 'guard', value: 2 }]) {
    assert.deepEqual(await put('Sword.Stock.detail.tag', value), changes(store(field('tag'), value)))
  }
  const move = await fragment(['create', 'change', '--stdin', '--at-revision', '1'], { '-': transfer })
  assert.deepEqual(move, changes(atRevision(1), transfer))
  const notice = batch(message('moved', 1, 'Sword'))
  assert.deepEqual(
    await compose(await compose(move, update), notice),
    changes(atRevision(1), transfer, update, notice),
  )
  assert.deepEqual(
    await compose(move, await compose(update, notice)),
    changes(atRevision(1), transfer, update, notice),
  )
  assert.deepEqual(await fragment(['create', 'change', '--stdin'], { '-': update }), [update])
})

test('stored data participates in a guarded transfer, with no draft left after its last field fails', async (t) => {
  const { dir, session, call, content } = await project(t)
  const Bag = component('Bag', { type: 'tag' })
  const Stock = component('Stock', {
    type: 'struct',
    fields: {
      detail: {
        type: 'struct',
        fields: {
          labels: { type: 'map', key: { type: 'string' }, value: { type: 'string' }, default: [] },
          label: { type: 'string', immutable: true, default: 'Sword' },
          quality: { type: 'integer', min: 1, default: 3 },
          note: { type: 'string', optional: true, nullable: true },
        },
      },
    },
  })
  const contains = relationType('Contains', ['Bag'], ['Stock'], {
    inverse: 'Owner',
    incoming: { max: 1 },
    owned: true,
    onSourceDelete: 'cascade',
    onTargetDelete: 'detach',
  })
  const model = game(
    contains,
    entity('Ana', Bag, relation(contains, 'Sword')),
    entity('Bea', Bag),
    entity('Sword', Stock),
  )
  await writeFile(join(dir, 'game.yaml'), JSON.stringify(model))
  const start = call(['create', 'session', 'summit', '-f', 'game.yaml']).value
  const before = await content()
  const guarded = await fragment(
    ['create', 'changes', '--stdin', '--at-revision', String(start.structureRevision)],
    { '-': transfer },
  )
  const ready = await compose(guarded, await put('Sword.Stock.detail.labels', labels))
  const apply = ['apply', 'changes', ...session, '--stdin', ...pin(start.revision)]
  for (const [key, value, code] of [
    ['label', 'changed', 'field.immutable'],
    ['quality', 1, 'field.storage'],
    ['labels', [], 'field.duplicate'],
  ] as const) {
    const refused = call(
      apply,
      1,
      JSON.stringify(await compose(ready, await put('Sword.Stock.detail.' + key, value))),
    )
    assert.equal(refused.error.code, code)
    assert.equal(refused.observed.applied, false)
    assert.deepEqual(refused.locations[0].source, [5, 'target'])
    assert.equal(await content(), before)
  }
  const input = JSON.stringify(await compose(ready, await put('Sword.Stock.detail.note', null)))
  const preview = call(['plan', 'changes', ...session, '--stdin', '--read-only'], 0, input).value
  assert.equal(await content(), before)
  const applied = call(apply, 0, input).value
  assert.deepEqual(applied, { ...preview, applied: true })
  const view = call(['inspect', 'entity', 'Sword', ...session]).value
  assert.deepEqual(view.status.values['Stock.detail.labels'], [...labels].reverse())
  assert.equal(view.status.values['Stock.detail.note'], null)
  assert.equal(view.status.values['Stock.detail.quality'], 3)
  const snapshot = JSON.parse(await content()).checkpoint
  assert.deepEqual(snapshot.game.entities.find((e: { id: string }) => e.id === 'Bea').relations, [
    relation('Contains', 'Sword'),
  ])
  assert.equal(snapshot.data.length, 2)
  const events = call([
    'watch',
    'events',
    ...session,
    '--after',
    String(start.latest),
    '--filter',
    'entity.store',
  ]).value.events
  assert.deepEqual(
    events.map(({ data }: { data: Record<string, unknown> }) => [
      data.entity,
      data.component,
      data.path,
      data.index,
      Object.hasOwn(data, 'value'),
    ]),
    [
      ['Sword', 'Stock', ['detail', 'labels'], 4, false],
      ['Sword', 'Stock', ['detail', 'note'], 5, false],
    ],
  )
})

test('the second change document owns its invalid member and duplicate stdin is refused', async () => {
  const args = ['compose', 'changes', '-f', 'left.json', '--with', '-']
  const response = await invokeFragment(args, {
    'left.json': transfer,
    '-': [transfer[0], { kind: 'store', target: ref('Stock'), value: null }],
  })
  assert.ok(!response.ok)
  const diagnostic = response.locations![0]
  assert.equal(diagnostic.file, '-')
  assert.deepEqual(diagnostic.path, [1, 'target', 'entity'])
  assert.equal(diagnostic.match, 'ancestor')
  assert.deepEqual(diagnostic.source, [1, 'target'])
  const duplicated = await invokeFragment(['compose', 'changes', '--stdin', '--with', '-'], {
    '-': transfer,
  })
  assert.ok(!duplicated.ok)
  assert.equal(duplicated.error.code, 'input.conflict')
})

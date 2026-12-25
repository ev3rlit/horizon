import assert from 'node:assert/strict'
import test from 'node:test'
import { asIssue } from '../packages/engine/src/result'
import { compileContexts, read, set, type ContextValue } from '../packages/engine/src/context'
import {
  extractCatalog,
  message,
  messageRef,
  openMessages,
  exportTranslations,
  importTranslations,
  type Catalog,
  type TranslationSheet,
  type Pattern,
} from '../packages/engine/src/localization'

const inventory = () => {
  return {
    package: 'harbor',
    locale: 'ko-KR',
    file: 'original.yaml',
    objects: [
      {
        kind: 'item',
        id: 'iron_sword',
        name: '철검',
        description: '철로 만든 검이다.',
        assetPath: 'icon.svg',
        tags: ['weapon'],
      },
      {
        kind: 'panel',
        id: 'inventory',
        children: [
          { kind: 'text', id: 'remaining', value: message('남은 아이템 {count}개', { count: 'count' }) },
          {
            kind: 'button',
            id: 'equip',
            label: '장착',
            command: 'equip',
            children: [{ kind: 'text', value: messageRef('equip', 'label') }],
          },
          { kind: 'text', id: 'health', value: { kind: 'state', entity: 'Hero', component: 'hp' } },
          { kind: 'progress', id: 'hp', label: '체력', value: 24 },
        ],
      },
      { kind: 'player', id: 'anonymous', name: 'Player', chat: 'hi!', message: 'state.invalid' },
      { kind: 'quest', id: 'action', title: '장착', description: '장비를 장착하세요.' },
    ],
  }
}
function translation(data: Catalog, locale: string, lookup: Record<string, Pattern>) {
  const sheet = exportTranslations(data, locale)
  sheet.rows = sheet.rows.filter((row) => Object.hasOwn(lookup, row.object + '.' + row.field))
  for (const row of sheet.rows) {
    row.translation = lookup[row.object + '.' + row.field]
    row.status = 'approved'
  }
  return sheet
}
const plural = { plural: 'count', forms: { one: '{count} item left', other: '{count} items left' } }
function translated() {
  const { catalog } = extractCatalog(inventory())
  return importTranslations(
    catalog,
    translation(catalog, 'en', {
      'iron_sword.name': 'Iron Sword',
      'remaining.value': plural,
      'equip.label': 'Equip',
    }),
  )
}
test('semantics, explicit sharing and different contexts of identical text', () => {
  const { catalog } = extractCatalog(inventory())
  assert.deepEqual(
    catalog.entries.map((row) => row.source.text),
    ['철검', '철로 만든 검이다.', '남은 아이템 {count}개', '장착', '체력', '장착', '장비를 장착하세요.'],
  )
  assert.equal(new Set(catalog.entries.map((row) => row.id)).size, 7)
  assert.notEqual(catalog.entries[3].id, catalog.entries[5].id)
  assert.equal(catalog.entries[3].object, 'equip')
  assert.throws(
    () =>
      extractCatalog({
        ...inventory(),
        objects: [{ kind: 'text', id: 'missing', value: messageRef('deleted', 'name') }],
      }),
    /localization.reference/,
  )
})
test('moving and revising an item preserves identity and marks only the changed translation for review', () => {
  const approved = translated()
  const input = inventory()
  input.file = 'moved.json'
  input.objects.reverse()
  const moved = extractCatalog(input, approved).catalog
  const sword = approved.entries[0]
  assert.equal(moved.entries.find((row) => row.id === sword.id)!.source.revision, 1)
  assert.equal(moved.entries.find((row) => row.id === sword.id)!.file, 'moved.json')
  input.objects.find((o) => o.id === 'iron_sword')!.name = '기본 철검'
  const after = extractCatalog(input, moved).catalog
  const next = after.entries.find((row) => row.id === sword.id)!
  assert.equal(next.history[0].text, '철검')
  assert.equal(next.source.revision, 2)
  assert.deepEqual(next.translations.en, {
    sourceRevision: 1,
    text: 'Iron Sword',
    status: 'needsReview',
  })
  assert.equal(after.entries.filter((row) => row.translations.en?.status === 'needsReview').length, 1)
  const book = openMessages(after)
  assert.equal(book.format(sword.id, 'en').text, '기본 철검')
  assert.equal(book.format(sword.id, 'en', {}, { review: true }).text, 'Iron Sword')
  assert.equal(book.coverage('en').needsReview, 1)
  assert.equal(approved.entries[0].source.text, '철검')
})
test('authoring persists anonymous identities, never recycles deleted IDs and validates duplicates', () => {
  const anonymous = { ...inventory(), objects: [{ kind: 'text', value: '알림' }] }
  assert.throws(() => extractCatalog(anonymous), /localization.identity/)
  const saved = extractCatalog(anonymous, undefined, { assignIds: true })
  assert(!('id' in anonymous.objects[0]))
  const copy = JSON.parse(JSON.stringify(saved.document))
  copy.objects.unshift({ kind: 'text', value: '알림' })
  const duplicated = extractCatalog(copy, saved.catalog, { assignIds: true })
  const old = saved.catalog.entries[0]
  const rows = duplicated.catalog.entries
  assert.equal(rows.length, 2)
  assert.equal(rows.find((row) => row.object === old.object)!.id, old.id)
  const emptied = extractCatalog({ ...anonymous, objects: [] }, duplicated.catalog)
  assert(emptied.catalog.entries.every((row) => row.retired))
  const added = extractCatalog(anonymous, emptied.catalog, { assignIds: true })
  assert(!rows.some((r) => r.id === added.catalog.entries.find((row) => !row.retired)!.id))
  assert.throws(
    () =>
      extractCatalog({ ...anonymous, objects: [saved.document.objects[0], saved.document.objects[0]] }),
    /localization.duplicate/,
  )
})
test('sheet conflicts, stale sources and malformed templates cannot partially overwrite approvals', () => {
  const data = translated(),
    before = JSON.stringify(data)
  const changes = translation(data, 'en', { 'iron_sword.name': 'Changed', 'remaining.value': plural })
  for (const breakSheet of [
    (s: TranslationSheet) => s.rows.push(s.rows[0]),
    (s: TranslationSheet) => s.revision--,
    (s: TranslationSheet) => s.rows[1].sourceRevision++,
    (s: TranslationSheet) => (s.rows[1].args.count = 'number'),
    (s: TranslationSheet) => (s.rows[1].translation = '{amount} left'),
    (s: TranslationSheet) =>
      (s.rows[1].translation = { plural: 'count', forms: { one: '{count} item' } }),
    (s: TranslationSheet) =>
      (s.rows[1].translation = { plural: 'count', forms: { one: '{bad}', other: '{count} items' } }),
    (s: TranslationSheet) => (s.rows[1].translation = '{count} {'),
    (s: TranslationSheet) =>
      (s.rows[1].translation = { plural: 'other', forms: { other: '{count} items' } }),
  ]) {
    const candidate = structuredClone(changes)
    breakSheet(candidate)
    assert.throws(
      () => importTranslations(data, candidate),
      (e) => asIssue(e).path.length > 0,
    )
    assert.equal(JSON.stringify(data), before)
  }
})
test('fallback diagnostics and direct translation coverage stay distinct; counts are typed', () => {
  const catalog = translated()
  const book = openMessages(catalog, { 'en-GB': ['en'] })
  const id = book.id('remaining', 'value')
  const result = book.format(id, 'en-GB', { count: 1 })
  assert.equal(result.text, '1 item left')
  assert.deepEqual(result.skipped, [{ locale: 'en-GB', reason: 'missing' }])
  assert.equal(result.locale, 'en')
  assert.equal(book.format(id, 'en', { count: 2 }).text, '2 items left')
  assert.equal(book.format(id, 'en', { count: 0 }).text, '0 items left')
  assert.equal(book.format(id, 'fr', { count: 2 }).text, '남은 아이템 2개')
  assert.equal(book.coverage('en-GB').approved, 0)
  assert.equal(book.coverage('en').approved, 3)
  for (const count of [-1, 1.5, '1'])
    assert.throws(() => book.format(id, 'en', { count }), /localization.argument/)
  assert.throws(() => book.format(id, 'en', {}), /localization.argument/)
  assert.throws(() => openMessages(catalog, { fr: ['en'], en: ['fr'] }), /localization.cycle/)
})
test('compiled message references depend only on the specified language and arguments', () => {
  const book = openMessages(translated())
  const scope = compileContexts(
    {
      version: 1,
      inputs: [
        { id: 'locale', type: 'string', default: 'en' },
        { id: 'count', type: 'number', default: 2 },
      ],
      derived: [
        {
          id: 'remaining',
          type: 'string',
          value: book.bind('remaining', 'value', read('locale'), { count: read('count') }),
        },
        { id: 'name', type: 'string', value: book.bind('iron_sword', 'name', read('locale')) },
      ],
    },
    book.operations,
  )
    .create()
    .open({ id: 'screen' })
  assert.equal(scope.read('remaining'), '2 items left')
  assert.throws(() => scope.apply([set('count', -1)]), /localization.argument/)
  assert.equal(scope.read('count'), 2)
  assert.deepEqual(scope.apply([set('count', 1)]).scopes[0].evaluated, ['remaining'])
  assert.equal(scope.read('remaining'), '1 item left')
  scope.apply([set('locale', 'ko-KR')])
  assert.equal(scope.read('name'), '철검')
})

test('typed quantities, local date, calendar and player text keep their meaning across word order', (t) => {
  t.diagnostic(
    JSON.stringify({ node: process.version, icu: process.versions.icu, tz: process.versions.tz }),
  )
  const args = {
    player: 'text',
    cargo: 'list',
    distance: { kind: 'unit', unit: 'meter' },
    price: { kind: 'currency', currency: 'USD' },
    time: { kind: 'date', timeZone: 'America/New_York', calendar: 'gregory' },
    score: 'number',
  } as const
  const { catalog } = extractCatalog({
    package: 'harbor',
    locale: 'ko-KR',
    fields: { notification: ['body'] },
    objects: [
      {
        kind: 'notification',
        id: 'order',
        body: message('{player}님 {time} {cargo} {price} {distance} {score}', args),
        chat: 'hello',
        result: 'order.rejected',
        note: 'delivery summary',
      },
    ],
  })
  const sheet = translation(catalog, 'en-US', {
    'order.body': '{{order}} {time} · {player} · {cargo} · {distance} · {price} · {score}',
  })
  const book = openMessages(importTranslations(catalog, sheet))
  const values = {
    time: 0,
    player: '<b>{time}</b> $&',
    cargo: ['Tea', 'Salt', 'Rice'],
    distance: 34,
    price: 42,
    score: 1234.5,
  }
  const render = (v: Record<string, (typeof values)[keyof typeof values]>) =>
    book.format(book.id('order', 'body'), 'en-US', v).text
  assert.equal(
    render(values).replaceAll('\u202f', ' '),
    '{order} Dec 31, 1969, 7:00 PM · <b>{time}</b> $& · Tea, Salt, and Rice · 34 m · $42.00 · 1,234.5',
  )
  const invalidExamples: Record<string, ContextValue>[] = [
    { time: 'now' },
    { cargo: ['a', 1] },
    { price: '3' },
    { player: 4 },
    { score: NaN },
    { unknown: 1 },
  ]
  for (const invalid of invalidExamples)
    assert.throws(() => book.format(book.id('order', 'body'), 'en-US', { ...values, ...invalid }))
  const bad = structuredClone(sheet)
  bad.rows[0].translation = '{player.constructor()}'
  assert.throws(() => importTranslations(catalog, bad), /localization.brace/)
  const broken = structuredClone(catalog)
  broken.entries[0].source.args.time = { kind: 'date', timeZone: 'invalid/no-zone' }
  assert.throws(() => openMessages(broken), /localization.format/)
})

test('changing an argument contract retires approval and old references move only by explicit mapping', () => {
  const prior = translated()
  const moved = extractCatalog(
    {
      ...inventory(),
      objects: [{ kind: 'text', id: 'amount', value: message('수량 {n}개', { n: 'count' }) }],
    },
    prior,
    {
      moves: [
        { from: { object: 'remaining', field: 'value' }, to: { object: 'amount', field: 'value' } },
      ],
    },
  )
  const book = openMessages(moved.catalog)
  const key = book.id('amount', 'value')
  assert.equal(key, openMessages(prior).id('remaining', 'value'))
  assert.equal(book.format(key, 'en', { n: 1 }).text, '수량 1개')
  assert.deepEqual(book.resolve(key, 'en').skipped, [{ locale: 'en', reason: 'needsReview' }])
  assert.throws(() => book.format(key, 'en', { n: 1 }, { review: true }), /localization.plural/)
  assert.throws(() => book.id('remaining', 'value'), /localization.reference/)
  const stale = structuredClone(moved.catalog)
  stale.entries[0].translations.en.status = 'approved'
  assert.throws(() => openMessages(stale), /localization.revision/)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { read, set, compileContexts } from '../packages/engine/src/context'
import { extractCatalog, openMessages } from '../packages/engine/src/localization'
import {
  bindScreen,
  localizeUI,
  Screen,
  textLayout,
  type Presentation,
  type ScreenBindings,
} from '../packages/engine/src/ui'
import { book, inventory, program, binding } from '../examples/reactive-context/declaration'
import { catalogueSource, inventoryTree } from '../examples/reactive-context/source'
import { asIssue } from '../packages/engine/src/result'

test('the checked-in catalog matches the authoring tree, including an explicit caption shared with the label', () => {
  assert.deepEqual(extractCatalog(catalogueSource, book.catalog).catalog, book.catalog)
  assert.equal(inventory.derived.length, 3)
  assert.equal(inventory.text.equipLabel, inventory.labels.equip)
  assert.equal(
    inventory.derived.find((d) => d.id === 'item.name')?.source,
    'examples/reactive-context/source.ts/objects/0/name',
  )
  const changed = structuredClone(inventoryTree)
  changed[0].children[2].label = '장비 장착'
  assert.throws(
    () =>
      localizeUI(changed, book, read('locale.language'), {
        'remaining.value': { key: 'amount', args: { count: read('inventory.count') } },
      }),
    /localization.revision/,
  )
})

test('TS, JSON and YAML preserve declarations, the rendered branch, its inputs and source provenance', () => {
  const data = { catalog: book.catalog, program, binding, tree: inventory.tree }
  for (const source of [
    data,
    JSON.parse(JSON.stringify(data)),
    parse(stringify(data, { aliasDuplicateObjects: false })),
  ]) {
    const dictionary = openMessages(source.catalog)
    const live = compileContexts(source.program, dictionary.operations).create()
    const scope = live.open({
      id: 'screen',
      kind: 'game',
      values: { 'locale.language': 'en-US', 'inventory.count': 1 },
    })
    const ui = new Screen({ embedded: true, measure: (s) => Array.from(s).length * 9 })
    ui.resize(175, 200)
    ui.commit(source.tree)
    bindScreen(ui, scope, source.binding)
    assert.equal(ui.item('remaining')?.text, '1 item left')
    const trace = scope.trace('inventory.remaining')
    assert.deepEqual(
      trace.map((node) => node.key),
      ['inventory.remaining', 'locale.language', 'inventory.count'],
    )
    assert.match(trace[0].definition.source!, /source.ts.*value$/)
    scope.apply([set('hint.device', 'gamepad')])
    assert.deepEqual([scope.read('hint.normal'), scope.read('hint.reversed')], ['A', 'B'])
    const before = ui.layouts
    const command = scope.apply([set('hint.keyboard', 'K')])
    assert.deepEqual(command.scopes[0].evaluated, [])
    assert.equal(ui.layouts, before)
    scope.apply([set('locale.language', 'de-DE'), set('ui.textScale', 1.5)])
    const item = ui.item('remaining')!
    assert(item.typography!.lines.length > 1)
    assert(!item.typography!.overflow)
    assert(item.rect.y + item.rect.height <= ui.item('equip')!.rect.y)
    assert.equal(ui.hit(item.rect.x + 1, item.rect.y + 1), undefined)
    live.dispose()
  }
})

test('invalid screen dependencies and locale tags reject before a frame or subscription is published', () => {
  const live = compileContexts(
    {
      ...program,
      inputs: [...program.inputs, { id: 'malformed', type: 'string', default: 'ko_KR' }],
    },
    book.operations,
  ).create()
  const scope = live.open({ id: 'player' })
  const ui = new Screen()
  ui.commit(inventory.tree)
  const initial = ui.layouts
  const invalid: [ScreenBindings, string, string[]][] = [
    [{ ...binding, watch: ['missing'] }, 'context.missing', ['read', 'missing']],
    [{ ...binding, locale: 'malformed' }, 'ui.context', ['player', 'malformed']],
  ]
  for (const [config, code, path] of invalid) {
    assert.throws(
      () => bindScreen(ui, scope, config),
      (error) => {
        const failure = asIssue(error)
        assert.equal(failure.code, code)
        assert.deepEqual(failure.path, path)
        return true
      },
    )
    assert.equal(ui.layouts, initial)
    assert.equal(ui.presentation, undefined)
    assert.equal(live.stats().subscriptions, 0)
  }
  live.dispose()
})
test('word wrapping preserves emoji and combining sequences and reports a single cluster too wide to render', () => {
  const style: Presentation = {
    version: 1,
    locale: 'en-US',
    family: 'sans-serif',
    size: 16,
    theme: 'dark',
    direction: 'ltr',
    labels: {},
    text: {},
  }
  const width = (s: string) =>
    [...new Intl.Segmenter('en-US', { granularity: 'grapheme' }).segment(s)].length * 10
  const wrap = textLayout(style, width)
  const text = { kind: 'text', value: 'ÁÁ👨‍👩‍👦\nB' } as const
  assert.deepEqual(wrap(text, 10, 1).lines, ['Á', 'Á', '👨‍👩‍👦', 'B'])
  assert(wrap(text, 9, 1).overflow)
})

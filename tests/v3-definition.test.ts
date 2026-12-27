import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { inputs, math } from '../packages/engine/src/operation/index.js'
import {
  declarations as ui,
  evaluateOperation,
  type Part,
  type Definition,
} from '../packages/engine/src/ui/definition.js'
import { jsx, jsxs } from '../packages/engine/src/ui/jsx-runtime.js'
import { problem, value } from './support/operation.js'

const widget = (id: string, body: Part, extra: Partial<Definition> = {}) =>
  ui.define({ kind: 'widget', id, version: 1, body, ...extra })
const meter = ui.ref('base', 'meter', 1)
const fill = ui.ref('base', 'fill', 1)
const ratioInputs = { ratio: { type: 'ratio' } }
const original = widget(
  'meter',
  ui.group('body', [
    ui.slot(
      'fill',
      { inputs: ratioInputs, decorative: true },
      ui.use('graphic', fill, { ratio: ui.input('fraction') }),
    ),
    ui.text('label', '내구도'),
  ]),
  { inputs: { fraction: { type: 'ratio' } } },
)
const bar = widget('fill', ui.rect('bar', { coverage: ui.input('ratio') }), { inputs: ratioInputs })
const { ratio, i } = inputs({ ratio: z.number(), i: z.number() })
const portion = math.clampTo(math.subtract(math.multiply(ratio, 10), i), { min: 0, max: 1 })
const ticks = widget(
  'ticks',
  ui.repeat(
    'marks',
    {
      items: ui.constant([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]),
      keyBy: ui.item(),
      layout: ui.distribute('inline'),
    },
    ui.rect('mark', { coverage: ui.compute(portion, { ratio: ui.input('ratio'), i: ui.item() }) }),
  ),
  { inputs: ratioInputs },
)
const replacement = ui.replace(['body', 'fill'], ui.ref('relay', 'ticks', 1))
const id = { kind: 'widget', id: 'segmented', version: 1 } as const
const segmented = ui.derive(meter, id, replacement)
const catalog = { base: [original, bar], relay: [ticks] }

test('W02 · JSX and author functions emit one portable declaration with ordered children', () => {
  const button = ui.ref('base', 'button', 1)
  const inputs = { label: ui.constant('장착') }
  const outputs = { activate: ui.request('equip', { target: ui.input('selected') }) }
  const byHand = ui.group('panel', [ui.text('title', '장비'), ui.use('button', button, inputs, outputs)])
  const fromJSX = jsxs(
    'group',
    {
      children: [
        jsx('text', { children: '장비' }, 'title'),
        jsx(ui.Use, { key: 'button', refId: button, inputs, outputs }, 'button'),
      ],
    },
    'panel',
  )
  assert.deepEqual(byHand, fromJSX)
  assert.deepEqual(
    value(ui.normalize(widget('same', byHand))),
    value(ui.normalize(widget('same', fromJSX))),
  )
  const d = value(ui.normalize(widget('same', byHand)))
  assert.equal(d, value(ui.normalize(d)))
  assert.notDeepEqual(
    d,
    value(ui.normalize(widget('same', { ...byHand, children: byHand.children!.slice().reverse() }))),
  )
})

test('W02 W04 · ordered derivation and real Operation survive both formats without mutating the base', () => {
  for (const format of ['json', 'yaml'] as const) {
    const restore = (d: Definition) => value(ui.read(value(ui.write(d, format)), format))
    const derived = restore(segmented)
    assert.deepEqual(derived, segmented)
    const plan = value(ui.compile(derived, { base: catalog.base, relay: [restore(ticks)] }))
    assert.deepEqual(plan.source, segmented)
    const graphic = plan.root.body!.children![0].content!
    assert.equal(graphic.resolved?.id, 'ticks')
    assert.equal(original.body!.children![0].content!.ref?.id, 'fill')
    assert.ok(plan.origins.some((o) => o.path[0] === 'changes' && o.span))
    const expression = graphic.resolved!.body!.child!.coverage as object
    assert.deepEqual(
      Array.from({ length: 10 }, (_, i) => value(evaluateOperation(expression, { ratio: 0.75, i }))),
      [1, 1, 1, 1, 1, 1, 1, 0.5, 0, 0],
    )
    assert.ok(Object.isFrozen(plan.root.body))
  }
})

test('W02 · reject syntax, unknown fields and hidden callbacks before reading properties', () => {
  assert.equal(problem(ui.read('{"id":"a","id":"b"}', 'json')).code, 'ui.syntax')
  assert.equal(problem(ui.read('id: a\nid: b', 'yaml')).code, 'ui.syntax')
  assert.equal(problem(ui.read('id: &id a\nname: *id', 'yaml')).code, 'ui.syntax')
  assert.equal(problem(ui.read('id: !custom test', 'yaml')).code, 'ui.syntax')
  assert.equal(problem(ui.write({ ...ticks, live: true })).code, 'ui.schema')
  let calls = 0
  for (const payload of [
    {
      get hidden() {
        calls++
        return 1
      },
    },
    { fn: () => calls++ },
    { number: NaN },
  ]) {
    const failure = problem(ui.write(widget('unsafe', ui.text('a', payload))))
    assert.equal(failure.code, 'ui.nonportable')
    assert.deepEqual(failure.path.slice(0, 2), ['body', 'text'])
  }
  assert.equal(calls, 0)
})

test('W03 · range, quantity, space, and required input contracts', () => {
  const item = (binding: unknown) => widget('user', ui.use('use', fill, { ratio: binding }))
  assert.equal(problem(ui.compile(item(ui.constant(75)), catalog)).code, 'ui.range')
  const unit = widget('source', ui.use('use', fill, { ratio: ui.input('energy') }), {
    inputs: { energy: { type: 'number', unit: 'mana' } },
  })
  const hp = {
    ...bar,
    body: ui.text('health', ui.input('ratio')),
    inputs: { ratio: { type: 'number', unit: 'hp' } },
  }
  assert.equal(problem(ui.compile(unit, { base: [hp] })).code, 'ui.unit')
  assert.equal(problem(ui.compile(widget('missing', ui.use('u', fill)), catalog)).code, 'ui.input')
  const time = { ...hp, inputs: { ratio: { type: 'number', clock: 'ui' } } }
  assert.equal(problem(ui.compile(unit, { base: [time] })).code, 'ui.type')
})

test('W04 · validates intermediate edits, exact references and duplicate sibling keys', () => {
  const rogue = { ...ticks, body: ui.control('button', { role: 'button', name: 'extra' }) }
  const bad = ui.derive(meter, id, replacement, ui.replace(['body', 'fill'], fill))
  assert.equal(problem(ui.compile(bad, { ...catalog, relay: [rogue] })).code, 'ui.slot')
  assert.equal(
    problem(ui.compile(segmented, { ...catalog, relay: [{ ...ticks, version: 2 }] })).code,
    'ui.reference',
  )
  assert.equal(
    problem(ui.compile(segmented, { ...catalog, relay: [ticks, ticks] })).code,
    'ui.reference',
  )
  const cycle = widget('meter', ui.use('loop', meter))
  assert.equal(problem(ui.compile(cycle, { base: [cycle] })).code, 'ui.cycle')
  const duplicate = ui.derive(meter, id, ui.add(['body'], ui.text('label', 'another')))
  assert.equal(problem(ui.compile(duplicate, catalog)).code, 'ui.duplicateKey')
  const removed = ui.derive(
    meter,
    id,
    ui.remove(['body', 'label']),
    ui.setField(['body', 'label'], 'text', 'x'),
  )
  assert.equal(problem(ui.compile(removed, catalog)).code, 'ui.slot')
  assert.equal(original.body!.children!.length, 2)
})

test('W04 W06 · typed repetition keys, cyclic aliases and conflicting write owners', () => {
  const list = (keys: (number | string)[]) =>
    widget(
      'list',
      ui.repeat('items', { items: ui.constant(keys), keyBy: ui.item() }, ui.text('value', ui.item())),
    )
  value(ui.compile(list([1, '1'])))
  assert.equal(problem(ui.compile(list([1, 1]))).code, 'ui.duplicateKey')
  const loop = ui.define({
    kind: 'tokens',
    id: 't',
    version: 1,
    tokens: { a: { alias: 'b' }, b: { alias: 'a' } },
  })
  assert.equal(problem(ui.compile(loop)).code, 'ui.cycle')
  const ambiguous = { ...ticks, links: [ui.connect('confirm', 'a'), ui.connect('confirm', 'b')] }
  assert.equal(problem(ui.compile(ambiguous)).code, 'ui.conflictingWrite')
})

test('W09 · target fallback is explicit, unsupported functions are not silently removed', () => {
  const p = ui.control('edit', { role: 'textbox', name: '한글', requires: ['ime'] })
  assert.equal(problem(ui.compile(widget('entry', p))).code, 'ui.unsupported')
  value(ui.compile(widget('entry', p), {}, { capabilities: ['ime'] }))
  const fallback = { ...p, fallback: ui.control('native', { role: 'textbox', name: '한글' }) }
  const plan = value(ui.compile(widget('entry', fallback)))
  assert.equal(plan.root.body?.key, 'edit')
  assert.equal(plan.support[0].mode, 'fallback')
  const decoration = ui.rect('glow', { optional: true, requires: ['glow'] })
  assert.equal(value(ui.compile(widget('entry', decoration))).support[0].mode, 'omit')
  assert.equal(problem(ui.compile(ticks, {}, { providers: [fill, fill] })).code, 'ui.provider')
})

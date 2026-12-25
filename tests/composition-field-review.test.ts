import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, stringify } from 'yaml'
import {
  batch,
  decreased,
  compileGame,
  component,
  cue,
  emit,
  entity,
  event,
  field,
  game,
  integerInput,
  matching,
  message,
  numberInput,
  payload,
  ref,
  rule,
  seconds,
  sequence,
  system,
  when,
} from '../packages/engine/src/composition'
import { command, domain, recordInput, sphere, sweep } from '../packages/engine/src/domains'
import { languageTools } from '../packages/engine/src/language'
import type { DeclarationText } from '../packages/engine/src/review'
import { trial, trials } from '../packages/engine/src/trials'
import { grant, network, replicate, serverOnly } from '../packages/engine/src/network'
import { chunk, grid, meters, streaming } from '../packages/engine/src/streaming'

const tools = languageTools()
const freight = field('freight', numberInput(0, 5))
const count = field('quantity', integerInput(1, 12))
const fill = event('fill', count, freight)
const cargo = (name: string) => entity(name, component('stock', 0))
const depot = game(
  cargo('East'),
  cargo('West'),
  entity(
    'Desk',
    component('open', 1),
    when(event('count', field('quantity', integerInput(15, 20))), emit('counted', payload('quantity'))),
    when(event('fill', freight, count), emit('direct', payload('freight'))),
  ),
  system(
    'Stock',
    matching('stock'),
    rule(
      'load',
      when(fill, sequence(emit('loaded', payload('quantity')), emit('billed', payload('freight')))),
    ),
  ),
)
const entry = { quantity: 3, freight: 1.5 }
const sheet = trials(
  depot,
  ref('East', 'stock'),
  trial('check', {
    through: 2,
    inputs: [cue(seconds(1), 'fill', entry, 'East'), cue(seconds(2), 'fill', entry)],
  }),
)
const store = domain(
  depot,
  command('deliver', 'fill', 'West', entry, recordInput(field('quantity', integerInput(1, 4)))),
)
const manifest = network(store, grant('Ada', 'deliver'), replicate(ref('East', 'stock'), serverOnly()))
const formats = ['json', 'yaml'] as const
function document(input: unknown, format: 'json' | 'yaml'): DeclarationText {
  const text =
    format === 'yaml'
      ? '# 화물 🧊\r\n' + stringify(input, { aliasDuplicateObjects: false }).replaceAll('\n', '\r\n')
      : '\ufeff' + JSON.stringify(input)
  return { text, format, name: 'unopened.' + format }
}
function complete(doc: DeclarationText, token = 'Marker') {
  const position = doc.text.indexOf(token)
  assert.notEqual(position, -1)
  const result = tools.complete(doc, position)
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return {
    labels: result.value.map(({ label }) => label),
    items: result.value,
    apply(label: string) {
      const edit = result.value.find((item) => item.label === label)
      if (!edit) assert.fail('missing ' + label)
      return { ...doc, text: doc.text.slice(0, edit.start) + edit.text + doc.text.slice(edit.end) }
    },
  }
}
function definitions(doc: DeclarationText, offset: number, expected: string) {
  assert.ok(offset >= 0)
  const result = tools.definitions(doc, offset)
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value.map(({ start, end, path }) => {
    const selection = doc.text.slice(start, end)
    assert.equal(doc.format === 'json' ? JSON.parse(selection) : parse(selection), expected)
    return path.join('.')
  })
}

test('Transition fields complete and navigate to the watched column even if the containing rule is incomplete', () => {
  for (const format of formats) {
    const doc = document(
      game(
        cargo('East'),
        entity('Desk', when(decreased(ref('East', 'stock')), emit('sold', payload('Marker')))),
      ),
      format,
    )
    const result = complete(doc)
    assert.deepEqual(result.labels, ['before', 'after'])
    for (const name of result.labels) {
      const done = result.apply(name)
      assert.deepEqual(tools.diagnostics(done), [])
      assert.deepEqual(definitions(done, done.text.lastIndexOf(name) + 1, 'stock'), [
        'entities.1.rules.0.trigger.source.component',
      ])
    }
  }
})

test('Payload expressions only see their enclosing trigger, even inside a nested sequence or another inline game', () => {
  for (const format of formats) {
    const doc = document(
      streaming('Area', grid(meters(8)), chunk('a', 0, 0, depot), chunk('b', 1, 0, depot)),
      format,
    )
    const at = doc.text.lastIndexOf('quantity')
    const broken = {
      ...doc,
      text: doc.text.slice(0, at) + 'Marker' + doc.text.slice(at + 'quantity'.length),
    }
    const result = complete(broken)
    assert.deepEqual(result.labels, ['quantity', 'freight'])
    assert.equal(result.items[0].detail, 'integer ≥ 1 ≤ 12')
    assert.equal(result.items[1].detail, 'number ≥ 0 ≤ 5')
    const repaired = result.apply('quantity')
    assert.deepEqual(tools.diagnostics(repaired), [])
    assert.deepEqual(definitions(repaired, repaired.text.lastIndexOf('quantity') + 2, 'quantity'), [
      'chunks.1.source.systems.0.rules.0.trigger.fields.0.id',
    ])
  }
})

test('Recorded values and command defaults complete only absent keys. Go to each receiving definition, once per system', () => {
  for (const format of formats) {
    for (const source of [sheet, store, manifest]) {
      const draft = structuredClone(source)
      const input = draft.kind === 'trials' ? draft.runs[0].recording.inputs[0] : draft.commands![0]
      input.value = { quantity: 1, Marker: 0.5 }
      const result = complete(document(draft, format))
      assert.deepEqual(result.labels, ['freight'])
      assert.equal(result.items[0].required, true)
      assert.equal(result.items[0].detail, 'number ≥ 0 ≤ 5')
      const fixed = result.apply('freight')
      assert.deepEqual(tools.diagnostics(fixed), [])
      const second = draft.kind === 'trials' ? fixed.text.lastIndexOf('freight') : undefined
      const key = fixed.text.lastIndexOf('freight', (second ?? fixed.text.length) - 1)
      assert.deepEqual(definitions(fixed, key + 1, 'freight'), [
        'game.systems.0.rules.0.trigger.fields.1.id',
      ])
      if (second !== undefined)
        assert.deepEqual(definitions(fixed, second + 2, 'freight'), [
          'game.entities.2.rules.1.trigger.fields.0.id',
          'game.systems.0.rules.0.trigger.fields.1.id',
        ])
    }
    const file = document(sheet, format)
    assert.deepEqual(definitions(file, file.text.lastIndexOf('fill') + 1, 'fill'), [
      'game.entities.2.rules.1.trigger.name',
      'game.systems.0.rules.0.trigger.name',
    ])
    assert.deepEqual(definitions(file, file.text.lastIndexOf('East') + 2, 'East'), [
      'game.entities.0.id',
    ])
  }
})
test('Grants and named public arguments follow command declarations without evaluating arbitrary feature options', () => {
  for (const format of formats) {
    const data = structuredClone(manifest)
    data.grants![0].action = 'Marker'
    const grantEdit = complete(document(data, format))
    assert.deepEqual(grantEdit.labels, ['deliver'])
    const fixed = grantEdit.apply('deliver')
    assert.deepEqual(definitions(fixed, fixed.text.lastIndexOf('deliver') + 1, 'deliver'), [
      'commands.0.id',
    ])
    const limit = fixed.text.lastIndexOf('quantity')
    assert.deepEqual(definitions(fixed, limit, 'quantity'), [
      'game.systems.0.rules.0.trigger.fields.0.id',
    ])
    const cmd = structuredClone(store)
    cmd.commands[0].input = recordInput(count, field('Marker', numberInput(0, 5)))
    assert.deepEqual(complete(document(cmd, format)).labels, ['freight'])
    const opaque = document(
      { version: 1, compose: [{ use: 'other', options: { kind: 'payload', field: 'Marker' } }] },
      format,
    )
    assert.deepEqual(complete(opaque).labels, [])
    assert.deepEqual(definitions(opaque, opaque.text.indexOf('Marker'), 'Marker'), [])
  }
})

test('A sweep only offers events common to its layer. A grant does not offer an action already held by this peer', () => {
  const games = domain(
    entity('C', when(fill, emit('other')), when(event('external'), emit('other'))),
    entity('A', when(fill, emit('first')), when(event('single'), emit('first'))),
    entity('B', when(fill, emit('second'))),
    sphere('C', [0, 0, 0], 1, 'outside'),
    sphere('A', [1, 0, 0], 1, 'inside'),
    sphere('B', [2, 0, 0], 1, 'inside'),
    sweep('cast', 'Marker', { layer: 'inside', from: [0, 0, 0], to: [3, 0, 0], value: entry }),
  )
  const grants = network(
    manifest,
    command('another', 'fill', 'West', entry),
    grant('Bo', 'another'),
    grant('Ada', 'Marker'),
  )
  for (const format of formats) {
    const offered = complete(document(games, format))
    assert.deepEqual(offered.labels, ['fill'])
    const fixed = offered.apply('fill')
    assert.deepEqual(tools.diagnostics(fixed), [])
    assert.deepEqual(definitions(fixed, fixed.text.lastIndexOf('fill') + 1, 'fill'), [
      'game.entities.1.rules.0.trigger.name',
      'game.entities.2.rules.0.trigger.name',
    ])
    const grantEdit = complete(document(grants, format))
    assert.deepEqual(grantEdit.labels, ['another'])
    assert.deepEqual(tools.diagnostics(grantEdit.apply('another')), [])
  }
})

test('Batch, delivery and failure reports use their own data contracts without dispatch or a bound game', () => {
  const plan = compileGame(depot)
  const orders = batch(message('fill', entry, 'East'))
  const run = plan.create()
  const created = run.eventBuffer(2)
  if (!created.ok) assert.fail()
  const buffer = created.value
  const failures = plan.failurePaths()
  if (!failures.ok) assert.fail()
  assert.equal(buffer.append(orders).ok, true)
  const report = buffer.drain()
  if (!report.ok) assert.fail()
  const documents: unknown[] = [orders, report.value, failures.value]
  for (const format of formats) {
    for (const doc of documents) assert.deepEqual(tools.diagnostics(document(doc, format)), [])
    const bad = document({ ...orders, items: [{ event: 'fill', value: { x: true } }] }, format)
    assert.ok(tools.diagnostics(bad).length)
    const offer = complete(document({ ...orders, items: [{ event: 'fill', Marker: 1 }] }, format))
    assert.deepEqual(offer.labels.sort(), ['entity', 'value'])
  }
  run.dispose()
})

test('Only strict, in-range source tokens resolve. Escapes, quotes, comments, stale text and non-symbols are distinct', () => {
  const original = document(store, 'json')
  const at = original.text.lastIndexOf('"freight"')
  const escaped = {
    ...original,
    text: original.text.slice(0, at) + '"fr\\u0065ight"' + original.text.slice(at + 9),
  }
  assert.deepEqual(definitions(escaped, at + 4, 'freight'), [
    'game.systems.0.rules.0.trigger.fields.1.id',
  ])
  assert.deepEqual(definitions(original, original.text.indexOf('1.5'), 'freight'), [])
  assert.deepEqual(definitions(document(store, 'yaml'), 3, 'freight'), [])
  for (const i of [-1, 0.1, original.text.length + 1]) {
    const result = tools.definitions(original, i)
    assert.ok(!result.ok && result.error.code === 'language.offset')
  }
  assert.equal(tools.definitions({ ...original, text: '{"kind":"domain",' }, 4).ok, false)
})

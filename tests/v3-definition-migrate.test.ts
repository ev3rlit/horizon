import test from 'node:test'
import assert from 'node:assert/strict'
import { migrateUI } from '../packages/engine/src/ui/migrate.js'
import { compile } from '../packages/engine/src/ui/run.js'
import { value, problem } from './support/operation.js'

test('W01 W03 · migration preserves old maxima, editable text and original saturated values', () => {
  const children = [
    { kind: 'progress', id: 'bar', label: '체력', value: 75 },
    { kind: 'text', id: 'title', value: '체력' },
  ]
  const panel = { kind: 'panel', id: 'panel', children }
  const game = value(migrateUI([panel], 'game', 'display'))
  const editor = value(
    migrateUI(
      [
        { item: { kind: 'progress', id: 'bar', label: '체력' }, source: ['parts', 1, 'row'] },
        { item: { kind: 'text', id: 'title', label: '이름' }, source: ['parts', 2, 'row'] },
      ],
      'editor',
      'fields',
    ),
  )
  const open = (doc: typeof game, inputs: Record<string, unknown>) =>
    value(value(value(compile(doc.definition)).prepare({ inputs })).commit())
  const a = open(game, {}),
    b = open(editor, { bar: 75, title: '차량' })
  const [bar, label] = a.read()!.children[0].children
  assert.deepEqual([bar.props.value, bar.props.max, label.kind], [1, 1, 'text'])
  const [input, field] = b.read()!.children
  assert.deepEqual([input.props.value, input.props.max, field.props.role], [75, 100, 'textbox'])
  assert.deepEqual(game.original, [panel])
  assert.equal(Object.isFrozen(panel), false)
  assert.deepEqual(editor.origins[0].path, ['parts', 1, 'row'])
  a.dispose()
  b.dispose()
  const normalized = value(
    migrateUI([{ ...panel, children: [{ ...children[0], value: 0.75 }] }], 'game', 'display'),
  )
  const c = open(normalized, {})
  assert.equal(c.read()!.children[0].children[0].props.value, 0.75)
  c.dispose()
  assert.ok(problem(migrateUI([{ ...panel, width: 96 }], 'game', 'display')))
  assert.ok(problem(migrateUI([panel, { ...panel, id: 'other' }], 'game', 'display')))
})

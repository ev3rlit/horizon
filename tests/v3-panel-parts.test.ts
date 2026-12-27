import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ui } from 'everlight-engine/ui'
import type { Result } from 'everlight-engine/result'
import { valueField, draftField, recordList } from '@everlight/foundation/tools'
function take<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}

test('foundation parts only read their arguments and emit the untouched local draft', () => {
  const tool = ui.tool({
    id: 'form',
    version: 1,
    inputs: { items: { type: 'list' } },
    outputs: { edit: { type: 'record' } },
    body: ui.group('body', [
      valueField({ key: 'level', label: 'Level', text: 0, unit: 'm' }),
      draftField({
        key: 'draft',
        label: 'Level',
        field: 'level',
        raw: '4.',
        error: '',
        disabled: false,
      }),
      recordList({
        key: 'records',
        label: 'Entries',
        items: ui.input('items'),
        keyBy: ui.item('key'),
        row: ui.text('item', ui.item('title')),
      }),
    ]),
  })
  const events: unknown[] = []
  const session = take(
    take(
      take(ui.compile(tool)).prepare(
        {
          inputs: { items: [{ key: 'first', title: 'One' }] },
          emit: (port, args) => events.push([port, args]),
        },
        { mode: 'live' },
      ),
    ).commit(),
  )
  const [value, draft, list] = session.read()!.children
  assert.deepEqual(
    value.children.map((x) => x.props.text),
    ['Level', 0, 'm'],
  )
  assert.equal(list.children[1].children[0].props.text, 'One')
  const control = draft.children[0].children[1]
  assert.equal(control.props.value, '4.')
  take(session.dispatch(control.key, 'edit', { raw: '-.' }))
  assert.deepEqual(events, [['edit', { field: 'level', raw: '-.' }]])
  assert.equal(session.inspect().requests, 0)
  session.dispose()
})

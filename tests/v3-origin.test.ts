import test from 'node:test'
import assert from 'node:assert/strict'
import { ui, type ViewNode } from 'everlight-engine/ui'
import { traceWidgetOrigin, type WidgetOriginFile } from '../packages/editor/src/panels/widget-origin.js'
import { workspace, catalog, sample } from '../examples/interface-v3/fleet.js'
import { value } from './support/operation.js'

function flatten(view: ViewNode): ViewNode[] {
  return [view, ...view.children.flatMap(flatten)]
}

test('W04 HUD selection follows its own placement, typed reads and action links', () => {
  const plan = value(ui.compile(workspace, catalog))
  const session = value(value(plan.prepare({ inputs: sample }, { placement: 'hud' })).commit())
  const node = flatten(session.read()!).find((n) => n.props.role === 'button')!
  const selection = { node, placement: 'hud', revision: 5 }
  const route = traceWidgetOrigin(plan, selection, [])
  assert.equal(route.readOnly, true)
  assert.deepEqual(route.chain.map((o) => o.ref?.id).filter(Boolean), ['durability', 'button'])
  assert.deepEqual(route.chain[0].path, ['placements', 2, 'use'])
  assert.ok(
    route.fields.some((f) => f.path.at(-1) === 'amount' && JSON.stringify(f.value).includes('"a"')),
  )
  assert.deepEqual(
    route.actions.map((f) => f.path.at(-1)),
    ['inspect', 'activate', 'activate'],
  )
  assert.equal(traceWidgetOrigin(plan, { node, revision: 5 }, []).chain.length, 0)
  assert.equal(session.inspect().requests, 0)
  session.dispose()
})

const widget = ui.define({
  kind: 'widget',
  id: 'probe',
  version: 1,
  body: ui.group('root', [
    ui.text('title', '내구도'),
    ui.control('inspect', { role: 'button', name: '장비 보기' }),
  ]),
})
const path = ['body', 'children', 1, 'name']
function fixture(d = widget) {
  const plan = value(ui.compile(d))
  const session = value(value(plan.prepare({ inputs: {} })).commit())
  const node = flatten(session.read()!).find((n) => n.props.role === 'button')!
  session.dispose()
  return { plan, selection: { node, revision: 3, field: ['name'] } }
}

for (const format of ['json', 'yaml'] as const)
  test('W04 UTF8 ' + format + ' ranges include only the selected field', () => {
    const text = value(ui.write(widget, format))
    const { plan, selection } = fixture(value(ui.read(text, format)))
    const file = { format, file: 'probe.' + format, text, revision: 3 }
    const trace = traceWidgetOrigin(plan, selection, [file])
    assert.deepEqual(trace.path, path)
    assert.equal(trace.readOnly, false)
    const [a, b] = trace.target!.span
    assert.equal(Buffer.from(text).subarray(a, b).toString().replaceAll('"', ''), '장비 보기')
    assert.equal(
      traceWidgetOrigin(plan, selection, [{ ...file, text: text.replace('장비 보기', '상세') }])
        .readOnly,
      true,
    )
    assert.equal(traceWidgetOrigin(plan, selection, [{ ...file, revision: 2 }]).readOnly, true)
    assert.equal(traceWidgetOrigin(plan, selection, [file, file]).readOnly, true)
  })

for (const format of ['ts', 'tsx'] as const)
  test(
    'W04 ' + format + ' literal location must be unique, in bounds and round trip to the field',
    () => {
      const { plan, selection } = fixture()
      const text =
        format === 'ts'
          ? '/* 내구도 */ ui.control("inspect",{name:"장비 보기"})'
          : '<button key="inspect" name="장비 보기"/>'
      const start = Buffer.byteLength(text.slice(0, text.indexOf('"장비 보기"')))
      const span: [number, number] = [start, start + Buffer.byteLength('"장비 보기"')]
      const file: WidgetOriginFile = {
        format,
        file: 'probe.' + format,
        text,
        revision: 3,
        declaration: widget,
        literals: [{ path, span }],
      }
      assert.deepEqual(traceWidgetOrigin(plan, selection, [file]).target?.span, span)
      for (const invalid of [
        { ...file, text: text + text },
        { ...file, literals: [] },
        { ...file, literals: [...file.literals, ...file.literals] },
        { ...file, text: text.replace('장비 보기', '상세') },
        { ...file, revision: 2 },
      ])
        assert.equal(traceWidgetOrigin(plan, selection, [invalid]).readOnly, true)
      assert.equal(
        traceWidgetOrigin(plan, { ...selection, node: { ...selection.node, key: 'probe/inspect' } }, [
          file,
        ]).readOnly,
        true,
      )
    },
  )

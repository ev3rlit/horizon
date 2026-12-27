import assert from 'node:assert/strict'
import test from 'node:test'
import { ui, presentation } from 'everlight-engine/ui'
import {
  widgetDocument,
  restoreWidgetDocument,
  defineWidgetTool,
  registerProjectTools,
  projectDesk,
  ProjectWorkspace,
  restoreProjectDesk,
} from '../src/project'

const label = ui.define({
  kind: 'widget',
  id: 'label',
  version: 1,
  inputs: { text: { type: 'string' } },
  body: ui.text('show', ui.input('text')),
})
const original = ui.define({
  kind: 'widget',
  id: 'status',
  version: 1,
  inputs: { title: { type: 'string' } },
  outputs: { inspect: { type: 'record' } },
  body: ui.group(
    'body',
    [
      ui.use('title', ui.ref('team', 'label', 1), { text: ui.input('title') }),
      ui.control('open', { role: 'button', name: '상세', outputs: { activate: ui.emit('inspect') } }),
    ],
    { layout: ui.distribute('block') },
  ),
})
const options = { lock: { catalog: { team: [label] }, releases: { team: '1.0' } }, allowed: () => true }
const command = {
  commandId: 'first',
  baseRevision: 0,
  scope: 'definition' as const,
  document: 'status',
  path: ['body', 'children', 'open', 'name'],
  before: '상세',
  after: '비교',
}
test('W01 W04 W13 - a shared widget document follows placements and restores with approved dependencies', () => {
  const model = widgetDocument(original, options)
  const samples = presentation({ title: 'Private data A' })
  const first = model.open(samples)
  const second = model.open({ read: () => ({ title: 'Private data B' }) })
  const firstFrame = first.read()
  assert.equal(firstFrame.frame.items[0].text, 'Private data A')
  assert.equal(second.read().frame.items[0].text, 'Private data B')
  const button = firstFrame.frame.items[1]
  assert.equal(first.input(button.action!, { kind: 'activate', key: button.key }), true)
  assert.equal(first.read().last?.port, 'inspect')
  assert.equal(second.read().last, undefined)
  samples.publish({ title: 'Current title' })
  assert.equal(first.read().frame.items[0].text, 'Current title')
  assert.equal(model.apply(command).ok, true)
  assert.equal(first.read().frame.items[1].name, '비교')
  assert.equal(second.read().frame.items[1].name, '비교')
  assert.equal(model.apply({ ...command, commandId: 'stale' }).ok, false)
  assert.equal(model.undo('undo').ok, true)
  assert.equal(second.read().frame.items[1].name, '상세')
  assert.equal(model.redo('redo').ok, true)
  const makeTools = (document: typeof model) =>
    registerProjectTools([
      defineWidgetTool({
        id: 'status',
        title: '상태 보기',
        document,
        sample: () => samples,
        fields: [{ label: '행동 이름', path: command.path }],
      }),
    ])
  const tools = makeTools(model)
  const ws = new ProjectWorkspace(
    tools,
    projectDesk('garage', tools, [{ id: 'left', kind: 'status', position: [0, 12] }]),
  )
  ws.duplicate('left', [520, 12], [360, 300])
  const serialized = JSON.stringify({ widget: model.save(), layout: ws.exportLayout() })
  assert.ok(!serialized.includes('Private data') && !serialized.includes('Current title'))
  const archive = JSON.parse(serialized)
  first.dispose()
  second.dispose()
  assert.equal(samples.subscribers, 0)
  assert.equal(first.read().view, null)
  const restored = restoreWidgetDocument(archive.widget, { ...options, allowed: () => false })
  const next = restored.open({ read: () => ({ title: 'C' }) })
  assert.equal(next.read().frame.items[1].name, '비교')
  assert.equal(next.read().last, undefined)
  assert.equal(restored.apply({ ...command, before: '비교', after: '수정' }).ok, false)
  assert.deepEqual(restoreProjectDesk(makeTools(restored), 'garage', archive.layout), ws.read())
  assert.throws(() =>
    restoreWidgetDocument(archive.widget, {
      ...options,
      lock: { ...options.lock, releases: { team: '2.0' } },
    }),
  )
  next.dispose()
})
test('W12 - preview refuses effects and drops stale input when its observation is revoked', () => {
  const effect = ui.ref('game', 'repair', 1)
  const source = ui.define({
    kind: 'widget',
    id: 'repair',
    version: 1,
    effects: { repair: effect },
    body: ui.control('repair', {
      role: 'button',
      name: '수리',
      outputs: { activate: ui.request('repair', {}) },
    }),
  })
  const store = presentation({})
  let permitted = true
  const model = widgetDocument(source, {
    ...options,
    lock: { ...options.lock, providers: [{ ...effect, build: 'game1', target: 'game' }] },
  })
  const view = model.open({
    read() {
      if (!permitted) throw Error('revoked')
      return {}
    },
    subscribe: store.subscribe,
  })
  const button = view.read().frame.items[0]
  assert.equal(view.input(button.action!, { kind: 'activate', key: button.key }), false)
  assert.equal(view.read().error, 'ui.denied')
  permitted = false
  store.publish({})
  assert.equal(view.read().view, null)
  assert.equal(view.read().frame.items.length, 0)
  assert.equal(view.input(button.action!, { kind: 'activate', key: button.key }), false)
  view.dispose()
  assert.equal(store.subscribers, 0)
})

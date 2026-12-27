/** Re-open a received display, combine it with a comparison inspector and publish another tool. */
import { ui, type Definition, type Fields, type Catalog } from 'everlight-engine/ui'
import { editDocument, restore } from 'everlight-engine/ui/authoring'
import { layoutFrame } from '@everlight/game-ui/portable'
import type { Result } from 'everlight-engine/result'

function ok<T>(r: Result<T>) {
  if (!r.ok) throw new Error(JSON.stringify(r.error))
  return r.value
}
export function publish(catalog: Catalog, meter: Definition) {
  const ref = ui.ref('consumer', meter.id, 1)
  const port = { type: 'range', unit: 'durability' }
  const paired = ui.tool({
    id: 'paired',
    version: 1,
    inputs: { pinned: port, current: port, selected: port },
    outputs: { inspect: { type: 'record' } },
    body: ui.group(
      'panel',
      [
        ui.use('reading', ref, { title: '고정', amount: ui.input('pinned') }),
        ui.use(
          'comparison',
          ui.ref('everlight', 'comparison', 1),
          { a: ui.input('pinned'), b: ui.input('current') },
          { inspect: ui.emit('inspect') },
        ),
      ],
      { layout: ui.distribute('block') },
    ),
  })
  const command = {
    scope: 'definition' as const,
    document: paired.id,
    commandId: 'connect',
    baseRevision: 0,
    path: ['body', 'children', 'comparison', 'inputs', 'b'],
    before: ui.input('current'),
    after: ui.input('selected'),
  }
  const edit = ok(
    editDocument(paired, { catalog, allowed: (c) => c.path.join('.') === command.path.join('.') }),
  )
  const proposal = ok(edit.reviewer(() => true)(command))
  ok(proposal.read('diff'))
  ok(ok(proposal.approve())())
  const inspector = ui.derive(
    ui.ref('everlight', 'valueInspector', 1),
    { id: 'adjust', kind: 'tool', version: 1 },
    ui.replace(['body', 'valueEditor'], ui.ref('everlight', 'slider', 1)),
  )
  const releases = { consumer: '1', relay: '1', everlight: '1', garage: '1.0.0' }
  const lock = { catalog: { ...catalog, garage: [edit.read().source, inspector] }, releases }
  const roots = [
    ui.ref('garage', 'paired', 1),
    ui.ref('relay', 'replay', 1),
    ui.ref('garage', 'adjust', 1),
  ]
  const bundle = ok(ui.pack(roots, lock))
  if (restore(bundle, { ...lock, catalog: { ...lock.catalog, consumer: [] } }).ok)
    throw Error('missing reference')
  return ok(restore(JSON.parse(JSON.stringify(bundle)), lock))
}

export function receive(catalog: Catalog) {
  const amount = (current: number) => ({ current, max: 100, unit: 'durability' })
  const plan = (id: string, pkg = 'garage') =>
    ok(
      ui.compile(
        catalog[pkg].find((d) => d.id === id)!,
        catalog,
      ),
    )
  const pane = plan('paired')
  const values = { pinned: amount(75), current: amount(10), selected: amount(40) }
  const session = ok(ok(pane.prepare({ inputs: values })).commit())
  const records = [75, 40, 60]
  const events: Fields[] = []
  const editor = ok(
    ok(
      plan('replay', 'relay').prepare({
        inputs: { record: 'lap', revision: 1, start: 0, end: 1 },
        emit: (_, args) => {
          events.push(args)
          ok(
            session.update({
              ...values,
              pinned: amount(records[Number(args.start)]),
              selected: amount(records[Number(args.end)]),
            }),
          )
        },
      }),
    ).commit(),
  )
  const read = () =>
    layoutFrame(session.read(), 400, 200)
      .items.filter((i) => i.role === 'meter')
      .map((i) => i.value)
  const before = read()
  const items = layoutFrame(editor.read(), 320, 300).items
  ok(editor.dispatch(items[1].key, 'preview', { value: 2 }))
  ok(editor.dispatch(items[2].key, 'activate'))
  const after = read()
  const adjustment = ok(
    ok(plan('adjust').prepare({ inputs: { label: '밝기', confirmed: 40 } })).commit(),
  )
  const control = layoutFrame(adjustment.read(), 320, 100).items[0].role
  const requests = session.inspect().requests + editor.inspect().requests + adjustment.inspect().requests
  editor.dispose()
  adjustment.dispose()
  session.dispose()
  return { before, after, requests, events: events.length, control }
}

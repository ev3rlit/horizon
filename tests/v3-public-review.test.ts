import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { workspace, catalog } from '../examples/interface-v3/fleet'
import { ui } from 'everlight-engine/ui'
import { layoutFrame } from '@everlight/game-ui/portable'
import { editDocument, restore, type Proposal } from 'everlight-engine/ui/authoring'
import type { Result } from 'everlight-engine/result'
import { publish, receive } from '../examples/interface-v3/publish'
import { segmented } from '../examples/interface-v3/fleet'
function ok<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
test('UX12 P3-1 replay the public-only model proposal through a separately authorized reviewer', () => {
  const { response } = JSON.parse(readFileSync('examples/interface-v3/ux12.json', 'utf8'))
  const permitted = (c: Proposal) =>
    c.document === 'workspace' &&
    c.scope === 'placement' &&
    c.path.join('.') === 'placements.world.overrides.width' &&
    Number.isInteger(c.after) &&
    Number(c.after) >= 80 &&
    Number(c.after) <= 640
  const editor = ok(editDocument(workspace, { catalog, allowed: permitted }))
  const writer = editor.reviewer((action, c) => action === 'propose' && permitted(c))
  const review = editor.reviewer((_, c) => permitted(c))
  const before = editor.read()
  const proposal = ok(writer(response))
  assert.equal(proposal.approve().ok, false)
  assert.equal(proposal.read('diff').ok, false)
  assert.equal(writer({ ...response, path: ['placements', 'hud', 'overrides', 'width'] }).ok, false)
  const checked = ok(review(response))
  assert.equal(ok(checked.read('diff')).after, 96)
  const approve = ok(checked.approve())
  assert.equal(editor.read(), before)
  ok(approve())
  const expected = structuredClone(before.source)
  expected.placements![3].overrides!.width = 96
  assert.deepEqual(editor.read().source, expected)
  assert.equal(approve().ok, false)
  ok(editor.undo('undo'))
  assert.deepEqual(editor.read().source, before.source)
  assert.equal(approve().ok, false)
})
test('P3-4 reconnect a single comparison field and republish with the independent editor', () => {
  const archive = publish({ ...catalog, consumer: [segmented] }, segmented)
  assert.deepEqual(receive(archive.catalog), {
    before: [75, 75, 40],
    after: [75, 75, 60],
    events: 1,
    requests: 0,
    control: 'slider',
  })
})

test('P3-4 a private selection and a live press never cross the package boundary', () => {
  const { catalog: defs, roots, manifest } = publish({ ...catalog, consumer: [segmented] }, segmented)
  const panel = defs.garage.find((d) => d.id === 'paired')!
  const inputs = {
    pinned: { current: 75, max: 100, unit: 'durability' },
    current: { current: 30, max: 60, unit: 'durability' },
    selected: { current: 39, max: 100, unit: 'durability' },
  }
  const selected: string[] = []
  const plan = ok(ui.compile(panel, defs))
  const writer = ok(
    ok(
      plan.prepare(
        { inputs, id: 'private-session', emit: (_, a) => selected.push('private-' + a.id) },
        { mode: 'live' },
      ),
    ).commit(),
  )
  const button = layoutFrame(writer.read(), 600, 300).items.find((i) => i.action)!
  ok(writer.dispatch(button.key, 'activate'))
  assert.deepEqual(selected, ['private-a'])
  const pending = writer.begin(button.key)!
  assert.equal(writer.inspect().pending, 1)
  const releases = Object.fromEntries(
    Object.entries(manifest).map(([pkg, entry]) => [pkg, entry.version]),
  )
  const raw = JSON.stringify(ok(ui.pack(roots, { catalog: defs, releases })))
  assert.doesNotMatch(raw, /private-|"current":39/)
  const restored = ok(restore(JSON.parse(raw), { catalog: defs, releases }))
  const target = restored.catalog.garage.find((d) => d.id === 'paired')!
  const reader = ok(
    ok(
      ok(ui.compile(target, restored.catalog)).prepare({
        inputs: { ...inputs, selected: inputs.pinned },
      }),
    ).commit(),
  )
  assert.equal(reader.inspect().pending, 0)
  assert.equal(reader.release(pending), false)
  assert.equal(reader.inspect().requests, 0)
  assert.equal(writer.inspect().pending, 1)
  reader.dispose()
  writer.dispose()
})

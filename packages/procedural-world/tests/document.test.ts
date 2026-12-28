import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { stringify } from 'yaml'
import { ok, err, issue, type Result } from 'everlight-engine/result'
import {
  openRecipe,
  openWorldDocument,
  readWorldRecipe,
  compileProceduralWorld,
  limits,
  worldBudget,
  type AuthorPorts,
  type FrameKey,
  type Edit,
} from '../src/index.js'

const read = (path: string) => readFileSync(new URL('../../../' + path, import.meta.url), 'utf8')
const worldText = read('examples/procedural-world/red-mesa/red-mesa.world.json')
const modelText = read('examples/procedural-modeling/pickup/talus.model.json')
const path = ['anchors', 5, 'offsetM']
function value<T>(r: Result<T>) {
  assert.ok(r.ok, JSON.stringify(!r.ok && r.error))
  return r.value
}
function error(r: Result<unknown>, code: string) {
  assert.ok(!r.ok, code)
  assert.equal(r.error.code, code)
}
function open(ports?: AuthorPorts) {
  return value(openRecipe(worldText, modelText, ports))
}
const inputs = [
  ['main', path, 12, ['basin', 'watershed', 'pickup', 'light']],
  ['pickup', ['values', 'bedLength'], 2080, ['basin', 'watershed', 'main', 'landscape', 'light']],
  ['facades', ['overrides', 0, 'finish'], 'sand', ['basin', 'main', 'finished', 'sites', 'pickup']],
  ['light', ['preset'], 'sunset', ['basin', 'watershed', 'main', 'facades', 'landscape', 'pickup']],
] as const

for (const [node, args, change, reused] of inputs)
  test('edit, cold delivery and restore ' + node, () => {
    const doc = open()
    const original = value(doc.active())
    assert.equal(doc.text(), worldText)
    const candidate = value(doc.stage(node, args, change))
    assert.equal(doc.publication, 1)
    assert.ok(candidate.rebuilt.includes(node))
    assert.ok(candidate.rebuilt.includes('drive'))
    for (const id of reused) {
      assert.equal(candidate.products[id], original.products[id])
      assert.ok(candidate.reused.includes(id))
    }
    value(doc.publish(candidate))
    assert.equal(doc.dirty, true)
    const packed = value(doc.pack())
    assert.equal(packed.files[1].text, modelText)
    const cold = value(openRecipe(JSON.stringify(packed)))
    assert.deepEqual(value(cold.active()).cut.products, value(doc.active()).cut.products)
    assert.equal(value(cold.active()).cut.content, candidate.source.content)
    assert.deepEqual(value(cold.pack()), packed)
    value(doc.undo())
    assert.deepEqual(value(doc.active()).cut.products, original.cut.products)
    assert.equal(doc.text(), worldText)
    assert.equal(doc.dirty, false)
    assert.equal(doc.publication, 3)
    value(doc.redo())
    assert.deepEqual(doc.recipe, candidate.recipe)
    assert.equal(doc.publication, 4)
    value(doc.change(node, args, change))
    assert.equal(doc.publication, 4)
    value(doc.undo())
    value(doc.change('main', path, 3))
    assert.equal(doc.canRedo, false)
    error(doc.redo(), 'pw.conflict')
    cold.dispose()
    doc.dispose()
  })
test('one addressable batch validates target identity, overlap and prior values before publication', async () => {
  const doc = open()
  const edit: Edit = {
    scope: doc.scope,
    basePublication: 1,
    request: 2,
    kind: 'detail',
    changes: [
      { node: 'main', path, before: 0, value: 12, targetId: 'bend-01' },
      { node: 'light', path: ['preset'], before: 'day', value: 'sunset' },
    ],
  }
  const first = edit.changes[0]
  for (const invalid of [{ targetId: 'other' }, { before: 7 }])
    error(await doc.edit({ ...edit, changes: [{ ...first, ...invalid }] }), 'pw.conflict')
  error(await doc.edit({ ...edit, changes: [first, first] }), 'pw.conflict')
  error(await doc.edit({ ...edit, kind: 'preview' }), 'pw.schema')
  error(await doc.edit({ ...edit, basePublication: 0 }), 'pw.stale')
  error(await doc.edit({ ...edit, scope: { ...doc.scope, generation: 0 } }), 'pw.stale')
  const next = value(await doc.edit(edit))
  value(doc.publish(next))
  assert.equal(doc.recipe.nodes[2].args.anchors[5].offsetM, 12)
  assert.equal(doc.recipe.nodes[9].args.preset, 'sunset')
  value(doc.undo())
  assert.equal(doc.canUndo, false)
  assert.equal(doc.text(), worldText)
})
test('old candidates, replay, unsupported ground and preview cannot replace a live detail cut', () => {
  const releases: number[] = []
  const doc = open({ discard: (c) => releases.push(c.request) })
  const old = value(doc.stage('main', path, 1))
  const preview = value(doc.stage('main', path, 2, 'preview'))
  error(doc.publish(preview), 'pw.stale')
  error(doc.publish(old), 'pw.stale')
  doc.cancel(preview)
  doc.cancel(preview)
  const driving = value(doc.stage('main', path, 3))
  error(doc.publish(driving, { stationary: false, supported: true }), 'pw.contact')
  error(doc.publish(driving), 'pw.stale')
  const unsupported = value(doc.stage('main', path, 4))
  error(doc.publish(unsupported, { stationary: true, supported: false }), 'pw.contact')
  assert.equal(doc.text(), worldText)
  assert.equal(doc.publication, 1)
  assert.equal(doc.canUndo, false)
  assert.deepEqual(releases, [2, 3, 4, 5])
  const next = value(doc.stage('main', path, 5))
  value(doc.publish(next))
  error(doc.publish(next), 'pw.stale')
  error(doc.pack(1), 'pw.stale')
  const other = open()
  error(other.publish(next), 'pw.stale')
  error(doc.change('pickup', ['values', 'bedLength'], 2000000), 'pw.schema')
  value(doc.stage('main', path, 6))
  doc.dispose()
  doc.dispose()
  assert.deepEqual(releases, [2, 3, 4, 5, 7])
  error(doc.active(), 'pw.stale')
})
test('selection belongs to the last seen device frame and the active publication', () => {
  const doc = open()
  const frame: FrameKey = {
    scope: doc.scope,
    tick: 13,
    device: 1,
    view: 'drive',
    seq: 1,
    quality: 'detail',
    publication: 1,
  }
  const hit = { node: 'main', path, key: ['main', 'bend-01'] }
  error(doc.locate(frame, hit), 'pw.stale')
  value(doc.confirm(frame))
  const origin = value(doc.locate(frame, hit))
  assert.equal(origin.definition.file, 'red-mesa.world.json')
  assert.equal(worldText.slice(origin.definition.start.offset, origin.definition.end.offset), '0')
  error(doc.confirm({ ...frame, quality: 'preview' }), 'pw.stale')
  value(doc.confirm({ ...frame, seq: 2 }))
  error(doc.locate(frame, hit), 'pw.stale')
  error(doc.confirm(frame), 'pw.stale')
  value(doc.confirm({ ...frame, device: 2 }))
  error(doc.confirm({ ...frame, seq: 3 }), 'pw.stale')
  value(doc.change('main', path, 11))
  error(doc.confirm({ ...frame, device: 2, seq: 2 }), 'pw.stale')
  error(doc.locate({ ...frame, device: 2 }, hit), 'pw.stale')
})
test('host file revision compare-and-swap preserves newer dirty edits and a failed save', async () => {
  let finish!: (r: Result<string>) => void
  const doc = open({
    fileRevision: 'v1',
    save: async () =>
      new Promise((r) => {
        finish = r
      }),
  })
  value(doc.change('main', path, 3))
  const first = doc.save('v1')
  error(await doc.save('v1'), 'pw.conflict')
  value(doc.change('main', path, 5))
  finish(ok('v2'))
  value(await first)
  assert.equal(doc.dirty, true)
  error(await doc.save('v1'), 'pw.conflict')
  const denied = doc.save('v2')
  finish(err(issue('pw.storage')))
  error(await denied, 'pw.storage')
  assert.equal(doc.dirty, true)
  const last = doc.save('v2')
  finish(ok('v3'))
  value(await last)
  assert.equal(doc.dirty, false)
})
test('Execution stamps feed independent build ports in order and support cancellation', async () => {
  const files = [
    { path: 'red-mesa.world.json', text: worldText },
    { path: 'talus.model.json', text: modelText },
  ]
  const source = value(readWorldRecipe({ entry: files[0].path, files }))
  const plan = value(compileProceduralWorld(source))
  const request = {
    scope: { id: 'world', generation: 1 },
    request: 1,
    kind: 'detail' as const,
    basePublication: 0,
  }
  const traced: string[] = []
  const result = value(
    await plan.evaluate(request, {
      produce(node, inputs, ticket) {
        assert.equal(ticket.clock, 'author')
        for (const dep of Object.values(inputs)) assert.ok(traced.includes(dep.id))
        traced.push(node.id)
        return node.id
      },
    }),
  )
  assert.deepEqual(traced, source.order)
  assert.equal(result.products.drive.value, 'drive')
  assert.equal(result.ticket.path.at(-1), 'drive')
  const cancelled = new AbortController()
  cancelled.abort()
  error(await plan.evaluate(request, { signal: cancelled.signal }), 'pw.cancelled')
  error(
    await plan.evaluate(request, {
      produce() {
        throw new Error('unavailable')
      },
    }),
    'pw.incomplete',
  )
})
test('charge shared resources once and avoid partial CPU allocation on device failure', () => {
  const budget = worldBudget({ ...limits, cpuBytes: 64, deviceBytes: 32 })
  const resource = {}
  const first = value(budget.reserve(resource, 64, 32))
  const second = value(budget.reserve(resource, 64, 32))
  first()
  first()
  error(budget.reserve(resource, 0, 0), 'pw.conflict')
  error(budget.reserve({}, 0, 1), 'pw.budget')
  assert.deepEqual(budget.usage(), { cpuBytes: 64, deviceBytes: 32 })
  second()
  error(budget.reserve({}, 64, 33), 'pw.budget')
  error(budget.reserve({}, Number.MAX_VALUE, 0), 'pw.budget')
  assert.deepEqual(budget.usage(), { cpuBytes: 0, deviceBytes: 0 })
})

test('no cache crosses a generation, forged product set, or producer implementation', async () => {
  const doc = open()
  const plan = value(compileProceduralWorld(doc.source))
  const req = { scope: doc.scope, basePublication: 1, request: 2, kind: 'detail' as const }
  const { products: previous } = value(doc.active())
  const reused = value(await plan.evaluate({ ...req, previous }))
  assert.deepEqual(reused.rebuilt, [])
  error(await plan.evaluate({ ...req, previous: { ...previous } }), 'pw.stale')
  error(
    await plan.evaluate({ ...req, previous, scope: { ...doc.scope, generation: 100000 } }),
    'pw.stale',
  )
  error(await plan.evaluate({ ...req, previous }, { produce: () => 1 }), 'pw.stale')
  doc.dispose()
})
test('a root containing the package name is not a delivery, and a frame cannot go backwards', () => {
  const x = JSON.parse(worldText)
  x.id = 'procedural-world-package'
  const doc = value(openRecipe(JSON.stringify(x), modelText))
  const frame: FrameKey = {
    scope: doc.scope,
    seq: 1,
    publication: 1,
    view: 'drive',
    device: 1,
    tick: 7,
    quality: 'detail',
  }
  value(doc.confirm(frame))
  error(doc.confirm({ ...frame, seq: 2, tick: 6 }), 'pw.stale')
  error(doc.confirm({ ...frame, seq: NaN }), 'pw.stale')
  doc.dispose()
})
test('YAML and JSON edits preserve comments, implicit offsets and nested delivery paths', () => {
  const yaml = ('# route\n' + stringify(JSON.parse(worldText)) + '# end\n').replaceAll('\n', '\r\n')
  for (const [ext, text] of [
    ['json', worldText],
    ['yaml', yaml],
  ]) {
    const entry = 'routes/demo.world.' + ext
    const source = value(
      readWorldRecipe({
        entry,
        files: [
          { path: entry, text },
          { path: 'routes/talus.model.json', text: modelText },
        ],
      }),
    )
    const doc = value(openWorldDocument(value(compileProceduralWorld(source))))
    const address = ['anchors', 6, 'offsetM']
    value(doc.change('main', address, 0))
    assert.equal(doc.publication, 1)
    value(doc.change('main', address, 2))
    value(doc.change('main', path, 12))
    const edit = doc.text()
    if (ext === 'yaml') {
      assert.ok(edit.startsWith('# route\r\n') && edit.endsWith('# end\r\n'))
      assert.doesNotMatch(edit, /(?<!\r)\n/)
    }
    const reopened = value(openRecipe(JSON.stringify(value(doc.pack()))))
    assert.equal(reopened.text(), edit)
    assert.equal(reopened.recipe.nodes[2].args.anchors[6].offsetM, 2)
    assert.equal(reopened.recipe.nodes[2].args.anchors[5].offsetM, 12)
    value(doc.undo())
    value(doc.undo())
    assert.equal(doc.text(), text)
    doc.dispose()
    reopened.dispose()
  }
})
test('a failed newer edit discards old work exactly once without erasing undo', async () => {
  const released: number[] = []
  const doc = open({ discard: (c) => released.push(c.request) })
  value(doc.change('main', path, 1))
  const pending = value(doc.stage('main', path, 3))
  const edit: Edit = {
    scope: doc.scope,
    request: pending.request,
    basePublication: doc.publication,
    kind: 'detail',
    changes: [{ node: 'main', path, before: 1, value: 1e50, targetId: 'bend-01' }],
  }
  error(await doc.edit(edit), 'pw.stale')
  assert.deepEqual(released, [])
  error(await doc.edit({ ...edit, request: pending.request + 1 }), 'pw.space')
  assert.deepEqual(released, [pending.request])
  error(doc.publish(pending), 'pw.stale')
  assert.equal(doc.publication, 2)
  value(doc.undo())
  assert.equal(doc.text(), worldText)
  doc.dispose()
})

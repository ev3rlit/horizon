// Node 24 + tsx. No model project, browser, renderer or live game authority.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import type { Proposal } from 'everlight-engine/ui/authoring'
import { problem, value } from '../../../../../tests/support/operation.ts'

// Trace the source modules resolved in this run. This is not a production bundle size test.
const urls = new Set<string>()
const trace = registerHooks({
  resolve(id, context, next) {
    const result = next(id, context)
    urls.add(result.url)
    return result
  },
})
const modeling = () => [...urls].filter((url) => url.includes('/engine/src/modeling/'))
const { ui, presentation } = await import('everlight-engine/ui')
const uiImports = modeling()
  .map((url) => url.split('/').at(-1))
  .sort()
const { editDocument } = await import('everlight-engine/ui/authoring')
const { catalog, segmented } = await import('../../../../../examples/interface-v3/fleet.ts')
const { publish } = await import('../../../../../examples/interface-v3/publish.ts')
const { widgetDocument, restoreWidgetDocument } =
  await import('../../../../../packages/editor/src/panels/widget-document.ts')

// The published garage already uses "selected". Restore its original binding in a scratch
// document first so the actual editor under observation starts with an empty history.
const packaged = publish({ ...catalog, consumer: [segmented] }, segmented)
const paired = packaged.catalog.garage.find((d) => d.id === 'paired')!
const command: Proposal = {
  document: 'paired',
  commandId: 'connect',
  scope: 'definition',
  baseRevision: 0,
  path: ['body', 'children', 'comparison', 'inputs', 'b'],
  before: ui.input('current'),
  after: ui.input('selected'),
}
const lock = {
  catalog: packaged.catalog,
  releases: Object.fromEntries(Object.entries(packaged.manifest).map(([k, v]) => [k, v.version])),
}
const allowed = (p: Proposal) => p.path.join('.') === command.path.join('.')
const scratch = value(editDocument(paired, { catalog: lock.catalog, allowed }))
value(scratch.apply({ ...command, before: command.after, after: command.before }))
const doc = widgetDocument(scratch.read().source, { lock, allowed })
const amount = (current: number) => ({ current, max: 100, unit: 'durability' })
const inputs = (selected: number) => ({
  pinned: amount(75),
  current: amount(10),
  selected: amount(selected),
})
const sample = presentation(inputs(40))
const view = doc.open(sample, 400, 200)
function verify(step: string, revision: number, third: number, target = view) {
  const state = target.read()
  const meters = state.frame.items.filter((i) => i.role === 'meter').map((i) => i.value)
  assert.equal(state.revision, revision)
  assert.equal(state.last, undefined)
  assert.deepEqual(meters, [75, 75, third])
  console.log(JSON.stringify({ step, revision, meters }))
}
verify('current', 0, 10)
const before = doc.read()
assert.equal(problem(doc.apply({ ...command, path: ['body'] })).code, 'ui.denied')
const review = doc.reviewer((action) => action !== 'approve')
assert.equal(problem(value(review(command)).approve()).code, 'ui.denied')

// LC14. A second consumer refuses preparation. Earlier preparations must be discarded.
let discards = 0
const detachA = doc.follow('A', () => ({
  commit() {
    assert.fail('unexpected commit')
  },
  discard() {
    discards++
  },
}))
const detachB = doc.follow('B', () => {
  throw Error('prepare refused')
})
const rejected = problem(doc.apply(command))
assert.equal(rejected.code, 'engine.failed')
assert.equal(discards, 1)
assert.equal(doc.read(), before)
verify('preparation refused', 0, 10)
detachA()
detachB()

// A consumer now fails *after* commit. This is a synchronous fake view, not a device.
let attempts = 0
const detachC = doc.follow('C', () => ({
  commit() {
    attempts++
    throw Error('output refused')
  },
  discard() {},
}))
const receipt = value(doc.apply(command))
assert.deepEqual(receipt, { revision: 1, committed: true, failedViews: ['C'] })
verify('selected', 1, 40)
detachC()
assert.equal(value(doc.apply(structuredClone(command))), receipt)
assert.equal(attempts, 1)
assert.equal(problem(doc.apply({ ...command, after: command.before })).code, 'ui.conflict')
assert.equal(problem(doc.apply({ ...command, commandId: 'late' })).code, 'ui.conflict')
assert.equal(problem(doc.reviewer(() => true)(command)).code, 'ui.conflict')
console.log(JSON.stringify({ refused: rejected.code, discards, receipt, attempts }))

// LC13. A sample refresh changes the frame at the same document revision.
const selected = doc.read()
const archive = JSON.stringify(doc.save())
sample.publish(inputs(60))
verify('input only', 1, 60)
assert.equal(doc.read(), selected)
assert.equal(JSON.stringify(doc.save()), archive)
// LC14. A dispatcher can return successfully, then lose the output asynchronously.
let delivery: Promise<never> | undefined
const detachD = doc.follow('D', () => ({
  commit() {
    delivery = Promise.resolve().then(() => {
      throw Error('late output loss')
    })
  },
  discard() {},
}))
const undo = value(doc.undo('undo-1'))
assert.ok(delivery)
await assert.rejects(delivery, /late output loss/)
assert.deepEqual(undo.failedViews, [])
detachD()
verify('undo', 2, 10)
const retryUndo = problem(doc.undo('undo-1')).code
assert.equal(retryUndo, 'ui.history')
value(doc.redo('redo-1'))
verify('redo', 3, 60)
assert.equal(JSON.stringify(doc.save()), archive)
console.log(JSON.stringify({ undo, retryUndo, revision: doc.read().revision }))
view.dispose()
assert.equal(sample.subscribers, 0)

// Changed dependency locks cannot load the same source. A fresh session supplies its own inputs.
const wrongLock = { ...lock, releases: { ...lock.releases, consumer: '2' } }
assert.throws(() => restoreWidgetDocument(JSON.parse(archive), { lock: wrongLock, allowed }))
const restored = restoreWidgetDocument(JSON.parse(archive), { lock, allowed: () => false })
const reopened = restored.open(sample, 400, 200)
verify('reopen', 0, 60, reopened)
assert.equal(problem(restored.undo('old-history')).code, 'ui.history')
assert.equal(
  problem(restored.apply({ ...command, before: command.after, after: command.before })).code,
  'ui.denied',
)
sample.publish(inputs(37))
verify('new input', 0, 37, reopened)
reopened.dispose()
assert.equal(sample.subscribers, 0)

const widgetImports = modeling().length
assert.equal(
  [...urls].some((url) => url.includes('/procedural-modeling/pickup/')),
  false,
)
// Only after the narrow run, compare the larger public editor module.
const project = await import('../../../../../packages/editor/src/project.ts')
assert.equal(project.widgetDocument, widgetDocument)
trace.deregister()
console.log(JSON.stringify({ uiImports, widgetImports, withProject: modeling().length }))

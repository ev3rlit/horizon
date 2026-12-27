// Historical measurement, not a requirement that today's rejections must persist.
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { ui } from 'everlight-engine/ui'
import { ref, timeline } from 'everlight-engine/composition'
import { openContextTools } from 'everlight-engine/context-tools'
import { panelTools } from '@everlight/foundation/tools'
import world from '../../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import kit from './evidence/panels/spire-weather.library.json' with { type: 'json' }

// Resolve the editor's local self-reference via package exports, without a deep import.
const resolve = createRequire(
  new URL('../../../../packages/editor/package.json', import.meta.url),
).resolve
const {
  editorPanels,
  definePanel,
  derivePanel,
  panelView,
  rowsOf,
  registerProjectTools,
  exportKit,
  readKit,
} = await import(pathToFileURL(resolve('@everlight/editor/project')).href)

function unwrap(result) {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}
function attempt(work) {
  try {
    return work()
  } catch (e) {
    const issue = e.data ?? e.issues?.[0]
    if (!issue?.code) throw e
    return { error: issue.code, path: issue.path }
  }
}
function countNodes(panel) {
  const plan = unwrap(ui.compile(panelView(panel).form, panelTools))
  const instance = unwrap(unwrap(plan.prepare({ inputs: {} }, { mode: 'sample' })).commit())
  const nodes = { control: 0, text: 0, slot: 0 }
  function visit(node) {
    nodes[node.kind] = (nodes[node.kind] ?? 0) + 1
    node.children.forEach(visit)
  }
  try {
    visit(instance.read())
    return nodes
  } finally {
    instance.dispose()
  }
}
function register(panel) {
  registerProjectTools([], [panel])
  const saved = exportKit({ definitions: [panel] })
  assert.deepEqual(readKit(JSON.parse(JSON.stringify(saved))), saved)
  return {
    renderer: panel.adapter?.id ?? panel.presentation ?? panel.renderer,
    commands: panel.commands,
  }
}
function contract({ id, commands, ...rest }) {
  return { ...rest, commands: [...commands].sort() }
}

const inventory = Object.values(editorPanels).map((from) => {
  const { id, title, version, size } = from
  const rows = rowsOf(from).rows.map((r) => r.item)
  const original = definePanel({ from, id, title, version, size, rows })
  const variant = derivePanel(from, { id: 'team-' + id, title })
  const fresh = attempt(() => {
    const panel = definePanel({ id: 'new-' + id, title, version, size, rows })
    const normalized = isDeepStrictEqual(contract(panel), contract(from))
    return { ...register(panel), sameExceptIdAndCommandOrder: normalized }
  })
  return {
    id,
    title,
    rows: rows.length,
    slots: rows.filter((r) => r.kind === 'slot').map((r) => r.id),
    adapter: from.adapter?.id,
    nodes: countNodes(from),
    reused: original === from,
    variant: register(variant).renderer,
    missingOnDerived: from.commands.filter((key) => !variant.commands.includes(key)),
    copiedContract: attempt(() => register({ ...structuredClone(from), id: 'copy-' + id }).renderer),
    fresh,
  }
})
const adapters = inventory.filter((p) => p.adapter)
const summary = {
  count: inventory.length,
  acceptedCopies: inventory.filter((p) => typeof p.copiedContract === 'string').length,
  sameObject: inventory.filter((p) => p.reused).length,
  adapterOnly: adapters.filter((p) => p.rows === p.slots.length).length,
  adapterNodes: adapters.reduce((result, p) => {
    for (const [key, n] of Object.entries(p.nodes)) result[key] = (result[key] ?? 0) + n
    return result
  }, {}),
  acceptedWithoutFrom: inventory.filter((p) => !p.fresh.error).map((p) => p.id),
  matchingWithoutFrom: inventory.filter((p) => p.fresh.sameExceptIdAndCommandOrder).map((p) => p.id),
}
const [sample] = readKit(kit).panels
assert.ok(!sample.derivedFrom && !sample.adapter && !sample.presentation && !sample.dependencies.length)
const independent = {
  ...register(sample),
  edit: panelView(sample).dispatch('haze', 'edit', '0.7').args,
  focus: attempt(() =>
    register(
      definePanel({
        id: 'spire-focus',
        title: '첨탑 초점',
        rows: [
          ...rowsOf(sample).rows.map((r) => r.item),
          { kind: 'button', id: 'focus', label: '초점 이동', binding: { source: 'focus' } },
        ],
      }),
    ),
  ),
}

// A detached, explicitly authorized document and a separate simulation; neither is the active editor.
const contexts = ['read', 'preview'].map((access) => {
  const session = openContextTools(
    {
      version: 1,
      revision: 1,
      program: {
        version: 1,
        inputs: [{ id: 'ui.scale', type: 'number', default: 1, scopes: ['preview'] }],
      },
      scopes: [{ id: 'desk', kind: 'preview' }],
      display: ['ui.scale'],
    },
    { access },
  )
  function change() {
    const r = session.execute({
      action: 'override',
      base: 1,
      scope: 'desk',
      key: 'ui.scale',
      value: 1.5,
    })
    return r.ok ? { revision: r.value.revision, value: r.value.node.value } : r.error.code
  }
  const first = change(),
    second = change()
  session.dispose()
  return { access, first, second, afterDispose: change() }
})
const run = timeline(world.simulation, world.seed, { telemetry: { level: 'detail' } })
const outputs = unwrap(run.trySend(0, 'sunbreak', 1, 'Corona'))
const cause = unwrap(run.explainCause(ref('Corona', 'strength')))
const simulation = { outputs, metrics: run.telemetry().metrics, coverage: cause.coverage }
console.log(JSON.stringify({ summary, independent, contexts, simulation, inventory }, null, 2))

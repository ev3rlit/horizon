import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ui, type Part, type Definition } from 'everlight-engine/ui'
import { declarationReader } from 'everlight-engine/authoring'
import type { Result } from 'everlight-engine/result'
import {
  panelPorts,
  defineBoundPanel,
  readBoundPanel,
  writePanelKit,
  type Plan,
  type BoundPanel,
} from '../src/panels'
import { fields } from '../src/model/edit'
import { parameters } from '../src/model/parameters'
import { plans } from '../../../docs/features/semantic-spatial-interface/v3/panel-contract'

function take<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
const denied = (result: Result<unknown>, code: string) => {
  if (result.ok) assert.fail('Accepted invalid data')
  assert.equal(result.error.code, code, JSON.stringify(result.error))
  return result.error.path
}
const click = (port: string, args?: Record<string, unknown>) =>
  ui.control('press', { role: 'button', name: 'Act', outputs: { activate: ui.request(port, args) } })
function source(
  plan: Plan,
  body: Part = ui.text('number', '0'),
  children: Definition[] = [],
): BoundPanel {
  const ports = take(panelPorts(plan))
  const tool = ui.tool({ id: 'readout', version: 1, ...ports, body })
  const providers = Object.values(ports.effects).map((ref) => ({ ...ref, target: 'editor', build: '1' }))
  const bundle = take(
    ui.pack([ui.ref('portable', tool.id, tool.version)], {
      catalog: { portable: [tool, ...children] },
      releases: { portable: '1.0.0' },
      providers,
    }),
  )
  return {
    kind: 'everlight.panel',
    schema: 1,
    id: tool.id,
    version: tool.version,
    title: 'Readout',
    size: [320, 240],
    plan,
    bundle,
  }
}

test('the public plan produces closed source and action ports across all eleven read operations', () => {
  const activity = take(panelPorts(plans.activity))
  assert.deepEqual(Object.keys(activity.effects), [])
  assert.equal(activity.inputs.actor.clock, 'selection')
  const events = activity.inputs.history.fields!.value
  assert.equal(events.optional, true)
  assert.equal(events.fields!.rows.item!.fields!.tick.unit, 'us')
  const light = take(panelPorts(plans.light))
  assert.equal(light.inputs.height.clock, 'document')
  assert.equal(light.inputs.camera.clock, 'view')
  assert.deepEqual(Object.keys(light.inputs.draft.fields!.fields.fields!), ['height', 'haze'])
  assert.deepEqual(Object.keys(light.outputs), ['edit', 'cancel'])
  assert.deepEqual(light.effects, {
    apply: ui.ref('editor', 'apply', 1),
    focus: ui.ref('editor', 'focus', 1),
  })
  const compare = take(panelPorts(plans.comparison))
  assert.deepEqual(Object.keys(compare.outputs), ['refresh'])
  assert.deepEqual(compare.effects, { restartLatest: ui.ref('editor', 'restartLatest', 1) })
  for (const plan of Object.values(plans)) {
    const panel = take(defineBoundPanel(source(plan)))
    const file = take(writePanelKit([panel]))
    const library = JSON.parse(file)
    assert.deepEqual(library, {
      kind: 'everlight.library',
      version: 2,
      panels: [],
      canvases: [],
      requires: { panels: [], canvases: [] },
      inputs: [],
      boundPanels: [panel],
    })
    assert.deepEqual(take(readBoundPanel(library.boundPanels[0])), panel)
  }
})

test('reject wrong reference types, cycles, duplicate writes, reserved keys and unsupported fields', () => {
  const copy = structuredClone(plans.light)
  const event = { op: 'run.events', entity: 'a', limit: 5 }
  const a = { op: 'selection.entity', scope: 'canvas' }
  for (const value of [
    { reads: {} },
    { reads: { draft: a } },
    { reads: { status: a } },
    { reads: { '': a } },
    { reads: { a, b: a } },
    { reads: { a, history: { ...event, limit: 0 } } },
    { reads: { a, history: { ...event, limit: 33 } } },
    { reads: { history: event } },
    { reads: { a: { op: 'selection.feature' }, history: event } },
    { reads: { cause: { op: 'run.cause', field: 'cause' } } },
    { reads: { v: { op: 'world.parameter', path: 'environment.sun' } } },
    { reads: { v: { op: 'world.parameter', path: 'missing' } } },
    { reads: { a }, restartLatest: { instances: 'a' } },
    { reads: { a }, edit: { fields: ['a'] } },
    { ...copy, edit: { fields: ['height', 'height'] } },
    { ...copy, reads: { ...copy.reads, alias: copy.reads.haze }, edit: { fields: ['haze', 'alias'] } },
    {
      reads: Object.fromEntries(
        Array.from({ length: 129 }, (_, i) => ['r' + i, { op: 'document.revision' }]),
      ),
    },
  ]) {
    assert.equal(denied(panelPorts(value as Plan), 'panel.plan')[0], 'plan')
  }
  const forward = take(
    panelPorts({
      reads: {
        history: { op: 'run.events', entity: 'actor', limit: 32 },
        actor: { op: 'selection.entity', scope: 'tool' },
      },
    }),
  )
  assert.ok(forward.inputs.history)
  const reader = declarationReader((data) => panelPorts(data as Plan))
  assert.throws(() => reader.json('{"reads":{"k":{"op":"run.metrics"},"k":{"op":"run.metrics"}}}'))
})

test('public field whitelist agrees with the active editor numeric registry', () => {
  for (const [path, entry] of Object.entries(parameters)) {
    const result = panelPorts({ reads: { metric: { op: 'world.parameter', path } } })
    assert.equal(result.ok, entry.type === 'number', path)
  }
  for (const field of Object.keys(fields)) {
    take(
      panelPorts({
        reads: {
          item: { op: 'selection.feature' },
          metric: { op: 'feature.number', feature: 'item', field },
        },
      }),
    )
  }
})

test('detached immutable declarations reject getters, execution data and invalid kit entries', () => {
  const input = structuredClone(source(plans.light, click('focus', {})))
  const panel = take(defineBoundPanel(input))
  input.plan.edit!.fields.pop()
  assert.equal(panel.plan.edit!.fields.length, 2)
  assert.ok(Object.isFrozen(panel.plan.edit!.fields))
  assert.ok(Object.isFrozen(panel.bundle.catalog.portable[0]))
  for (const name of ['from', 'presentation', 'adapter', 'renderer', 'authorizations', 'draft'])
    assert.deepEqual(denied(readBoundPanel({ ...panel, [name]: 'inspector' }), 'panel.schema'), [name])
  let calls = 0
  denied(
    readBoundPanel({
      ...panel,
      get title() {
        calls++
        return 'Do not call'
      },
    }),
    'panel.schema',
  )
  assert.equal(calls, 0)
  denied(readBoundPanel({ ...panel, title: () => '' }), 'panel.schema')
  denied(readBoundPanel({ ...panel, title: 'x'.repeat(4 * 1024 * 1024) }), 'panel.schema')
  denied(writePanelKit([]), 'panel.schema')
  denied(writePanelKit([panel, panel]), 'panel.schema')
  assert.deepEqual(denied(writePanelKit([panel, { ...panel, plan: { reads: {} } }]), 'panel.plan'), [
    'boundPanels',
    1,
    'plan',
    'reads',
  ])
})

test('edited port metadata, additional arguments, missing or extra providers and unreachable catalog entries fail', () => {
  const bad = (change: (p: BoundPanel) => void, code = 'panel.contract') => {
    const panel = structuredClone(source(plans.light, click('focus', {})))
    change(panel)
    assert.equal(denied(readBoundPanel(panel), code)[0], 'bundle')
  }
  bad((p) => {
    p.version++
  })
  bad((p) => {
    p.bundle.catalog.portable[0].inputs!.tower.clock = 'simulation'
  })
  bad((p) => {
    p.bundle.catalog.portable[0].inputs!.height.fields!.value.unit = 'seconds'
  })
  bad((p) => {
    p.bundle.catalog.portable[0].inputs!.height.fields!.value.optional = false
  })
  bad((p) => {
    delete p.bundle.catalog.portable[0].inputs!.status
  })
  bad((p) => {
    p.bundle.catalog.portable[0].effects!.focus.id = 'apply'
  })
  bad((p) => {
    p.bundle.providers[0].build = '2'
  }, 'panel.lock')
  bad((p) => {
    p.bundle.providers.pop()
  }, 'panel.lock')
  bad((p) => {
    p.bundle.manifest.portable.exports = []
  }, 'panel.lock')
  bad((p) => {
    delete p.bundle.manifest.portable
  }, 'panel.lock')
  bad((p) => {
    p.bundle.catalog = {
      ...p.bundle.catalog,
      other: [ui.tool({ id: 'hidden', version: 1, body: ui.text('x', '0') })],
    }
  }, 'panel.lock')
  denied(defineBoundPanel(source(plans.light, click('focus'))), 'panel.contract')
  denied(defineBoundPanel(source(plans.light, click('focus', { view: 'invented' }))), 'panel.contract')
  const hidden = ui.define({
    kind: 'widget',
    id: 'sub',
    version: 1,
    effects: { focus: ui.ref('editor', 'focus', 1) },
    body: click('focus', {}),
  })
  const embed = ui.use('embedded', ui.ref('portable', 'sub', 1))
  denied(defineBoundPanel(source(plans.light, embed, [hidden])), 'panel.contract')
  const pure = ui.define({ kind: 'widget', id: 'sub', version: 1, body: ui.text('title', 'Title') })
  take(defineBoundPanel(source(plans.light, embed, [pure])))
})

test('deriving the root can preserve requests but embedding the same base cannot install a second owner', () => {
  const plan: Plan = {
    reads: { tower: { op: 'selection.feature' }, view: { op: 'view.target' } },
    focus: { feature: 'tower', view: 'view' },
  }
  const ports = take(panelPorts(plan))
  const base = ui.tool({
    id: 'base',
    version: 1,
    ...ports,
    body: ui.group('root', [click('focus', {})]),
  })
  const ref = ui.ref('team', base.id, base.version)
  const args = Object.fromEntries(Object.keys(ports.inputs).map((name) => [name, ui.input(name)]))
  const derive = (child: Part) => {
    const tool = ui.derive(ref, { kind: 'tool', id: 'changed', version: 1 }, ui.add([], child))
    const bundle = take(
      ui.pack([ui.ref('team', tool.id, 1)], {
        catalog: { team: [tool, base] },
        releases: { team: '1.0.0' },
        providers: [{ ...ports.effects.focus, target: 'editor', build: '1' }],
      }),
    )
    return defineBoundPanel({
      kind: 'everlight.panel',
      schema: 1,
      id: tool.id,
      version: 1,
      size: [320, 180],
      title: 'Derived',
      bundle,
      plan,
    })
  }
  take(derive(ui.text('caption', 'Focused')))
  const path = denied(derive(ui.use('nested', ref, args)), 'panel.contract')
  assert.deepEqual(path.slice(-4), ['changes', 0, 'child', 'ref'])
})

import { ui } from 'everlight-engine/ui'
import type { Result } from 'everlight-engine/result'
import { defineBoundPanel, panelPorts, type Plan } from '../src/panels'

export function take<T>(result: Result<T>): T {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}

// A disposable probe for registration, storage and identity. No live host or component.
export function source(id = 'fixture-reader', version = 1, label = '선택') {
  const plan: Plan = {
    reads: {
      camera: { op: 'view.target' },
      feature: { op: 'selection.feature' },
      owner: { op: 'selection.entity', scope: 'canvas' },
    },
  }
  const tool = ui.tool({ id, version, ...take(panelPorts(plan)), body: ui.text('item', label) })
  const bundle = take(
    ui.pack([ui.ref('fixture', id, version)], {
      catalog: { fixture: [tool] },
      releases: { fixture: '1.0.0' },
      providers: [],
    }),
  )
  return take(
    defineBoundPanel({
      id,
      version,
      kind: 'everlight.panel',
      schema: 1,
      title: '읽기 도구',
      size: [320, 240],
      plan,
      bundle,
    }),
  )
}

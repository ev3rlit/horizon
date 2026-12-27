import { ui, type Port, type Ports } from 'everlight-engine/ui'
import type { PanelPorts, Plan, Read } from './types.js'
import { freeze } from './validation.js'

const text: Port = { type: 'string' },
  truth: Port = { type: 'boolean' },
  number: Port = { type: 'number' }
const count: Port = { type: 'integer', range: [0, Number.MAX_SAFE_INTEGER] }
const tick: Port = { ...count, unit: 'us' }
const record = (fields: Ports): Port => ({ type: 'record', fields })
const list = (fields: Ports): Port => ({ type: 'list', item: record(fields) })
const quantity = record({ current: number, min: number, max: number, unit: text })
const data: Record<Read['op'], [string, Port]> = {
  'selection.entity': ['selection', text],
  'selection.feature': ['selection', text],
  'run.number': ['simulation', number],
  'run.events': [
    'simulation',
    record({
      rows: list({ key: text, tick, kind: text, name: text, value: text }),
      retained: count,
      omitted: count,
      matching: count,
    }),
  ],
  'run.cause': [
    'simulation',
    record({
      coverage: text,
      omitted: count,
      changes: list({ key: text, tick, before: number, after: number }),
    }),
  ],
  'run.metrics': [
    'simulation',
    record({
      stages: count,
      evaluations: count,
      changes: count,
      outputs: count,
      failures: count,
      omitted: count,
    }),
  ],
  'feature.number': ['document', quantity],
  'world.parameter': ['document', quantity],
  'view.target': ['view', text],
  'document.revision': ['document', count],
  'play.instances': [
    'simulation',
    list({
      key: text,
      label: text,
      baseline: count,
      tick,
      inputs: count,
      different: truth,
      loading: truth,
      canRestart: truth,
    }),
  ],
}
export function ports(plan: Plan): PanelPorts {
  const { reads, edit, focus, restartLatest } = plan
  const inputs: Ports = {
    status: record({ canApply: truth, canFocus: truth, busy: truth, last: text, code: text }),
  }
  const outputs: Ports = {}
  const effects: PanelPorts['effects'] = {}
  for (const [name, r] of Object.entries(reads)) {
    const [clock, type] = data[r.op]
    inputs[name] = {
      ...record({ state: text, ready: truth, value: { ...type, optional: true } }),
      clock,
    }
    if (r.op === 'play.instances') outputs.refresh = record({})
  }
  if (edit) {
    const field = record({ raw: text, error: text, canEdit: truth })
    const fields = record(Object.fromEntries(edit.fields.map((name) => [name, field])))
    inputs.draft = record({ dirty: truth, valid: truth, conflict: truth, fields })
    outputs.edit = record({ field: text, raw: text })
    outputs.cancel = record({})
    effects.apply = ui.ref('editor', 'apply', 1)
  }
  if (focus) effects.focus = ui.ref('editor', 'focus', 1)
  if (restartLatest) effects.restartLatest = ui.ref('editor', 'restartLatest', 1)
  return freeze({ inputs, outputs, effects })
}

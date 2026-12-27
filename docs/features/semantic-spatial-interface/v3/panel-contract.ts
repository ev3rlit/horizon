/**
 * 02 Max design only. The target module is @everlight/editor/panels.
 * No runtime exports or registration. See panel-contract.ko.md for validation.
 */
import type { Part, Ports, Ref } from 'everlight-engine/ui'
import type { Bundle } from 'everlight-engine/ui/authoring'
import type { Result } from 'everlight-engine/result'

type Name = string
type EntityScope = 'canvas' | 'workspace' | 'tool'
export type Read =
  | { op: 'selection.entity'; scope: EntityScope }
  | { op: 'selection.feature' }
  | { op: 'run.number'; entity: Name; component: string; path?: string[] }
  | { op: 'run.events'; entity: Name; limit: number }
  | { op: 'run.cause'; field: Name }
  | { op: 'run.metrics' }
  | { op: 'feature.number'; feature: Name; field: string }
  | { op: 'world.parameter'; path: string }
  | { op: 'view.target' }
  | { op: 'document.revision' }
  | { op: 'play.instances'; document: Name }

export type Plan = {
  reads: Record<Name, Read>
  edit?: { fields: Name[] }
  focus?: { feature: Name; view: Name }
  restartLatest?: { instances: Name }
}
export type PanelPorts = { inputs: Ports; outputs: Ports; effects: Record<string, Ref> }
export type BoundPanel = {
  kind: 'everlight.panel'
  schema: 1
  id: string
  version: number
  title: string
  size: [number, number]
  plan: Plan
  bundle: Bundle
}

// Typed authoring side. Every operation is pure and validated again on import.
export declare function panelPorts(plan: Plan): Result<PanelPorts>
export declare function defineBoundPanel(source: BoundPanel): Result<BoundPanel>
export declare function readBoundPanel(data: unknown): Result<BoundPanel>
export declare function writePanelKit(panels: readonly BoundPanel[]): Result<string>

export type Sample<T> =
  | { state: 'ready'; ready: true; value: T }
  | { state: 'empty' | 'stopped' | 'unavailable' | 'unsupported'; ready: false }
export type NumberField = { current: number; min: number; max: number; unit: string }
export type EventRow = {
  key: string
  tick: number
  kind: 'input' | 'output'
  name: string
  value: string
}
export type EventWindow = {
  rows: EventRow[]
  retained: number
  omitted: number
  matching: number
}
export type Cause = {
  coverage: 'disabled' | 'summary' | 'partial' | 'recorded' | 'initial'
  omitted: number
  changes: { key: string; tick: number; before: number; after: number }[]
}
export type RunMetrics = {
  stages: number
  evaluations: number
  changes: number
  outputs: number
  failures: number
  omitted: number
}
export type Player = {
  key: string
  label: string
  baseline: number
  tick: number
  inputs: number
  different: boolean
  loading: boolean
  canRestart: boolean
}
export type ValuesByOperation = {
  'selection.entity': string
  'selection.feature': string
  'run.number': number
  'run.events': EventWindow
  'run.cause': Cause
  'run.metrics': RunMetrics
  'feature.number': NumberField
  'world.parameter': NumberField
  'view.target': string
  'document.revision': number
  'play.instances': Player[]
}
// Derive the value type from the actual read operation, preserving the author's aliases.
export type Samples<P extends Plan> = {
  [K in keyof P['reads']]: Sample<ValuesByOperation[P['reads'][K]['op']]>
}
export type Draft = {
  dirty: boolean
  valid: boolean
  conflict: boolean
  fields: Record<Name, { raw: string; error: string; canEdit: boolean }>
}
export type Status = {
  canApply: boolean
  canFocus: boolean
  busy: boolean
  last: 'idle' | 'pending' | 'applied' | 'rejected' | 'failed'
  code: string
}

// The host adds the current document, action identity, permissions and generations.
export type LocalEvent =
  | { port: 'edit'; args: { field: Name; raw: string } }
  | { port: 'cancel' | 'refresh'; args: Record<string, never> }
export type Command =
  | { port: 'apply' | 'focus'; args: Record<string, never> }
  | { port: 'restartLatest'; args: { key: string } }
export type Receipt =
  | { id: string; state: 'pending' }
  | { id: string; state: 'applied' }
  | { id: string; state: 'rejected' | 'failed'; code: string }

// Target signatures in @everlight/foundation/tools, not an editor dependency.
// Expression inputs follow ui.text, ui.control and ui.repeat. Only data survives composition.
export declare function valueField(opts: {
  key: string
  label: string
  text: unknown
  unit?: string
}): Part
export declare function draftField(opts: {
  key: string
  label: string
  field: Name
  raw: unknown
  error: unknown
  disabled: unknown
}): Part
export declare function recordList(opts: {
  key: string
  label: string
  items: unknown
  keyBy: unknown
  row: Part
}): Part

// Structural examples only. The checker also exercises real engine definitions.
export const plans = {
  activity: {
    reads: {
      actor: { op: 'selection.entity', scope: 'canvas' },
      strength: { op: 'run.number', entity: 'actor', component: 'strength' },
      opening: { op: 'run.number', entity: 'actor', component: 'opening' },
      history: { op: 'run.events', entity: 'actor', limit: 5 },
      'strength-cause': { op: 'run.cause', field: 'strength' },
      'opening-cause': { op: 'run.cause', field: 'opening' },
      totals: { op: 'run.metrics' },
    },
  },
  light: {
    reads: {
      tower: { op: 'selection.feature' },
      height: { op: 'feature.number', feature: 'tower', field: 'height' },
      clouds: { op: 'world.parameter', path: 'environment.clouds' },
      haze: { op: 'world.parameter', path: 'environment.haze' },
      camera: { op: 'view.target' },
    },
    edit: { fields: ['height', 'haze'] },
    focus: { feature: 'tower', view: 'camera' },
  },
  comparison: {
    reads: {
      revision: { op: 'document.revision' },
      copies: { op: 'play.instances', document: 'revision' },
    },
    restartLatest: { instances: 'copies' },
  },
} satisfies Record<string, Plan>

import type { Ports, Ref } from 'everlight-engine/ui'
import type { Bundle } from 'everlight-engine/ui/authoring'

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

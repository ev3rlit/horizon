import type { SourcePath } from '../result.js'

export type Ref = { pkg: string; id: string; version: number }
export type Fields = Record<string, unknown>
export type Port = {
  type: string
  unit?: string
  range?: readonly [number, number]
  space?: string
  clock?: string
  optional?: boolean
  default?: unknown
  fields?: Record<string, Port>
  item?: Port
}
export type Ports = Record<string, Port>
export type SlotContract = {
  inputs?: Ports
  outputs?: Ports
  effects?: Record<string, Ref>
  role?: string
  decorative?: boolean
}
export type Action = { port: string; args?: Fields }
export type Rule = {
  id: string
  on: string
  when?: unknown
  set?: Fields
  emit?: Action
  request?: Action
}
export type Part = {
  kind: string
  key: string
  children?: Part[]
  ref?: Ref
  inputs?: Fields
  outputs?: Fields
  contract?: SlotContract
  content?: Part
  child?: Part
  test?: unknown
  yes?: Part
  no?: Part
  items?: unknown
  keyBy?: unknown
  context?: Fields
  decorations?: Fields[]
  changes?: Edit[]
  role?: string
  name?: unknown
  value?: unknown
  layout?: unknown
  style?: unknown
  events?: Fields
  requires?: string[]
  fallback?: Part
  optional?: boolean
  /** Attached only to a compiled use. Never written back into source. */
  resolved?: Definition
  [name: string]: unknown
}
export type Edit =
  | { op: 'replace'; path: string[]; use: Ref }
  | { op: 'remove'; path: string[] }
  | { op: 'add'; path: string[]; child: Part; before?: string }
  | { op: 'setField'; path: string[]; field: string[]; value: unknown }
  | { op: 'inherit'; path: string[]; name: string }
export type Link = { from: string; to: string; map?: unknown } | { output: string; owner: string }
export type Placement = {
  key: string
  use: Part
  target: string
  anchor?: unknown
  presentation?: unknown
  overrides?: Fields
}
export type Identity = {
  kind: 'widget' | 'tool' | 'workspace' | 'tokens' | 'presentation' | 'interaction'
  id: string
  version: number
}
export type Definition = Identity & {
  schema: 1
  inputs?: Ports
  outputs?: Ports
  events?: Ports
  body?: Part
  base?: Ref
  changes?: Edit[]
  state?: Fields
  rules?: Rule[]
  effects?: Record<string, Ref>
  context?: Fields
  requires?: string[]
  placements?: Placement[]
  links?: Link[]
  slots?: Record<string, SlotContract>
  tokens?: Fields
  presentation?: Fields
}
export type Catalog = Readonly<Record<string, readonly Definition[]>>
export type Profile = { capabilities?: readonly string[]; providers?: readonly Ref[] }
export type Origin = {
  document: Identity
  path: SourcePath
  use: string[]
  ref?: Ref
  span?: [number, number]
}
export type Compiled = {
  linkCounts: Readonly<{ sources: number; normalizations: number; references: number }>
  source: Definition
  root: Definition
  origins: Origin[]
  support: { path: string[]; mode: 'direct' | 'fallback' | 'omit' }[]
}

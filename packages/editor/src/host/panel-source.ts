import type { Read, Plan, Sample, Command } from '../panels'

/** The concrete owner supplies data. This interface is never serialized. */
export interface PanelSource {
  stamp(): string
  guard(): string
  playersStamp?(): string
  read(op: Read, reads: Plan['reads'], values: Record<string, Sample<unknown>>): Sample<unknown>
  apply(changes: { read: Read; value: number }[], valid: () => boolean): Promise<void>
  focus(feature: string, view: string): void
  restart(key: string, valid: () => boolean): Promise<void>
}

export interface PanelAccess {
  read(op: Read, player?: string): boolean
  write(command: Command['port'], target: Read | string): boolean
}

/** Local projects with no delegated policy use the editor owner's own tools. */
export const ownerAccess: PanelAccess = { read: () => true, write: () => true }
export const noAccess: PanelAccess = { read: () => false, write: () => false }
export type Samples = Record<string, Sample<unknown>>
export const unavailable = { state: 'unavailable', ready: false } as const

export function dependency(read: Read) {
  switch (read.op) {
    case 'run.events':
    case 'run.number':
      return read.entity
    case 'run.cause':
      return read.field
    case 'feature.number':
      return read.feature
    case 'play.instances':
      return read.document
  }
}

export function readOrder(reads: Plan['reads']) {
  const order = new Set<string>()
  function visit(key: string) {
    if (order.has(key)) return
    const input = dependency(reads[key])
    if (input) visit(input)
    order.add(key)
  }
  for (const name of Object.keys(reads)) visit(name)
  return order
}

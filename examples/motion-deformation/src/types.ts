import type { Group } from 'three'
export type Values = Record<string, number>
export interface Control {
  key: string
  label: string
  min: number
  max: number
  step: number
  initial: number
  unit?: string
  options?: string[] // index = (value - min) / step
  action?: boolean // pulse, monotonically incremented on trigger (min 0, max 1000000, step 1)
  hint?: string
}
export type Overlays = { bones: boolean; contacts: boolean; surface: boolean }
export interface Station {
  root: Group
  step(values: Values, dt: number, show: Overlays): void // 1/60 once per tick, 0 for refresh
  reset(): void
  send?(): { height: number; speed: number } | undefined
  receive?(state: { height: number; speed: number }): void
  read(): Record<string, string | number> // Korean human readable, include units
  dispose?(): void // parent disposes all three geometries/materials
  trace?(part: string): string // hit mesh.name -> explain
}
export interface Device {
  id: string // e.g. 'step'
  title: string // Korean
  number: string // '01'
  instruction: string // concise Korean
  controls: Control[]
  create(): Station
}

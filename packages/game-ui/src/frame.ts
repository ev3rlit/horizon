/** @module Display-space geometry shared by the web and device hosts. */
export type UIFrame = { width: number; height: number; items: readonly UIItem[] }
export type UIItem = {
  key: string
  x: number
  y: number
  width: number
  height: number
  kind: 'rect' | 'text' | 'icon' | 'control' | 'image'
  color: string
  text?: string
  font?: string
  baseline?: number
  points?: readonly (readonly [number, number])[]
  clip?: readonly [number, number, number, number]
  role?: string
  name?: string
  value?: string | number | boolean
  min?: number
  max?: number
  disabled?: boolean
  action?: string
  src?: string
  generation?: number | string
  step?: number
  modal?: string
  draggable?: boolean
  description?: string
  choices?: readonly { value: string; label: string }[]
}

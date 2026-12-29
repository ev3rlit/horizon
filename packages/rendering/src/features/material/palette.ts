import type { MaterialFunction } from './source'

export const scalar = { kind: 'field', unit: 'ratio' } as const
export const distance = { kind: 'field', unit: 'm' } as const
export const rgb = { kind: 'color', unit: 'linear' } as const
export const location = { kind: 'point', unit: 'm' } as const
export const matter = { kind: 'surface' } as const
export const link = { ref: '' }

export type MaterialPaletteEntry = {
  category: string
  label: string
  description: string
  defaults: Record<string, unknown>
  inputs: Record<string, { kind: string; unit?: string }>
}

/** Explicit links stay distinct from literal parameters, including parameters accepting either. */
export function entry(
  category: string,
  label: string,
  description: string,
  defaults: MaterialPaletteEntry['defaults'],
  inputs: MaterialPaletteEntry['inputs'] = {},
): MaterialPaletteEntry {
  return { category, label, description, defaults, inputs }
}

export function vocabulary() {
  const functions: Record<string, MaterialFunction> = {}
  const palette: Record<string, MaterialPaletteEntry> = {}
  function add(id: string, item: MaterialPaletteEntry, fn: MaterialFunction) {
    functions[id] = fn
    palette[id] = item
  }
  return { functions, palette, add }
}

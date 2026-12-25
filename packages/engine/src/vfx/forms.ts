import type { PartSyntax } from '../composition/overrides.js'
import type { VfxPart, Layer } from './schema.js'

export const vfxForms = {
  vfx: { kind: 'group' },
  parallel: { kind: 'group' },
  particles: { kind: 'add' },
  replaceLayer: { kind: 'replace', field: 'layer' },
  removeLayer: { kind: 'remove' },
} satisfies PartSyntax<VfxPart, Layer>

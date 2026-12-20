import type { PartSyntax } from '../composition/overrides.js'
import type { InspectorPart, Readout } from './schema.js'

export const inspectorForms = {
  inspector: { kind: 'group' },
  readout: { kind: 'add' },
  replaceReadout: { kind: 'replace', field: 'row' },
  removeReadout: { kind: 'remove' },
} satisfies PartSyntax<InspectorPart, Readout>

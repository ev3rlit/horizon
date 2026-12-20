import type { PartSyntax } from '../composition/overrides.js'
import type { MusicPart, Stem, Route } from './schema.js'

export const musicForms = {
  music: { kind: 'group' },
  stem: { kind: 'add', scope: 'stem' },
  onOutput: { kind: 'add', scope: 'route' },
  replaceRoute: { kind: 'replace', field: 'route', scope: 'route' },
  removeStem: { kind: 'remove', scope: 'stem' },
  removeRoute: { kind: 'remove', scope: 'route' },
} satisfies PartSyntax<MusicPart, Stem | Route>

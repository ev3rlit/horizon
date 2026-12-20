import type { PartSyntax } from '../composition/overrides.js'
import type { MusicPart, Stem, Route } from './schema.js'
import type { AudioPart, AudioBus, Speaker } from './routing.js'

export const musicForms = {
  music: { kind: 'group' },
  stem: { kind: 'add', scope: 'stem' },
  onOutput: { kind: 'add', scope: 'route' },
  replaceRoute: { kind: 'replace', field: 'route', scope: 'route' },
  removeStem: { kind: 'remove', scope: 'stem' },
  removeRoute: { kind: 'remove', scope: 'route' },
} satisfies PartSyntax<MusicPart, Stem | Route>

export const audioForms = {
  audioGraph: { kind: 'group' },
  bus: { kind: 'add' },
  speaker: { kind: 'add' },
  replaceBus: { kind: 'replace', field: 'bus' },
  removeBus: { kind: 'remove' },
} satisfies PartSyntax<AudioPart, AudioBus | Speaker>

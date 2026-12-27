import {
  createEdits,
  record,
  type EditDocument,
  type TakeHeader,
  type TakeChunk,
  type Stage,
} from '@everlight/cinematic-production'

export function source() {
  const document: EditDocument = {
    id: 'cuts',
    revision: 7,
    media: ['take7', 'take8', 'cart7', 'broken'].map((id) => ({
      id,
      revision: id === 'take8' ? 8 : 7,
      role: id === 'cart7' ? 'cart' : 'actor',
      space: 'stage',
      contact: id === 'broken' ? 'incompatible' : 'same',
      handles: [0, 72],
      dependencies: [id + 'Clip'],
    })),
    placements: ['A', 'fixed'].map((id) => ({
      id,
      track: id === 'A' ? 'foreground' : 'other',
      parent: [0, 48],
      source: [0, 48],
      bindings: { actor: 'take7', cart: 'cart7' },
    })),
  }
  const result = createEdits(document)
  if (!result.ok) throw Error(result.error.code)
  return result.value
}
export const header: TakeHeader = {
  id: 'take7',
  revision: 7,
  scene: ['testScene', 1],
  scope: ['testWorld', 3],
  grant: 'public1',
  clock: { rate: [60, 1], origin: [0, 1] },
  seed: 71,
  roles: [['actor', 'actorPose', 1]],
}
export const chunk: TakeChunk = {
  role: 'actor',
  ticks: [6480, 6483],
  birth: 1,
  space: 'stage',
  originRevision: 2,
  encoding: 'pose1',
  gaps: [[6481, 6482]],
  dependencies: { pose: 'rig1' },
  samples: [
    [1, 0, 0],
    [2, 1, 0],
  ],
  events: [{ tick: 6482, sequence: 7, kind: 'touch', payload: { target: 'panel' } }],
}

export function plate(id: string, first = 2544) {
  const info: TakeHeader = {
    ...header,
    id,
    roles: [['plate', 'linearRGB', 1]],
    clock: { rate: [24, 1], origin: [0, 1] },
  }
  const samples = Array.from({ length: 72 }, (_, n) => ({
    rgb: [n / 72, 0.25, 0.5, n % 2, id === 'stage1' ? 0.5 : 1, 0.5],
    depth: [1, 2],
    ids: [n + 1, 2],
    pcm: Array.from({ length: 4000 }, (_, i) => (i === 0 ? n + 1 : 0)),
  }))
  if (id === 'stage1')
    return {
      ...info,
      schema: 'cinematic.stage.1',
      ticks: [first, first + samples.length],
      tracks: [
        {
          role: 'plate',
          space: 'stage',
          originRevision: 2,
          dependencies: { geometry: 'set1', light: 'key1' },
          samples,
        },
      ],
    } satisfies Stage
  const r = record(info, () => true)
  if (!r.ok) throw Error(r.error.code)
  const sealed = r.value.append({
    ...chunk,
    role: 'plate',
    ticks: [first, first + samples.length],
    encoding: 'rgb32f',
    gaps: [],
    events: [],
    samples,
  })
  if (!sealed.ok) throw Error(sealed.error.code)
  const take = r.value.stop()
  if (!take.ok) throw Error(take.error.code)
  return take.value
}

import {
  component,
  derive,
  entity,
  game,
  query,
  ref,
  relation,
  relationType,
} from 'everlight-engine/composition'

const Station = component('Station', { type: 'tag' })
const Feed = relationType('Feed', ['Station'], ['Station'], {
  inverse: 'suppliedBy',
  fields: { capacity: { type: 'integer', exclusiveMin: 0 } },
  onSourceDelete: 'detach',
  onTargetDelete: 'detach',
})
const station = (from: string, to: string) => entity(from, Station, relation(Feed, to, { capacity: 10 }))
export const factory = game(
  Feed,
  station('C', 'A'),
  station('A', 'B'),
  station('B', 'C'),
  query('Network', ['Station'], { traverse: { start: 'A', relation: 'Feed' } }),
)
export const instantCycle = game(
  entity('A', derive('output', ref('B', 'output'))),
  entity('B', derive('output', ref('A', 'output'))),
)

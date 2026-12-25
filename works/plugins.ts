import { z } from 'zod'
import { abilities } from '../packages/engine/src/gameplay'
import {
  add,
  atLeast,
  atomic,
  component,
  defineFeature,
  defineFeatureResult,
  ok,
  err,
  issue,
  emit,
  ensure,
  entity,
  event,
  every,
  increment,
  matching,
  minimum,
  parallel,
  ref,
  seconds,
  set,
  system,
  when,
} from '../packages/engine/src/composition'
import {
  emits,
  needs,
  plugin,
  provides,
  raises,
  reads,
  registry,
  writes,
} from '../packages/engine/src/plugins'

// One simulated growing season per second. Seedlings replace the previous
// generation. Only mature trees produce new fruit and seedlings.
const fields = ['trees', 'seedlings', 'fruit']
const grove = defineFeatureResult(
  z
    .strictObject({
      id: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),
      trees: z.int().min(1).max(10000),
      capacity: z.int().min(1).max(10000).default(10000),
    })
    .describe('Grow a grove from mature trees and seedlings once per season.'),
  ({ id, trees, capacity }) =>
    trees > capacity
      ? err(
          issue('grove.capacity', {
            kind: 'rejection',
            phase: 'compile',
            path: ['trees'],
            context: { trees, capacity },
            message:
              '처음 심을 나무를 ' +
              trees +
              '그루로 지정했습니다. 이곳에는 최대 ' +
              capacity +
              '그루까지 심을 수 있습니다.',
          }),
        )
      : ok(
          entity(
            id,
            component('trees', trees),
            component('seedlings', 0),
            component('fruit', 0),
            when(
              every(seconds(1)),
              parallel(
                set('trees', minimum(capacity, add(ref('trees'), ref('seedlings')))),
                set('seedlings', ref('trees')),
                increment('fruit', ref('trees')),
              ),
            ),
          ),
        ),
)
const harvest = defineFeature(z.strictObject({}).describe('Pick a fruit from each selected plot.'), () =>
  system(
    'Harvest',
    matching('fruit'),
    when(
      event('pick'),
      atomic(ensure(atLeast(ref('fruit'), 1), 'grove.empty'), increment('fruit', -1), emit('picked')),
    ),
  ),
)

export const forest = plugin(
  'simulation.forest',
  1,
  provides('grove', grove, reads(...fields), writes(...fields), raises('grove.capacity')),
)
export const picking = plugin(
  'gameplay.harvest',
  1,
  provides('harvest', harvest, reads('fruit'), writes('fruit'), emits('picked'), raises('grove.empty')),
)
export const orchard = plugin(
  'genre.orchard',
  1,
  needs('simulation.forest', 1),
  needs('gameplay.harvest', 1),
)
export const gamePlugins = registry(forest, picking, orchard, abilities)

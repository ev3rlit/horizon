import { counter } from '../network-counter.ts'
import { hosting, random, runtime, world } from '../../packages/engine/src/public.ts'
import {
  component,
  entity,
  event,
  local,
  randomInteger,
  ref,
  set,
  when,
  withValue,
} from '../../packages/engine/src/composition/index.ts'
import { network } from '../../packages/engine/src/network/index.ts'

export const seed = 71
export const hz = 120
export const ticket = ref('Draw', 'ticket')

// Keep the shop's rules, grants and publication contract. An independent
// private stream makes a spectator-induced random draw observable.
export const policy = network(
  counter(),
  entity(
    'Draw',
    component('ticket', 0),
    when(event('draw'), withValue('n', randomInteger(1, 1_000_000), set('ticket', local('n')))),
  ),
)
const project = {
  version: 1,
  definitions: [{ id: 'Store', game: policy.game, clock: { source: 'manual', hz } }],
}
const parts = hosting.roomFragment('store', {
  version: 1,
  rooms: [
    {
      id: 'shop',
      world: 'Store',
      owner: 'worldRuntime',
      driver: { kind: 'manual', source: 'manual' },
      publish: { replication: 'counter', after: 'step' },
      recovery: 'volatile',
    },
  ],
})

export function take(result) {
  if (!result.ok) throw new Error(result.error.code)
  return result.value
}

export const plan = take(hosting.compileHosting(parts, project, { counter: policy }))
export const declaration = runtime.compile(
  runtime.from(project, world.instance('store', 'Store', random.seed(seed))),
)

import {
  runtime,
  component,
  entity,
  world,
  clock,
  event,
  when,
  increment,
} from '../packages/engine/src/public'

export const a = world.ref('A')
export const b = world.ref('B')
export const player = entity.define(
  'player',
  component.position(1, 2, 3),
  component.health(100),
  when(event.received('damage'), increment('health', -10)),
)
export const room = world.define('room', player)
export const project = runtime.define(
  room,
  world.instance('A', 'room', clock.fixed(60), world.running()),
  world.instance('B', 'room', clock.fixed(30), world.paused()),
)

import {
  P,
  atomic,
  boost,
  chance,
  component,
  cue,
  emit,
  entity,
  event,
  frequency,
  game,
  increment,
  onError,
  payload,
  recover,
  ref,
  reject,
  rule,
  seconds,
  sequence,
  wait,
  when,
} from '../dist/core/composition/index.js'
import { seeds, trial, trials } from '../dist/core/trials/index.js'

const station = game(
  entity(
    'Port',
    component('stock', 2),
    component('fuel', 10),
    component('pulses', 0),
    rule('meter', when(frequency(60), increment('pulses', 1))),
    rule('queue', when(event('closed'), atomic(sequence(increment('stock', 4), reject('pier.closed'))))),
    rule(
      'unload',
      when(
        event('ship'),
        sequence(
          chance(P(0.5), boost('stock', 3, seconds(0.4))),
          increment('stock', payload()),
          emit('receipt', ref('stock')),
          wait(seconds(0.2)),
          increment('fuel', -2),
          emit('ready'),
        ),
      ),
    ),
    rule(
      'hail',
      when(event('squall'), recover(reject('sea.storm'), onError('sea.storm', emit('bell')))),
    ),
  ),
)
const route = {
  through: 1,
  step: frequency(7),
  samples: [0.95, 0.7, 0.7],
  inputs: [
    cue(seconds(0), 'closed'),
    cue(seconds(0), 'ship', 3),
    cue(seconds(0.3), 'squall'),
    cue(seconds(0.6), 'ship', 6),
  ],
}
export const manifest = trials(
  station,
  ref('Port', 'stock'),
  ref('Port', 'fuel'),
  ref('Port', 'pulses'),
  seeds('morning', route, 11, 7, 0, 3, 1, 200, 4294967295),
  trial('quiet', { through: 1, step: frequency(60) }),
  trial('dense', { through: 0.1, step: 0.000001 }),
  trial('after', { through: 0 }),
)

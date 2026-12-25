import {
  add,
  above,
  atLeast,
  bind,
  bounds,
  component,
  decreased,
  derive,
  emit,
  ensure,
  entity,
  equals,
  event,
  fail,
  guard,
  increment,
  multiply,
  ref,
  seconds,
  targeted,
  set,
  when,
} from '../packages/engine/src/composition'
import { ability } from '../packages/engine/src/gameplay'
import { compilePlayhead, playhead, playWhen } from '../packages/engine/src/animation'
import {
  command,
  compileDomain,
  domain,
  flash,
  sphere,
  sweep,
  tone,
} from '../packages/engine/src/domains'

export const health = ref('Beacon', 'health')
export const heat = ref('Beacon', 'heat')
export const shield = ref('Beacon', 'shield')

// The clock belongs to the gameplay replay. Each view chooses how to
// portray its elapsed time, or can leave it entirely unobserved.
export const recoil = compilePlayhead(playhead('Recoil', playWhen(decreased(health))))

// This training target lives in a local range measured in metres. The host
// need not know the rules for shields, damage or the emitter's thermal limit.
const beacon = entity(
  'Beacon',
  component('health', 100, bounds(0, 100)),
  component('shield', 1, bounds(0, 1)),
  component('heat', 0, bounds(0, 2)),
  derive('shade', multiply(add(100, multiply(-1, health)), -0.002)),
  when(
    targeted(event('impact')),
    ability(
      ensure(above(health, 0), 'target.depleted'),
      ensure(equals(shield, 0), 'target.shielded'),
      increment('health', -25),
      // An emitter fault must also roll back the staged change to the target.
      guard(atLeast(heat, 2), fail('emitter.fault')),
      increment('heat', 1),
      emit('contact', health),
    ),
  ),
  when(event('toggle'), set('shield', add(1, multiply(-1, shield)))),
  when(event('cool'), set('heat', 0)),
)
export const impact = compileDomain(
  domain(
    beacon,
    recoil.entity,
    sphere('Beacon', [0, 0, 8], 1, 'targets'),
    sweep('fire', 'impact', { from: [0, 0, 0], to: [0, 0, 12], radius: 0.2, layer: 'targets' }),
    command('shield', 'toggle', 'Beacon'),
    command('cool', 'cool', 'Beacon'),
    tone('contact', { frequency: 220, duration: seconds(0.18), gain: 0.07 }),
    flash('contact', { color: '#f3b85a', duration: seconds(0.24) }),
    bind('render.exposure', ref('Beacon', 'shade')),
  ),
)

import { spells } from '../../src/engine/gameplay/index.js'

const {
  ability,
  effect,
  name,
  grantTag,
  whileCasting,
  sequence,
  cue,
  repeat,
  transaction,
  pay,
  mana,
  race,
  after,
  seconds,
  interrupt,
  onEvent,
  onTag,
  onInterrupt,
  refund,
  currentPayment,
  damage,
  target,
  cooldown,
  apply,
  duration,
  every,
  stack,
  source,
  compose,
  replace,
  repeatCount,
  modify,
  multiply,
  append,
  onComplete,
  explosion,
  radius,
} = spells

export const Burning = effect(
  'Fire.Burn',
  duration(seconds(5)),
  every(seconds(1), damage(3)),
  stack({ by: source, maximum: 3 }),
  grantTag('State.Burning'),
  cue('Fire.Flame'),
)

export const FireRitual = ability(
  'Fire.Ritual',
  name('불사조의 심판'),
  whileCasting(grantTag('State.Channeling')),
  sequence(
    cue('Fire.Raise'),
    repeat(
      3,
      transaction(
        pay(mana(10)),
        race(after(seconds(1)), interrupt(onEvent('Hit')), interrupt(onTag('State.Silenced'))),
        onInterrupt(refund(currentPayment())),
        damage(target(), 12, { cue: 'Fire.Impact' }),
      ),
    ),
    cooldown(seconds(8)),
    apply(target(), Burning, { stacks: 3 }),
  ),
)

export const AncientFireRitual = compose(
  FireRitual,
  'Fire.Ancient',
  name('고대 불사조의 심판'),
  replace(repeatCount(3), repeatCount(5)),
  modify(damage, multiply(1.5)),
  append(onComplete(explosion(radius(5), damage(100), { cue: 'Fire.Burst' }))),
)

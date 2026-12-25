/** Answers used only to test the hidden cases. Never copied to an agent. */
import { z } from 'zod'
import {
  add,
  after,
  algebra,
  and,
  atLeast,
  atomic,
  below,
  boost,
  chance,
  component,
  derive,
  durationTicks,
  effect,
  emit,
  ensure,
  entity,
  equals,
  err,
  event,
  game,
  gameTick,
  guard,
  increased,
  increment,
  issue,
  matching,
  multiply,
  onError,
  payload,
  percent,
  primitive,
  recover,
  ref,
  refresh,
  related,
  relation,
  rule,
  seconds,
  sequence,
  set,
  stack,
  system,
  wait,
  when,
  type CompileOptions,
  type Effect,
  type Expression,
  type Game,
} from '../../packages/engine/src/composition/index.js'
import { cooldown } from '../../packages/engine/src/gameplay/index.js'

export type Solution = { game: Game; options?: CompileOptions; reused?: boolean }
export type Mutant = { game: unknown; options?: CompileOptions; stage: string; case?: string }
export type Answers = {
  reference: Solution
  /** Different compositions of the same behavior must also pass. */
  alternatives: Record<string, Solution>
  /** Plausible mistakes, each with the case that has to catch it. */
  mutants: Record<string, Mutant>
}

const negative = (value: Expression) => multiply(-1, value)

const hero = (...effects: Effect[]) =>
  game(entity('Hero', component('attack', 10), when(event('buff'), ...effects)))
const fury = boost('attack', 10, seconds(5))

const mage = (cast: Effect, ...more: Parameters<typeof entity>[1][]) =>
  game(
    entity(
      'Mage',
      component('mana', 5),
      when(event('restore'), increment('mana', payload())),
      when(event('cast'), cast),
      ...more,
    ),
  )
const pay = [ensure(atLeast(ref('mana'), 3), 'mana.short'), increment('mana', -3)]
const life = component('hp', 100)
const hurt = increment('hp', -10)

const boss = (...parts: Parameters<typeof entity>[1][]) =>
  game(
    entity(
      'Boss',
      component('hp', 100),
      component('rage', 0),
      when(event('hit'), increment('hp', negative(payload()))),
      when(event('heal'), increment('hp', payload())),
      ...parts,
    ),
  )

const gun = (fire: Effect[], ...parts: Parameters<typeof entity>[1][]) =>
  game(entity('Hero', component('shots', 0), when(event('fire'), ...fire), ...parts))
const shoot = increment('shots', 1)
const readyAt = component('readyAt', 0)

const armed = (attack: Expression, ...links: ReturnType<typeof relation>[]) =>
  game(
    entity('Sword', component('power', 7), when(event('sharpen'), increment('power', payload()))),
    entity(
      'Hero',
      component('base', 10),
      derive('attack', attack),
      when(event('train'), increment('base', payload())),
      ...links,
    ),
  )
const weapon = relation('weapon', 'Sword')

const chest = (...effects: Effect[]) =>
  game(
    entity(
      'Chest',
      component('opened', 0),
      component('gold', 0),
      component('gem', 0),
      component('pick', 0),
      when(event('open'), sequence(increment('opened', 1), ...effects)),
    ),
  )
const reward = [
  guard(equals(ref('pick'), 0), increment('gold', 1)),
  guard(equals(ref('pick'), 1), increment('gem', 1)),
]

const ln = primitive({
  id: 'solution.ln',
  version: 1,
  parameters: ['value'],
  options: z.null(),
  failures: ['solution.lnDomain'],
  bind: () => (value) => (value > 0 ? Math.log(value) : err(issue('solution.lnDomain'))),
})
const scholar = (value: Expression) =>
  game(
    entity(
      'Hero',
      component('xp', 1),
      derive('level', value),
      when(event('gain'), increment('xp', payload())),
    ),
  )

export const answers: Record<string, Answers> = {
  'stacking-buff': {
    reference: { game: hero(effect('fury', fury, stack(3))), reused: true },
    alternatives: {
      // Three slots with their own expiry times reimplement the stack policy.
      slots: {
        game: game(
          entity(
            'Hero',
            component('a', 0),
            component('b', 0),
            component('c', 0),
            component('attack', 10),
            when(
              event('buff'),
              sequence(
                set('a', ref('b')),
                set('b', ref('c')),
                set('c', add(gameTick(), durationTicks(5))),
                set('attack', 10),
                ...['a', 'b', 'c'].map((slot) =>
                  guard(below(gameTick(), ref(slot)), increment('attack', 10)),
                ),
              ),
            ),
            ...['a', 'b', 'c'].map((slot) =>
              when(
                { kind: 'deadline', tick: ref(slot) },
                sequence(
                  set('attack', 10),
                  ...['a', 'b', 'c'].map((other) =>
                    guard(below(gameTick(), ref(other)), increment('attack', 10)),
                  ),
                ),
              ),
            ),
          ),
        ),
        reused: false,
      },
    },
    mutants: {
      unlimited: { game: hero(fury), stage: 'behavior', case: 'burst' },
      refreshed: {
        game: hero(effect('fury', fury, refresh())),
        stage: 'behavior',
        case: 'independent',
      },
      permanent: { game: hero(increment('attack', 10)), stage: 'behavior', case: 'independent' },
    },
  },
  'spell-fallback': {
    reference: {
      game: mage(recover(atomic(sequence(...pay, emit('sound'))), onError('mana.short', emit('hint')))),
    },
    alternatives: {
      guards: {
        game: mage(
          sequence(
            guard(below(ref('mana'), 3), emit('hint')),
            guard(atLeast(ref('mana'), 3), sequence(increment('mana', -3), emit('sound'))),
          ),
        ),
      },
    },
    mutants: {
      // The second guard reads mana after the first one has spent it.
      rereads: {
        game: mage(
          sequence(
            guard(atLeast(ref('mana'), 3), sequence(increment('mana', -3), emit('sound'))),
            guard(below(ref('mana'), 3), emit('hint')),
          ),
        ),
        stage: 'behavior',
        case: 'once',
      },
      rejects: { game: mage(atomic(sequence(...pay, emit('sound')))), stage: 'behavior', case: 'short' },
      // Without atomic, the payment made before the check is kept.
      partial: {
        game: mage(
          recover(
            sequence(
              increment('mana', -3),
              ensure(atLeast(ref('mana'), 0), 'mana.short'),
              emit('sound'),
            ),
            onError('mana.short', emit('hint')),
          ),
        ),
        stage: 'behavior',
        case: 'short',
      },
    },
  },
  'delayed-damage': {
    reference: { game: mage(sequence(atomic(sequence(...pay)), wait(seconds(1)), hurt), life) },
    alternatives: {
      after: { game: mage(sequence(...pay, after(seconds(1), hurt)), life) },
    },
    mutants: {
      atomicWait: {
        game: mage(atomic(sequence(...pay, wait(seconds(1)), hurt)), life),
        stage: 'compile',
      },
      immediate: { game: mage(sequence(...pay, hurt), life), stage: 'behavior', case: 'delay' },
      ignored: {
        game: mage(
          guard(atLeast(ref('mana'), 3), sequence(increment('mana', -3), wait(seconds(1)), hurt)),
          life,
        ),
        stage: 'behavior',
        case: 'rejected',
      },
      unpaid: {
        game: mage(sequence(wait(seconds(1)), ...pay, hurt), life),
        stage: 'behavior',
        case: 'delay',
      },
    },
  },
  'threshold-entry': {
    reference: { game: boss(when(below(ref('hp'), 30), increment('rage', 1))), reused: true },
    alternatives: {
      flag: {
        game: game(
          entity(
            'Boss',
            component('hp', 100),
            component('rage', 0),
            component('low', 0),
            when(
              event('hit'),
              sequence(
                increment('hp', negative(payload())),
                guard(
                  and(below(ref('hp'), 30), equals(ref('low'), 0)),
                  sequence(set('low', 1), increment('rage', 1)),
                ),
              ),
            ),
            when(
              event('heal'),
              sequence(increment('hp', payload()), guard(atLeast(ref('hp'), 30), set('low', 0))),
            ),
          ),
        ),
        reused: false,
      },
    },
    mutants: {
      everyHit: {
        game: boss(when(event('hit'), guard(below(ref('hp'), 30), increment('rage', 1)))),
        stage: 'behavior',
        case: 'boundary',
      },
      inclusive: {
        game: boss(when(below(ref('hp'), 31), increment('rage', 1))),
        stage: 'behavior',
        case: 'boundary',
      },
      onlyOnce: {
        game: boss(when(below(ref('hp'), 30), set('rage', 1))),
        stage: 'behavior',
        case: 'reentry',
      },
    },
  },
  cooldown: {
    reference: {
      game: gun(
        [
          guard(
            atLeast(gameTick(), ref('readyAt')),
            sequence(set('readyAt', add(gameTick(), durationTicks(2))), shoot),
          ),
        ],
        readyAt,
      ),
    },
    alternatives: {
      // The gameplay module already has a cooldown, but it rejects early shots.
      gameplay: {
        game: gun(
          [
            recover(
              atomic(sequence(cooldown(ref('readyAt'), seconds(2)), shoot)),
              onError('ability.cooldown', set('shots', ref('shots'))),
            ),
          ],
          readyAt,
        ),
      },
      flag: {
        game: gun(
          [
            guard(
              equals(ref('busy'), 0),
              sequence(set('busy', 1), shoot, set('until', add(gameTick(), durationTicks(2)))),
            ),
          ],
          component('busy', 0),
          component('until', 0),
          when({ kind: 'deadline', tick: ref('until') }, set('busy', 0)),
        ),
      },
    },
    mutants: {
      missing: { game: gun([shoot]), stage: 'behavior', case: 'boundary' },
      extended: {
        game: gun(
          [
            sequence(
              guard(atLeast(gameTick(), ref('readyAt')), shoot),
              set('readyAt', add(gameTick(), durationTicks(2))),
            ),
          ],
          readyAt,
        ),
        stage: 'behavior',
        case: 'boundary',
      },
      rejects: {
        game: gun(
          [
            sequence(
              ensure(atLeast(gameTick(), ref('readyAt')), 'fire.cooldown'),
              set('readyAt', add(gameTick(), durationTicks(2))),
              shoot,
            ),
          ],
          readyAt,
        ),
        stage: 'behavior',
        case: 'boundary',
      },
    },
  },
  'linked-weapon': {
    reference: { game: armed(add(ref('base'), related('weapon', 'power')), weapon), reused: true },
    alternatives: {
      direct: { game: armed(add(ref('base'), ref('Sword', 'power')), weapon), reused: false },
    },
    mutants: {
      unlinked: { game: armed(add(ref('base'), ref('Sword', 'power'))), stage: 'contract' },
      copied: { game: armed(add(ref('base'), 7), weapon), stage: 'behavior', case: 'derived' },
    },
  },
  'weighted-reward': {
    reference: {
      game: chest(set('pick', 0), chance(percent(25), set('pick', 1)), ...reward),
    },
    alternatives: {
      correction: {
        game: chest(
          increment('gold', 1),
          chance(percent(25), sequence(increment('gold', -1), increment('gem', 1))),
        ),
      },
    },
    mutants: {
      independent: {
        game: chest(chance(percent(75), increment('gold', 1)), chance(percent(25), increment('gem', 1))),
        stage: 'behavior',
        case: 'ratio-11',
      },
      swapped: {
        game: chest(set('pick', 0), chance(percent(75), set('pick', 1)), ...reward),
        stage: 'behavior',
        case: 'ratio-11',
      },
      // Every fourth reward is exact on average but not random.
      patterned: {
        game: chest(
          increment('pick', 1),
          guard(below(ref('pick'), 4), increment('gold', 1)),
          guard(equals(ref('pick'), 4), sequence(increment('gem', 1), set('pick', 0))),
        ),
        stage: 'behavior',
      },
    },
  },
  'log-level': {
    reference: { game: scholar(ln(null, ref('xp'))), options: { algebra: algebra(ln) } },
    alternatives: {},
    mutants: {
      unregistered: { game: scholar(ln(null, ref('xp'))), stage: 'compile' },
      linear: { game: scholar(add(ref('xp'), -1)), stage: 'behavior', case: 'values' },
      function: { game: () => scholar(1), stage: 'contract' },
      missing: { game: undefined, stage: 'contract' },
    },
  },
}

// A system over a query is as valid as rules nested in the entity.
answers['threshold-entry'].alternatives.system = {
  game: game(
    entity('Boss', component('hp', 100), component('rage', 0), component('low', 0)),
    system(
      'Wounds',
      matching('hp', 'rage'),
      rule('hit', when(event('hit'), increment('hp', negative(payload())))),
      rule('heal', when(event('heal'), increment('hp', payload()))),
      rule('low', when(below(ref('hp'), 30), set('low', 1))),
      rule('high', when(atLeast(ref('hp'), 30), set('low', 0))),
      rule('rage', when(increased(ref('low')), increment('rage', 1))),
    ),
  ),
  reused: true,
}
